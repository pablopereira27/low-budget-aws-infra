import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { LowBudgetStack } from '../lib/low-budget-stack';

describe('LowBudgetStack (modo EC2)', () => {
    let template: Template;

    beforeAll(() => {
        const app = new cdk.App();
        const stack = new LowBudgetStack(app, 'TestLowBudgetEc2Stack', {
            computeType: 'ec2',
        });
        template = Template.fromStack(stack);
    });

    test('não deve criar NAT Gateways nem ALB para evitar custos fixos mensais', () => {
        template.resourceCountIs('AWS::EC2::NatGateway', 0);
        template.resourceCountIs('AWS::ElasticLoadBalancingV2::LoadBalancer', 0);
    });

    test('deve provisionar instância EC2 t3.micro e não criar ECS', () => {
        template.hasResourceProperties('AWS::EC2::Instance', {
            InstanceType: 't3.micro',
        });
        template.resourceCountIs('AWS::ECS::Service', 0);
    });

    test('deve provisionar RDS MySQL 8.0 econômico, privado e criptografado', () => {
        template.hasResourceProperties('AWS::RDS::DBInstance', {
            DBInstanceClass: 'db.t3.micro',
            Engine: 'mysql',
            EngineVersion: '8.0',
            AllocatedStorage: '30',
            StorageType: 'gp3',
            MultiAZ: false,
            PubliclyAccessible: false,
            StorageEncrypted: true,
        });
    });

    test('deve criar bucket S3 privado e com criptografia AES256', () => {
        template.hasResourceProperties('AWS::S3::Bucket', {
            PublicAccessBlockConfiguration: {
                BlockPublicAcls: true,
                BlockPublicPolicy: true,
                IgnorePublicAcls: true,
                RestrictPublicBuckets: true,
            },
            BucketEncryption: {
                ServerSideEncryptionConfiguration: [
                    {
                        ServerSideEncryptionByDefault: {
                            SSEAlgorithm: 'AES256',
                        },
                    },
                ],
            },
        });
    });

    test('deve restringir acesso MySQL (3306) apenas ao Security Group da aplicação', () => {
        template.hasResourceProperties('AWS::EC2::SecurityGroupIngress', {
            FromPort: 3306,
            ToPort: 3306,
            IpProtocol: 'tcp',
            SourceSecurityGroupId: Match.objectLike({
                'Fn::GetAtt': Match.anyValue(),
            }),
        });
    });

    test('deve criar registro DNS do tipo A no Route 53', () => {
        template.hasResourceProperties('AWS::Route53::RecordSet', {
            Name: 'app.cliente-exemplo.com.',
            Type: 'A',
        });
    });

    test('deve habilitar SSM Session Manager na Role da EC2 sem abrir porta 22', () => {
        template.hasResourceProperties('AWS::IAM::Role', {
            ManagedPolicyArns: Match.arrayWith([
                {
                    'Fn::Join': [
                        '',
                        [
                            'arn:',
                            { Ref: 'AWS::Partition' },
                            ':iam::aws:policy/AmazonSSMManagedInstanceCore',
                        ],
                    ],
                },
            ]),
        });
    });

    test('deve criar alarme CloudWatch de CPU alta (>= 85%) para a EC2', () => {
        template.hasResourceProperties('AWS::CloudWatch::Alarm', {
            Namespace: 'AWS/EC2',
            MetricName: 'CPUUtilization',
            Threshold: 85,
            EvaluationPeriods: 2,
        });
    });
});

describe('LowBudgetStack (modo ECS - Docker Fargate + ALB)', () => {
    let template: Template;

    beforeAll(() => {
        const app = new cdk.App();
        const stack = new LowBudgetStack(app, 'TestLowBudgetEcsStack', {
            computeType: 'ecs',
            containerImage: 'my-org/my-node-app:1.0.0',
        });
        template = Template.fromStack(stack);
    });

    test('não deve criar NAT Gateways', () => {
        template.resourceCountIs('AWS::EC2::NatGateway', 0);
    });

    test('deve criar TaskDefinition Fargate econômica (256 CPU / 512 MB) com a imagem configurada', () => {
        template.hasResourceProperties('AWS::ECS::TaskDefinition', {
            Cpu: '256',
            Memory: '512',
            RequiresCompatibilities: ['FARGATE'],
            ContainerDefinitions: Match.arrayWith([
                Match.objectLike({
                    Image: 'my-org/my-node-app:1.0.0',
                }),
            ]),
        });
    });

    test('deve criar ECS Service com circuit breaker, minHealthyPercent 100 e LogGroup de 7 dias', () => {
        template.hasResourceProperties('AWS::ECS::Service', {
            DesiredCount: 1,
            LaunchType: 'FARGATE',
            DeploymentConfiguration: Match.objectLike({
                MinimumHealthyPercent: 100,
                MaximumPercent: 200,
                DeploymentCircuitBreaker: {
                    Enable: true,
                    Rollback: true,
                },
            }),
        });
        template.hasResourceProperties('AWS::Logs::LogGroup', {
            RetentionInDays: 7,
        });
    });

    test('deve criar ALB público e registro DNS Alias no Route 53 para o subdomínio', () => {
        template.hasResourceProperties('AWS::ElasticLoadBalancingV2::LoadBalancer', {
            Scheme: 'internet-facing',
            Type: 'application',
        });
        template.hasResourceProperties('AWS::Route53::RecordSet', {
            Name: 'app.cliente-exemplo.com.',
            Type: 'A',
            AliasTarget: Match.anyValue(),
        });
    });

    test('deve criar Bastion EC2 t3.nano com SSM e desligamento automático às 20:00 (BRT)', () => {
        template.resourceCountIs('AWS::EC2::Instance', 1);
        template.hasResourceProperties('AWS::EC2::Instance', {
            InstanceType: 't3.nano',
        });
        template.hasResourceProperties('AWS::Scheduler::Schedule', {
            ScheduleExpression: 'cron(0 20 * * ? *)',
            ScheduleExpressionTimezone: 'America/Sao_Paulo',
            Target: Match.objectLike({
                Arn: 'arn:aws:scheduler:::aws-sdk:ec2:stopInstances',
            }),
        });
    });

    test('deve manter RDS MySQL isolado e bucket S3 privado com acesso IAM pela Task Role', () => {
        template.hasResourceProperties('AWS::RDS::DBInstance', {
            DBInstanceClass: 'db.t3.micro',
            PubliclyAccessible: false,
            StorageEncrypted: true,
        });
        template.hasResourceProperties('AWS::S3::Bucket', {
            PublicAccessBlockConfiguration: {
                BlockPublicAcls: true,
                BlockPublicPolicy: true,
                IgnorePublicAcls: true,
                RestrictPublicBuckets: true,
            },
        });
        template.hasResourceProperties('AWS::IAM::Policy', {
            PolicyDocument: Match.objectLike({
                Statement: Match.arrayWith([
                    Match.objectLike({
                        Action: Match.arrayWith(['s3:GetObject*', 's3:PutObject']),
                        Effect: 'Allow',
                    }),
                ]),
            }),
        });
    });

    test('deve falhar (Fail Fast) se containerImage estiver vazio no modo ECS', () => {
        const app = new cdk.App();
        expect(() => {
            new LowBudgetStack(app, 'TestInvalidEcsStack', {
                computeType: 'ecs',
                containerImage: '   ',
            });
        }).toThrow(/containerImage é obrigatório/i);
    });
});
