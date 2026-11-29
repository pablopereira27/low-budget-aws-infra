import * as cdk from 'aws-cdk-lib';
import { ComputeType, LowBudgetStackProps } from '../low-budget-stack';

/**
 * Lê e valida as variáveis de ambiente necessárias para instanciar a `LowBudgetStack` (Fail Fast).
 *
 * @param env Mapa de variáveis de ambiente (padrão: `process.env`).
 * @returns Propriedades tipadas e validadas da stack.
 */
export function loadStackPropsFromEnv(
    env: NodeJS.ProcessEnv = process.env
): LowBudgetStackProps {
    const computeType = parseComputeType(env.COMPUTE_TYPE);
    const baseProps = parseAwsEnv(env);

    if (computeType === 'ecs') {
        const containerImage = parseContainerImage(env.CONTAINER_IMAGE);
        return { ...baseProps, computeType: 'ecs', containerImage };
    }

    return { ...baseProps, computeType: 'ec2' };
}

function parseComputeType(raw?: string): ComputeType {
    const normalized = raw?.trim().toLowerCase();
    if (normalized !== 'ec2' && normalized !== 'ecs') {
        throw new Error(
            `COMPUTE_TYPE é obrigatório e deve ser "ec2" ou "ecs" (recebido: "${normalized ?? ''}").`
        );
    }
    return normalized;
}

function parseContainerImage(raw?: string): string {
    const image = raw?.trim();
    if (!image) {
        throw new Error(
            'CONTAINER_IMAGE é obrigatório quando COMPUTE_TYPE="ecs". Exemplo: CONTAINER_IMAGE=my-org/my-app:1.0.0'
        );
    }
    return image;
}

function parseAwsEnv(env: NodeJS.ProcessEnv): cdk.StackProps {
    if (!env.CDK_DEFAULT_ACCOUNT) {
        return {};
    }

    return {
        env: {
            account: env.CDK_DEFAULT_ACCOUNT,
            region: env.CDK_DEFAULT_REGION || 'us-west-2',
        },
    };
}
