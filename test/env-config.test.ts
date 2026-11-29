import { loadStackPropsFromEnv } from '../lib/config/env-config';

describe('loadStackPropsFromEnv', () => {
    test('deve retornar props válidas no modo EC2 (case-insensitive e com trim)', () => {
        const props = loadStackPropsFromEnv({ COMPUTE_TYPE: ' EC2 ' });
        expect(props).toEqual({ computeType: 'ec2' });
    });

    test('deve retornar props válidas no modo ECS quando CONTAINER_IMAGE é informada', () => {
        const props = loadStackPropsFromEnv({
            COMPUTE_TYPE: 'ecs',
            CONTAINER_IMAGE: ' my-org/my-app:1.0.0 ',
        });
        expect(props).toEqual({
            computeType: 'ecs',
            containerImage: 'my-org/my-app:1.0.0',
        });
    });

    test('deve lançar erro quando COMPUTE_TYPE está ausente ou inválido', () => {
        expect(() => loadStackPropsFromEnv({})).toThrow(/COMPUTE_TYPE é obrigatório/i);
        expect(() => loadStackPropsFromEnv({ COMPUTE_TYPE: 'apprunner' })).toThrow(
            /COMPUTE_TYPE é obrigatório/i
        );
    });

    test('deve lançar erro quando COMPUTE_TYPE=ecs e CONTAINER_IMAGE está ausente', () => {
        expect(() => loadStackPropsFromEnv({ COMPUTE_TYPE: 'ecs' })).toThrow(
            /CONTAINER_IMAGE é obrigatório/i
        );
    });

    test('deve preencher env com conta e região padrão us-west-2 quando CDK_DEFAULT_ACCOUNT existe', () => {
        const props = loadStackPropsFromEnv({
            COMPUTE_TYPE: 'ec2',
            CDK_DEFAULT_ACCOUNT: '123456789012',
        });
        expect(props).toEqual({
            computeType: 'ec2',
            env: {
                account: '123456789012',
                region: 'us-west-2',
            },
        });
    });
});
