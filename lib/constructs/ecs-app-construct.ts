import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as targets from 'aws-cdk-lib/aws-route53-targets';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';

/**
 * Propriedades necessárias para provisionar a camada de aplicação em modo ECS Fargate (Docker).
 */
export interface EcsAppConstructProps {
    vpc: ec2.IVpc;
    securityGroup: ec2.ISecurityGroup;
    bucket: s3.IBucket;
    containerImage: string;
}

/**
 * Construct customizado que encapsula toda a camada de computação no modo **ECS Fargate**:
 * cluster ECS, container Docker enxuto (0.25 vCPU / 512 MB), CloudWatch Logs (retenção 7 dias),
 * Application Load Balancer + Route 53 Alias (subdomínio funcional sem NAT Gateway),
 * Bastion EC2 (`t3.nano`) desligada por padrão e EventBridge Scheduler de auto-stop às 20:00 BRT.
 */
export class EcsAppConstruct extends Construct {
    constructor(scope: Construct, id: string, props: EcsAppConstructProps) {
        super(scope, id);

        const service = this.createEcsService(
            props.vpc,
            props.securityGroup,
            props.bucket,
            props.containerImage
        );
        const alb = this.createLoadBalancer(props.vpc, service);
        this.createDnsRecord(alb);
        this.createBastionServer(props.vpc, props.securityGroup);
    }

    /**
     * Provisiona o serviço ECS Fargate enxuto (0.25 vCPU / 512 MB RAM) em subnet pública
     * (evitando NAT Gateway), com `circuitBreaker` (rollback automático), `minHealthyPercent: 100`,
     * acesso IAM ao S3 na Task Role e CloudWatch Logs com retenção de 7 dias.
     *
     * @param vpc VPC onde o cluster e o serviço ECS serão criados.
     * @param securityGroup Security Group autorizado a acessar o RDS na porta 3306.
     * @param bucket Bucket S3 ao qual a Task Role do container terá acesso.
     * @param containerImage Imagem Docker obrigatória a ser executada.
     * @returns Instância do `FargateService` provisionada.
     */
    private createEcsService(
        vpc: ec2.IVpc,
        securityGroup: ec2.ISecurityGroup,
        bucket: s3.IBucket,
        containerImage: string
    ): ecs.FargateService {
        const trimmedImage = containerImage.trim();
        if (!trimmedImage) {
            throw new Error(
                'containerImage é obrigatório e não pode ser vazio quando computeType="ecs".'
            );
        }

        const cluster = new ecs.Cluster(this, 'AppCluster', { vpc });

        const taskDefinition = new ecs.FargateTaskDefinition(this, 'AppTaskDef', {
            cpu: 256,
            memoryLimitMiB: 512,
        });

        // Concede permissão IAM de leitura/escrita no S3 direto na Task Role do container
        bucket.grantReadWrite(taskDefinition.taskRole);

        // LogGroup dedicado com retenção de 7 dias (evita retenção infinita e mantém no Free Tier)
        const logGroup = new logs.LogGroup(this, 'AppEcsLogGroup', {
            retention: logs.RetentionDays.ONE_WEEK,
            removalPolicy: cdk.RemovalPolicy.DESTROY,
        });

        taskDefinition.addContainer('AppContainer', {
            image: ecs.ContainerImage.fromRegistry(trimmedImage),
            portMappings: [{ containerPort: 3000 }],
            logging: ecs.LogDrivers.awsLogs({
                streamPrefix: 'low-budget-app',
                logGroup,
            }),
        });

        return new ecs.FargateService(this, 'AppEcsService', {
            cluster,
            taskDefinition,
            desiredCount: 1,
            minHealthyPercent: 100,
            maxHealthyPercent: 200,
            circuitBreaker: { enable: true, rollback: true },
            assignPublicIp: true,
            vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
            securityGroups: [securityGroup],
        });
    }

    /**
     * Cria um Application Load Balancer (ALB) público na frente do ECS Fargate para fornecer
     * endpoint fixo ao Route 53, health checks e suporte a múltiplos subdomínios no futuro.
     *
     * @param vpc VPC onde o ALB será provisionado (subnets públicas).
     * @param service Serviço ECS Fargate que receberá o tráfego na porta 3000.
     * @returns Instância do `ApplicationLoadBalancer` criada.
     */
    private createLoadBalancer(
        vpc: ec2.IVpc,
        service: ecs.FargateService
    ): elbv2.ApplicationLoadBalancer {
        const alb = new elbv2.ApplicationLoadBalancer(this, 'AppAlb', {
            vpc,
            internetFacing: true,
            vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
        });

        const listener = alb.addListener('HttpListener', {
            port: 80,
            open: true,
        });

        listener.addTargets('EcsTarget', {
            port: 3000,
            protocol: elbv2.ApplicationProtocol.HTTP,
            targets: [service],
            healthCheck: {
                path: '/',
            },
        });

        return alb;
    }

