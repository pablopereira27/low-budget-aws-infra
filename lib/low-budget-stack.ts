import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Ec2AppConstruct } from './constructs/ec2-app-construct';
import { EcsAppConstruct } from './constructs/ecs-app-construct';

export type ComputeType = 'ec2' | 'ecs';

/**
 * Propriedades de entrada da `LowBudgetStack`.
 * - Modo `'ec2'`: provisiona EC2 `t3.micro` (Nginx + Node.js + PM2 + SSM + Route 53 + CPU Alarm).
 * - Modo `'ecs'`: provisiona ECS Fargate (Docker) + ALB + Route 53 Alias + CloudWatch Logs (7 dias)
 *   + Bastion sob demanda com auto-stop às 20:00 BRT; exige `containerImage`.
 */
export type LowBudgetStackProps = cdk.StackProps &
    (
        | { computeType: 'ec2' }
        | { computeType: 'ecs'; containerImage: string }
    );

interface SecurityGroups {
    sgApp: ec2.SecurityGroup;
    sgRds: ec2.SecurityGroup;
}

/**
 * Stack principal de infraestrutura econômica na AWS.
 * Provisiona a base compartilhada (VPC sem NAT Gateway, Security Groups, S3 privado e RDS MySQL
 * isolado) e delega a camada de computação ao Construct escolhido (`Ec2AppConstruct` ou `EcsAppConstruct`).
 */
export class LowBudgetStack extends cdk.Stack {
    constructor(scope: Construct, id: string, props: LowBudgetStackProps) {
        super(scope, id, props);

        const vpc = this.createVpc();
        const { sgApp, sgRds } = this.createSecurityGroups(vpc);
        const bucket = this.createStorageBucket();

        this.createDatabase(vpc, sgRds);

        if (props.computeType === 'ecs') {
            new EcsAppConstruct(this, 'EcsApp', {
                vpc,
                securityGroup: sgApp,
                bucket,
                containerImage: props.containerImage,
            });
        } else {
            new Ec2AppConstruct(this, 'Ec2App', {
                vpc,
                securityGroup: sgApp,
                bucket,
            });
        }
    }

    /**
     * Cria uma VPC enxuta sem NAT Gateway para evitar custo fixo mensal (~$32/mês).
     * Usa 2 AZs (exigência do RDS Subnet Group) com subnets públicas (aplicação) e isoladas (RDS).
     *
     * @returns Instância da VPC provisionada.
     */
    private createVpc(): ec2.Vpc {
        return new ec2.Vpc(this, 'LowBudgetVpc', {
            maxAzs: 2, // RDS exige pelo menos 2 AZs na subnet group
            natGateways: 0,
            subnetConfiguration: [
                { name: 'Public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
                { name: 'IsolatedDb', subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
            ],
        });
    }

    /**
     * Cria os Security Groups (firewall) da aplicação (EC2 ou ECS) e do banco de dados.
     * Libera HTTP/HTTPS (80/443) na aplicação e restringe MySQL (3306) exclusivamente a ela.
     *
     * @param vpc VPC onde os Security Groups serão associados.
     * @returns Objeto contendo os Security Groups da aplicação (`sgApp`) e do RDS (`sgRds`).
     */
    private createSecurityGroups(vpc: ec2.Vpc): SecurityGroups {
        const sgApp = new ec2.SecurityGroup(this, 'AppSecurityGroup', { vpc });
        sgApp.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(80), 'Allow HTTP');
        sgApp.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(443), 'Allow HTTPS');

        const sgRds = new ec2.SecurityGroup(this, 'DbSecurityGroup', { vpc });
        sgRds.addIngressRule(sgApp, ec2.Port.tcp(3306), 'Allow MySQL only from App');

        return { sgApp, sgRds };
    }

    /**
     * Cria um bucket S3 econômico, privado e criptografado (AES-256 gerenciado pela AWS).
     * Sem versionamento nem replicação cross-region para pagar apenas pelo armazenamento efetivo.
     *
     * @returns Instância do bucket S3 criado.
     */
    private createStorageBucket(): s3.Bucket {
        return new s3.Bucket(this, 'AppStorageBucket', {
            versioned: false,
            blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
            encryption: s3.BucketEncryption.S3_MANAGED,
            removalPolicy: cdk.RemovalPolicy.RETAIN,
        });
    }

    /**
     * Provisiona um banco RDS MySQL 8.0 de baixo custo (`db.t3.micro`, 30GB `gp3`, sem Multi-AZ),
     * isolado da internet e com criptografia em repouso habilitada (custo adicional $0).
     *
     * @param vpc VPC onde o banco será alocado (subnets privadas isoladas).
     * @param sgRds Security Group que restringe acesso na porta 3306 apenas à aplicação.
     * @returns Instância do RDS MySQL provisionada.
     */
    private createDatabase(vpc: ec2.Vpc, sgRds: ec2.SecurityGroup): rds.DatabaseInstance {
        return new rds.DatabaseInstance(this, 'MysqlDatabase', {
            engine: rds.DatabaseInstanceEngine.mysql({
                version: rds.MysqlEngineVersion.VER_8_0,
            }),
            instanceType: ec2.InstanceType.of(ec2.InstanceClass.T3, ec2.InstanceSize.MICRO),
            storageEncrypted: true,
            vpc,
            vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
            securityGroups: [sgRds],
            allocatedStorage: 30,
            storageType: rds.StorageType.GP3,
            multiAz: false,
            backupRetention: cdk.Duration.days(3),
            publiclyAccessible: false,
        });
    }
}
