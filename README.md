# low-budget-aws-infra

![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?style=for-the-badge&logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9.3-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![AWS CDK](https://img.shields.io/badge/AWS_CDK-2.278.0-FF9900?style=for-the-badge&logo=amazonwebservices&logoColor=white)
![Jest](https://img.shields.io/badge/Jest-30.5.2-C21325?style=for-the-badge&logo=jest&logoColor=white)
![GitHub Actions](https://img.shields.io/badge/GitHub_Actions-CI%2FCD-2088FF?style=for-the-badge&logo=githubactions&logoColor=white)
![MySQL](https://img.shields.io/badge/RDS_MySQL-8.0-4479A1?style=for-the-badge&logo=mysql&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-yellow?style=for-the-badge)

Infraestrutura como Código (**IaC**) com **AWS CDK (TypeScript)** para provisionar uma aplicação web Node.js + MySQL na AWS com **foco em baixo custo**, segurança por padrão e governança via testes unitários em **Jest** e pipelines **GitHub Actions** — validável **100% localmente e a custo zero**.

---

## Sumário

1. [Como Usar](#como-usar)
2. [Objetivo e Cenário de Uso](#objetivo-e-cenário-de-uso)
3. [Diagramas de Arquitetura](#diagramas-de-arquitetura)
4. [Decisões de Economia e Trade-offs](#decisões-de-economia-e-trade-offs)
5. [Estrutura do Projeto](#estrutura-do-projeto)
6. [CI/CD com GitHub Actions](#cicd-com-github-actions)
7. [Acesso Seguro ao RDS Privado](#acesso-seguro-ao-rds-privado)
8. [Acesso ao S3 Privado pela Aplicação](#acesso-ao-s3-privado-pela-aplicação)
9. [Licença](#licença)

---

## Como Usar

Pré-requisito: **Node.js 20+**.

### 1. Testar e validar localmente (100% offline / custo zero)

```bash
# 1. Clonar o repositório
git clone https://github.com/pablopereira27/low-budget-aws-infra.git
cd low-budget-aws-infra

# 2. Instalar dependências
npm install

# 3. Validar tipagem TypeScript
npm run build

# 4. Rodar testes unitários da infraestrutura (Jest — cobre EC2, ECS e env-config)
npm test

# 5. Sintetizar o template CloudFormation localmente (gera cdk.out/)
# Modo EC2:
COMPUTE_TYPE=ec2 npm run synth

# Modo ECS (Docker Fargate + ALB — CONTAINER_IMAGE obrigatório):
COMPUTE_TYPE=ecs CONTAINER_IMAGE=my-org/my-app:1.0.0 npm run synth
```

> **Nota:** Nenhum dos comandos acima realiza deploy ou gera cobranças na AWS. Por segurança (*Fail Fast*), omitir `COMPUTE_TYPE` (ou omitir `CONTAINER_IMAGE` no modo `ecs`) interrompe a execução com erro explícito.

### 2. Usar em um caso real (deploy na sua conta AWS)

> **⚠️ Aviso de custo e segurança:** o deploy real **vem desabilitado por padrão** e **gera custos reais na sua conta AWS** (EC2/ECS, RDS, EBS, ALB no modo ECS, etc.). Só habilite o deploy quando estiver pronto para provisionar a infraestrutura.

1. **Faça um Fork ou clone** deste repositório para a sua conta/organização no GitHub.
2. **Personalize o domínio e o Route 53:** substitua `cliente-exemplo.com` e `Z0123456789PLACEHOLDER` em `lib/constructs/ec2-app-construct.ts`, `lib/constructs/ecs-app-construct.ts` e `config/nginx-app.conf` pelos dados reais da sua Hosted Zone na AWS.
3. **Prepare a conta AWS (apenas 1 vez por conta/região):**
   ```bash
   # Autentique no AWS CLI (aws sso login ou aws configure) e rode o bootstrap do CDK:
   npx cdk bootstrap aws://<SEU_AWS_ACCOUNT_ID>/us-west-2
   ```
4. **Escolha como fazer o deploy:**
   - **Opção A — Deploy manual via terminal (AWS CLI autenticado):**
     ```bash
     # Exemplo no modo EC2:
     export CDK_DEFAULT_ACCOUNT=<SEU_AWS_ACCOUNT_ID>
     export CDK_DEFAULT_REGION=us-west-2
     export COMPUTE_TYPE=ec2

     npx cdk diff
     npx cdk deploy
     ```
     *(No modo ECS, defina também `export COMPUTE_TYPE=ecs` e `export CONTAINER_IMAGE=<sua-imagem-docker>` antes do `cdk diff` / `cdk deploy`.)*
   - **Opção B — Deploy automatizado via GitHub Actions (recomendado):**
     1. Cadastre os **Secrets** (`AWS_ACCOUNT_ID`, `AWS_ROLE_TO_ASSUME`) e **Variables** (`COMPUTE_TYPE`, `AWS_REGION`, e `CONTAINER_IMAGE` se `ecs`) em **Settings → Secrets and variables → Actions**;
     2. **Habilite o deploy** criando a variable **`ENABLE_AWS_DEPLOY=true`** (sem isso, o workflow de deploy é ignorado por segurança);
     3. Faça merge na `main` ou dispare manualmente em **Actions → CD - Deploy AWS CDK Infra → Run workflow**. *(Detalhes completos na seção [CI/CD com GitHub Actions](#cicd-com-github-actions).)*
5. **Para encerrar e parar cobranças (quando não precisar mais do ambiente):**
   ```bash
   npx cdk destroy
   ```

---

## Objetivo e Cenário de Uso

Este projeto demonstra como estruturar, com **Infraestrutura como Código (IaC)** usando **AWS CDK em TypeScript**, um ambiente completo na AWS pensado para **clientes de baixo orçamento, MVPs ou sistemas internos de pequeno/médio porte** — sem abrir mão de segurança básica, reprodutibilidade e testes automatizados.

### O que essa infraestrutura permite

Com um único deploy, o ambiente já entrega tudo o que uma aplicação web completa precisa para rodar em produção — com duas estratégias de computação selecionáveis via `COMPUTE_TYPE` (*Fail Fast*):

- **Modo `ec2` (`t3.micro` — máxima economia, sem ALB):** hospedagem tradicional de aplicação **Node.js** atrás de **Nginx** (`config/nginx-app.conf`) + **PM2**, com Elastic IP fixo, Route 53, **SSM Session Manager** (sem porta 22) e **CloudWatch Alarm** de CPU alta ($0 no Free Tier).
- **Modo `ecs` (Docker — ECS Fargate + ALB):** execução moderna de **imagem Docker** (`0.25 vCPU / 512 MB`) com **Application Load Balancer + Route 53 Alias** (subdomínio funcional + zero downtime com `circuitBreaker` e `minHealthyPercent: 100`), **CloudWatch Logs** com retenção de 7 dias e **EC2 Bastion sob demanda** com desligamento automático às 20:00 (BRT).
- **Banco de dados relacional gerenciado (MySQL 8.0):** totalmente isolado da internet, com backups automáticos, criptografia em repouso e credenciais geradas e protegidas pelo **AWS Secrets Manager** (sem senhas hardcoded no código).
- **Armazenamento de arquivos (S3):** privado, criptografado e acessível pela aplicação via **IAM Role** com princípio do menor privilégio (*least privilege*), sem necessidade de chaves estáticas (`ACCESS_KEY`/`SECRET_KEY`).
- **Governança de custo e segurança via testes (Jest):** mudanças acidentais que aumentem custo (ex.: adicionar NAT Gateway) ou enfraqueçam segurança (ex.: expor o banco publicamente) quebram os testes antes mesmo do deploy.

---

## Diagramas de Arquitetura

### 1. Modo EC2 (`COMPUTE_TYPE=ec2`)

```mermaid
flowchart LR
    User["Usuário (Browser)"] -->|"HTTP/HTTPS (80/443)"| R53["Route 53 (app.cliente-exemplo.com)"]
    R53 --> EIP["Elastic IP"]
    EIP --> EC2["EC2 t3.micro (Public Subnet)\nNginx + Node 20 + PM2"]

    subgraph VPC["VPC Econômica (natGateways: 0)"]
        EC2 -->|"MySQL (3306)\nvia Security Group"| RDS["RDS MySQL 8.0 (db.t3.micro)\nIsolated Subnet · Criptografado"]
    end

    EC2 -->|"IAM Role (sem .env)"| S3["S3 Bucket Privado (AES-256)"]
    EC2 -.->|"Métrica CPU >= 85%"| CW["CloudWatch Alarm ($0 Free Tier)"]
    RDS -.-> SM["Secrets Manager (Credenciais)"]
    Dev["Dev (MySQL Workbench)"] -.->|"SSM Port Forwarding\n(sem porta 22)"| EC2
```

> **Acesso administrativo no modo EC2:** o nó `Dev (MySQL Workbench)` ilustra o acesso eventual de desenvolvedores para checagem, auditoria ou intervenção manual no banco usando a própria EC2 como ponte segura via **SSM Session Manager** — sem precisar expor o IP público do RDS na internet.

### 2. Modo ECS — Docker Fargate + ALB (`COMPUTE_TYPE=ecs`)

```mermaid
flowchart LR
    User["Usuário (Browser)"] -->|"HTTP (80)"| R53["Route 53 Alias\n(app.cliente-exemplo.com)"]
    R53 --> ALB["Application Load Balancer\n(Public Subnets)"]

    subgraph VPC["VPC Econômica (natGateways: 0)"]
        ALB -->|"Porta 3000"| ECS["ECS Fargate (Docker)\n0.25 vCPU · 512 MB · Public Subnet"]
        ECS -->|"MySQL (3306)\nvia Security Group"| RDS["RDS MySQL 8.0 (db.t3.micro)\nIsolated Subnet · Criptografado"]
        Bastion["EC2 Bastion Sob Demanda (t3.nano)\nStopped por padrão · Auto-stop 20:00"] -.->|"MySQL (3306)\nquando ligada"| RDS
    end

    ECS -->|"Task IAM Role"| S3["S3 Bucket Privado (AES-256)"]
    ECS -.->|"Logs (retenção 7 dias)"| CW["CloudWatch Logs"]
    RDS -.-> SM["Secrets Manager (Credenciais)"]
    Dev["Dev (MySQL Workbench)"] -.->|"SSM Port Forwarding\n(somente quando ligada)"| Bastion
    Sched["EventBridge Scheduler ($0)\ncron 20:00 America/Sao_Paulo"] -.->|"ec2:StopInstances"| Bastion
```

---

## Decisões de Economia e Trade-offs

Cada escolha desta stack foi feita deliberadamente para **cortar custos fixos da AWS** mantendo a arquitetura funcional, atualizada e segura:

- **VPC sem NAT Gateway (`natGateways: 0`):**  
  Um único NAT Gateway custa cerca de **~$32/mês só por existir**, além de cobrar por GB trafegado. Tanto a EC2 quanto as tasks do ECS Fargate (`assignPublicIp: true`) rodam em subnets públicas protegidas por Security Groups, enquanto o RDS fica em subnets privadas isoladas sem precisar acessar a internet — eliminando o NAT Gateway em **ambos os modos**.
- **Por que ECS Fargate + ALB (e por que NÃO usamos AWS App Runner)?**  
  - O **AWS App Runner** entrou em **modo de manutenção (*maintenance mode*) em 31/03/2026** (alerta oficial `CloudFormation-Validate::W3697`), com recomendação da própria AWS para migrar para alternativas ativas. Por isso, não adotamos um serviço em descontinuação para o modo Docker.
  - No **ECS Fargate**, cada container sobe com IP público efêmero; para expor a aplicação com **domínio/subdomínio fixo** (`app.cliente-exemplo.com`) via Route 53 Alias, health checks e zero downtime real, o **Application Load Balancer (ALB)** é necessário (~**$16 a $20/mês** fixos).
  - *Como diluir o custo do ALB:* em cenários com múltiplos apps/microserviços, um **único ALB** pode rotear vários subdomínios (*host-based routing*: `api.cliente.com`, `portal.cliente.com`, etc.), dividindo esse custo fixo entre todos eles.
  - *Quando preferir `COMPUTE_TYPE=ec2`:* para projetos com **orçamento mínimo absoluto** (1 app único), o modo EC2 elimina o custo do ALB usando um **Elastic IP fixo ($0 enquanto associado)** + Nginx.
- **RDS MySQL `db.t3.micro` com `multiAz: false` (em vez de Aurora ou Multi-AZ):**  
  - O **Amazon Aurora** não oferece instâncias `micro` e cobra extra por I/O — o **RDS MySQL** tradicional é significativamente mais barato para cargas leves.
  - Desabilitar **Multi-AZ** (`multiAz: false`) evita **dobrar o custo mensal do banco**. *Trade-off:* em caso de indisponibilidade da AZ, há downtime maior até a recuperação via snapshot/backup (retenção configurada para 3 dias).
  - Storage **`gp3` de 30 GB** entrega melhor custo-benefício sem pagar por IOPS provisionado à toa.
- **CloudWatch enxuto em ambos os modos:**  
  - **Modo EC2:** monitoramos apenas sobrecarga de CPU (`CPUUtilization >= 85%`) via CloudWatch Alarm ($0 no Free Tier), evitando instalar agente de logs para poupar RAM na `t3.micro` (1 GB).
  - **Modo ECS:** como containers são efêmeros, enviamos os logs pro CloudWatch com **retenção fixa de 7 dias** (`RetentionDays.ONE_WEEK`), evitando o default infinito do CDK e mantendo dentro do Free Tier (5 GB/mês).
- **S3 econômico (`versioned: false`, sem replicação cross-region):**  
  O S3 não pré-aloca espaço (paga-se apenas pelo armazenado). Sem versionamento, evita-se multiplicar o volume armazenado com versões antigas.
- **Segurança com custo adicional $0:**  
  Criptografia em repouso no RDS (`storageEncrypted: true`), criptografia no S3 (`AES256`), bloqueio total de acesso público (`BLOCK_ALL`), SSM Session Manager (sem porta 22) e isolamento do MySQL (`3306`) apenas para o Security Group da aplicação.

---

## Estrutura do Projeto

```text
.
├── .github/
│   └── workflows/
│       ├── ci.yml               # CI gratuito (build, testes Jest e cdk synth nos modos EC2 e ECS)
│       └── deploy.yml           # CD real na AWS via OIDC (travado por ENABLE_AWS_DEPLOY=true)
├── bin/
│   └── index.ts                 # Entrypoint da aplicação CDK (instancia App e Stack)
├── config/
│   └── nginx-app.conf           # Virtual Host Nginx (proxy reverso 80 -> 3000)
├── lib/
│   ├── config/
│   │   └── env-config.ts        # Parsing e validação Fail Fast de variáveis de ambiente
│   ├── constructs/
│   │   ├── ec2-app-construct.ts # Construct do modo EC2 (EC2, UserData, SSM, Alarm, Route 53)
│   │   └── ecs-app-construct.ts # Construct do modo ECS (Fargate, ALB, Route 53, Logs, Bastion, Scheduler)
│   └── low-budget-stack.ts      # Orquestrador da Stack (VPC, Security Groups, S3 e RDS)
├── test/
│   ├── env-config.test.ts       # Testes unitários das validações de ambiente
│   └── low-budget-stack.test.ts # Testes unitários de infra (Jest + CDK Assertions)
├── cdk.context.json             # Cache determinístico de contexto do AWS CDK
├── cdk.json                     # Configuração da CLI do AWS CDK
└── package.json
```

---

## CI/CD com GitHub Actions

O projeto possui **dois workflows separados** em `.github/workflows/`:

1. **[ci.yml](.github/workflows/ci.yml) — Validação contínua (100% gratuita, sempre ativa):**  
   Dispara em todo `push` e `pull_request` para a `main` (e manualmente via `workflow_dispatch`). Executa `npm ci` → `npm run build` → `npm test` → `cdk synth` nos modos `ec2` e `ecs` sem precisar de conta ou credenciais AWS.
2. **[deploy.yml](.github/workflows/deploy.yml) — Deploy real na AWS via OIDC (desabilitado por padrão):**  
   Pronto para provisionar a infraestrutura real em uma conta AWS usando autenticação segura via **OIDC** (`id-token: write`, sem chaves estáticas `ACCESS_KEY`/`SECRET_KEY`), rodando `cdk diff` e `cdk deploy --require-approval never`.

### Como configurar as variáveis no repositório do GitHub

No seu repositório no GitHub, acesse:  
**Settings → Secrets and variables → Actions**

#### 1. Aba **Secrets** (dados sensíveis — mascarados nos logs)

| Secret | Obrigatório? | Descrição |
| :--- | :--- | :--- |
| `AWS_ACCOUNT_ID` | Sim (para deploy) | ID de 12 dígitos da conta AWS de destino |
| `AWS_ROLE_TO_ASSUME` | Sim (para deploy) | ARN da IAM Role configurada com Trust Policy para o OIDC do GitHub Actions (ex.: `arn:aws:iam::123456789012:role/github-actions-cdk-deploy`) |

#### 2. Aba **Variables** (configurações do ambiente)

| Variable | Obrigatório? | Exemplo | Descrição |
| :--- | :--- | :--- | :--- |
| `ENABLE_AWS_DEPLOY` | **Trava de segurança** | `true` | **Habilita o deploy real na AWS** (qualquer valor diferente de `true`, ou ausente, mantém o deploy desligado) |
| `COMPUTE_TYPE` | Sim (para deploy) | `ec2` ou `ecs` | Define qual Construct será provisionado |
| `CONTAINER_IMAGE` | Somente se `ecs` | `123456789012.dkr.ecr.us-west-2.amazonaws.com/my-app:1.0.0` | Imagem Docker utilizada no ECS Fargate |
| `AWS_REGION` | Opcional | `us-west-2` | Região AWS de deploy (padrão: `us-west-2`) |

### Atenção: Habilitação do Deploy Real (`ENABLE_AWS_DEPLOY`)

Por segurança — para garantir que um simples `git push` nunca provisione recursos pagos por acidente — o job `deploy-infra` em `.github/workflows/deploy.yml` possui a trava:

```yaml
if: ${{ vars.ENABLE_AWS_DEPLOY == 'true' }}
```

Para **ativar o deploy real na AWS** em um projeto de produção:
1. Execute **`npx cdk bootstrap`** uma única vez na conta e região de destino;
2. Configure o provedor OIDC do GitHub no IAM da AWS e crie a Role correspondente;
3. Cadastre os **Secrets** e **Variables** listados acima no GitHub;
4. Por último, crie/altere a variable **`ENABLE_AWS_DEPLOY`** para **`true`**. A partir desse momento, merges na `main` (ou disparos manuais em **Actions → CD - Deploy AWS CDK Infra → Run workflow**) aplicarão a infraestrutura na AWS.

---

## Acesso Seguro ao RDS Privado

O banco de dados RDS permanece **100% isolado em subnets privadas (`publiclyAccessible: false`)** — nunca exposto à internet.

> **Por que não expor o IP público do RDS liberando apenas o IP dos devs no Security Group?**  
> Tornar o banco de dados publicamente acessível (`publiclyAccessible: true`) — mesmo restringindo a porta `3306` a IPs específicos (`/32`) — **não é seguro nem profissional** em ambientes de produção: cria superfície de ataque direta na internet, viola boas práticas de compliance e ainda exige manutenção constante sempre que o IP dos desenvolvedores muda.

### Estratégia por modo de computação

- **Modo EC2:** a própria EC2 da aplicação já tem **SSM Session Manager** habilitado (`ssmSessionPermissions: true`) e serve de ponte segura (sem abrir porta `22` / SSH) para checagens ou intervenções manuais no banco via MySQL Workbench.
- **Modo ECS (sem EC2 de aplicação):** como o ECS Fargate é serverless (sem acesso SSH tradicional ao host), existem duas abordagens profissionais:
  - **Cenário corporativo (ideal, porém caro):** **AWS Client VPN** — conecta a máquina do dev direto à VPC privada, mas possui um **custo fixo absurdo para projetos low-budget (~$70+/mês só pelo endpoint)**, o que a torna inviável nesta proposta.
  - **Cenário low-budget (implementado nesta stack):** provisiona uma **EC2 Bastion mínima (`t3.nano`)** com SSM Session Manager que se desliga automaticamente no 1º boot (`shutdown -h now` via `UserData`), ficando **`Stopped` por padrão ($0/hora de computação)**, além de contar com um **EventBridge Scheduler ($0 no Free Tier)** que dispara `ec2:StopInstances` todos os dias às **20:00 (Horário de Brasília)** caso algum dev esqueça a instância ligada.

Esse modelo usa **SSM Session Manager Port Forwarding** controlado pelo **IAM** — sem necessidade de liberar IPs no Security Group nem gerenciar chaves `.pem`.

### Ligar e desligar a Bastion sob demanda (somente modo ECS)

O IaC provisiona a Bastion desligada por padrão; a operação de ligar/desligar no dia a dia fica fora do IaC (via AWS CLI):

```bash
# 1. Ligar a Bastion (aguarde ~30s até ficar disponível no SSM)
aws ec2 start-instances --instance-ids <INSTANCE_ID_DA_BASTION>

# 2. (Opcional) Aguardar até a instância entrar em estado "running"
aws ec2 wait instance-running --instance-ids <INSTANCE_ID_DA_BASTION>

# 3. Após terminar o uso no MySQL Workbench, desligar imediatamente ($0/hora)
aws ec2 stop-instances --instance-ids <INSTANCE_ID_DA_BASTION>
```

> **Proteção automática contra esquecimento:** mesmo que você esqueça de rodar `stop-instances`, o `BastionAutoStopSchedule` (**EventBridge Scheduler**) desliga a instância automaticamente todos os dias às **20:00 (`America/Sao_Paulo`)**.

### Pré-requisitos na máquina local (configurar 1x)
- [AWS CLI v2](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) instalado;
- [Session Manager Plugin](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-install-plugin.html) instalado;
- Usuário/Role IAM com permissão `ssm:StartSession`.

### Passo a passo para conectar no MySQL Workbench

1. **Autenticar no AWS CLI** (antes de abrir o túnel):
   ```bash
   # Usando AWS SSO (padrão corporativo)
   aws sso login --profile seu-perfil

   # Ou configurando credenciais IAM tradicionais
   aws configure
   ```

2. **Abrir o túnel de Port Forwarding** (deixe este terminal aberto enquanto estiver usando o banco):
   ```bash
   aws ssm start-session \
     --target <INSTANCE_ID_DA_EC2_OU_BASTION> \
     --document-name AWS-StartPortForwardingSessionToRemoteHost \
     --parameters '{"host":["<ENDPOINT_PRIVADO_DO_RDS>"],"portNumber":["3306"],"localPortNumber":["3307"]}'
   ```
   > Quando aparecer `Waiting for connections...`, a porta `3307` da sua máquina local estará redirecionando diretamente para a porta `3306` do RDS na AWS.

3. **Conectar no MySQL Workbench:**
   - **Connection Method:** `Standard (TCP/IP)`
   - **Hostname:** `127.0.0.1`
   - **Port:** `3307`
   - **Username / Password:** credenciais geradas automaticamente no **AWS Secrets Manager** (`MysqlDatabaseSecret`).

4. **Encerrar o túnel:**  
   Ao terminar, volte ao terminal do passo 2 e pressione `Ctrl + C` para fechar a conexão.

---

## Acesso ao S3 Privado pela Aplicação

O bucket S3 criado por esta stack bloqueia 100% do acesso público (`BLOCK_ALL`). A aplicação Node.js (tanto na **EC2** quanto no **ECS Fargate**) gerencia os arquivos de forma segura sem precisar expor o bucket nem salvar chaves estáticas:

1. **Autenticação automática via IAM Role (sem `.env`):**  
   A chamada `bucket.grantReadWrite(...)` associa uma **IAM Role** diretamente à EC2 ou à Task Role do ECS. Ao instanciar o `S3Client` do AWS SDK v3 **sem passar `credentials`**, o SDK obtém credenciais temporárias automaticamente (com rotação automática).
2. **Download e Upload via Presigned URL:**  
   Quando o front-end (ex.: Angular) precisa exibir ou enviar um arquivo privado, ele chama a API REST Node.js autenticada. A API valida a permissão do usuário e gera uma **URL pré-assinada** com validade curta (ex.: 5 minutos). O navegador baixa ou envia o arquivo **direto no S3**, sem sobrecarregar a memória/banda da aplicação.

### Exemplo em Node.js (AWS SDK v3)

```bash
npm install @aws-sdk/client-s3 @aws-sdk/s3-request-presigner
```

```ts
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

// Sem accessKeyId/secretAccessKey: na EC2 e no ECS o SDK usa a IAM Role automaticamente
const s3Client = new S3Client({
  region: process.env.AWS_REGION || 'us-west-2',
});

const BUCKET = process.env.S3_BUCKET_NAME!;

// Gera URL temporária (5 min) para download de arquivo privado
export async function generateDownloadUrl(key: string): Promise<string> {
  const command = new GetObjectCommand({
    Bucket: BUCKET,
    Key: key, // ex.: "clientes/42/fatura-2026-11.pdf"
  });

  return getSignedUrl(s3Client, command, { expiresIn: 300 });
}

// Gera URL temporária (5 min) para upload direto do front-end (HTTP PUT) para o S3
export async function generateUploadUrl(key: string, contentType: string): Promise<string> {
  const command = new PutObjectCommand({
    Bucket: BUCKET,
    Key: key,
    ContentType: contentType, // ex.: "application/pdf"
  });

  return getSignedUrl(s3Client, command, { expiresIn: 300 });
}
```

---

## Licença

Este projeto está licenciado sob a **Licença MIT** — veja o arquivo [LICENSE](LICENSE) para mais detalhes.