    /**
     * Cria o registro DNS do tipo A (Alias) no Route 53 apontando o subdomínio da aplicação
     * para o Application Load Balancer do ECS.
     *
     * @param alb Application Load Balancer alvo do registro Alias.
     * @returns Registro DNS `ARecord` configurado.
     */
    private createDnsRecord(alb: elbv2.ApplicationLoadBalancer): route53.ARecord {
        const zone = route53.HostedZone.fromHostedZoneAttributes(this, 'HostedZone', {
            hostedZoneId: 'Z0123456789PLACEHOLDER',
            zoneName: 'cliente-exemplo.com',
        });

        return new route53.ARecord(this, 'AppDnsRecord', {
            zone,
            recordName: 'app',
            target: route53.RecordTarget.fromAlias(new targets.LoadBalancerTarget(alb)),
        });
    }

    /**
     * Provisiona uma instância EC2 Bastion mínima (`t3.nano`) para acesso sob demanda ao RDS
     * privado via SSM Session Manager (sem abrir porta 22 e sem Elastic IP).
     * Executa `shutdown -h now` no 1º boot (`stopped` por padrão) e possui auto-stop às 20:00 BRT.
     *
     * @param vpc VPC onde a Bastion será criada (subnet pública para saída HTTPS do SSM Agent).
     * @param securityGroup Security Group autorizado a alcançar o RDS na porta 3306.
     * @returns Instância EC2 Bastion provisionada.
     */
    private createBastionServer(vpc: ec2.IVpc, securityGroup: ec2.ISecurityGroup): ec2.Instance {
        const bastionUserData = ec2.UserData.forLinux();
        // Executa apenas no 1º boot (cloud-init per-instance): deixa a Bastion desligada por padrão
        bastionUserData.addCommands('shutdown -h now');

        const bastion = new ec2.Instance(this, 'BastionServer', {
            vpc,
            vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
            instanceType: ec2.InstanceType.of(ec2.InstanceClass.T3, ec2.InstanceSize.NANO),
            machineImage: ec2.MachineImage.fromSsmParameter(
                '/aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id'
            ),
            securityGroup,
            userData: bastionUserData,
            ssmSessionPermissions: true,
        });

        this.createBastionAutoStopSchedule(bastion);

        return bastion;
    }

    /**
     * Cria um agendamento no EventBridge Scheduler ($0 no Free Tier) para desligar
     * automaticamente a EC2 Bastion todos os dias às 20:00 (Horário de Brasília),
     * sem precisar de função Lambda (integração direta AWS SDK `ec2:StopInstances`).
     *
     * @param bastion Instância EC2 Bastion que será desligada automaticamente.
     * @returns Construct L1 `CfnSchedule` criado.
     */
    private createBastionAutoStopSchedule(bastion: ec2.Instance): scheduler.CfnSchedule {
        const schedulerRole = new iam.Role(this, 'BastionAutoStopRole', {
            assumedBy: new iam.ServicePrincipal('scheduler.amazonaws.com'),
        });

        schedulerRole.addToPolicy(
            new iam.PolicyStatement({
                actions: ['ec2:StopInstances'],
                resources: [
                    cdk.Arn.format(
                        {
                            service: 'ec2',
                            resource: 'instance',
                            resourceName: bastion.instanceId,
                        },
                        cdk.Stack.of(this)
                    ),
                ],
            })
        );

        return new scheduler.CfnSchedule(this, 'BastionAutoStopSchedule', {
            name: `${cdk.Stack.of(this).stackName}-bastion-auto-stop`,
            description:
                'Desliga automaticamente a EC2 Bastion todos os dias às 20:00 (America/Sao_Paulo).',
            scheduleExpression: 'cron(0 20 * * ? *)',
            scheduleExpressionTimezone: 'America/Sao_Paulo',
            flexibleTimeWindow: { mode: 'OFF' },
            target: {
                arn: 'arn:aws:scheduler:::aws-sdk:ec2:stopInstances',
                roleArn: schedulerRole.roleArn,
                input: JSON.stringify({
                    InstanceIds: [bastion.instanceId],
                }),
            },
        });
    }
}
