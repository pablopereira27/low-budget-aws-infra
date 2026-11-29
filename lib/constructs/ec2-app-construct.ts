import * as fs from 'fs';
import * as path from 'path';
import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as s3 from 'aws-cdk-lib/aws-s3';

/**
 * Propriedades necessárias para provisionar a camada de aplicação em modo EC2.
 */
export interface Ec2AppConstructProps {
    vpc: ec2.IVpc;
    securityGroup: ec2.ISecurityGroup;
    bucket: s3.IBucket;
}

/**
 * Construct customizado que encapsula toda a camada de computação no modo **EC2**:
 * instância `t3.micro` (Ubuntu 24.04 + Nginx/Node/PM2), SSM Session Manager (sem porta 22),
 * permissão IAM no S3, alarme de CPU no CloudWatch ($0 Free Tier), Elastic IP e Route 53.
 */
export class Ec2AppConstruct extends Construct {
    constructor(scope: Construct, id: string, props: Ec2AppConstructProps) {
        super(scope, id);

        const eip = this.createAppServer(props.vpc, props.securityGroup, props.bucket);
        this.createDnsRecord(eip);
    }

    /**
     * Provisiona a instância EC2 econômica (`t3.micro`, Ubuntu 24.04 LTS), aplica o script
     * de bootstrap, habilita SSM Session Manager (acesso/túnel sem abrir porta 22), concede
     * permissão IAM de leitura/escrita no S3, cria alarme de CPU e associa um Elastic IP fixo.
     *
     * @param vpc VPC onde a instância será criada (subnet pública).
     * @param securityGroup Security Group da aplicação (portas 80/443).
     * @param bucket Bucket S3 ao qual a EC2 terá acesso via IAM Role.
     * @returns Elastic IP (`CfnEIP`) associado à instância EC2.
     */
    private createAppServer(
        vpc: ec2.IVpc,
        securityGroup: ec2.ISecurityGroup,
        bucket: s3.IBucket
    ): ec2.CfnEIP {
        const ec2Instance = new ec2.Instance(this, 'AppServer', {
            vpc,
            vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
            instanceType: ec2.InstanceType.of(ec2.InstanceClass.T3, ec2.InstanceSize.MICRO),
            machineImage: ec2.MachineImage.fromSsmParameter(
                '/aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id'
            ),
            securityGroup,
            userData: this.createAppUserData(),
            ssmSessionPermissions: true,
        });

        // Gera a policy IAM automaticamente para a EC2 acessar o S3
        bucket.grantReadWrite(ec2Instance);

        // Alarme de CPU alta no CloudWatch (dentro do Free Tier de 10 alarmes gratuitos)
        this.createEc2CpuAlarm(ec2Instance);

        return new ec2.CfnEIP(this, 'AppEip', {
            instanceId: ec2Instance.instanceId,
        });
    }

    /**
     * Cria um alarme no CloudWatch para monitorar sobrecarga de CPU da EC2 (>= 85% por 10 min).
     * Não instala agente de logs na `t3.micro` para poupar RAM e permanece no Free Tier ($0/mês).
     *
     * @param instance Instância EC2 monitorada.
     * @returns Alarme CloudWatch criado.
     */
    private createEc2CpuAlarm(instance: ec2.Instance): cloudwatch.Alarm {
        const cpuMetric = new cloudwatch.Metric({
            namespace: 'AWS/EC2',
            metricName: 'CPUUtilization',
            dimensionsMap: { InstanceId: instance.instanceId },
            statistic: 'Average',
            period: cdk.Duration.minutes(5),
        });

        return new cloudwatch.Alarm(this, 'AppServerHighCpuAlarm', {
            metric: cpuMetric,
            threshold: 85,
            evaluationPeriods: 2,
            comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
            alarmDescription:
                'Alerta quando a CPU da EC2 ficar >= 85% por 10 minutos consecutivos.',
        });
    }

    /**
     * Gera o script Bash (`UserData`) em blocos lógicos para o bootstrap inicial da EC2:
     * 1. Atualiza o SO e instala Nginx + curl;
     * 2. Instala Node.js 20 LTS e PM2;
     * 3. Aplica a configuração dedicada do Nginx (`config/nginx-app.conf`) e reinicia o serviço.
     *
     * @returns Objeto `UserData` Linux com os comandos de bootstrap.
     */
    private createAppUserData(): ec2.UserData {
        const userData = ec2.UserData.forLinux();
        const nginxConfig = fs
            .readFileSync(path.join(__dirname, '../../config/nginx-app.conf'), 'utf-8')
            .trim();

        // 1. Atualiza pacotes do Ubuntu e instala Nginx (proxy reverso) e curl
        userData.addCommands('apt-get update -y', 'apt-get install -y nginx curl');

        // 2. Instala Node.js 20 LTS e PM2 (gerenciador de processos da aplicação)
        userData.addCommands(
            'curl -fsSL https://deb.nodesource.com/setup_20.x | bash -',
            'apt-get install -y nodejs',
            'npm install -g pm2'
        );

        // 3. Aplica o Virtual Host do Nginx (porta 80 -> Node na porta 3000) e reinicia o serviço
        userData.addCommands(
            `cat << 'EOF' > /etc/nginx/sites-available/app\n${nginxConfig}\nEOF`,
            'ln -sf /etc/nginx/sites-available/app /etc/nginx/sites-enabled/app',
            'rm -f /etc/nginx/sites-enabled/default',
            'systemctl restart nginx'
        );

        return userData;
    }

    /**
     * Cria o registro DNS do tipo A no Route 53 apontando para o Elastic IP da EC2.
     * Usa `fromHostedZoneAttributes` com valores explícitos para permitir `cdk synth` 100% offline.
     *
     * @param eip Elastic IP fixo da instância EC2.
     * @returns Registro DNS `ARecord` configurado.
     */
    private createDnsRecord(eip: ec2.CfnEIP): route53.ARecord {
        const zone = route53.HostedZone.fromHostedZoneAttributes(this, 'HostedZone', {
            hostedZoneId: 'Z0123456789PLACEHOLDER',
            zoneName: 'cliente-exemplo.com',
        });

        return new route53.ARecord(this, 'AppDnsRecord', {
            zone,
            recordName: 'app',
            target: route53.RecordTarget.fromIpAddresses(eip.ref),
        });
    }
}
