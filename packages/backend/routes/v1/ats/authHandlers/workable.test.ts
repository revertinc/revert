import { jest } from '@jest/globals';

jest.mock('../../../../prisma/client', () => ({
    __esModule: true,
    default: {},
    xprisma: {
        connections: {
            upsert: jest.fn<() => Promise<any>>().mockResolvedValue({}),
        },
    },
    Prisma: {
        PrismaClientKnownRequestError: class PrismaClientKnownRequestError extends Error {},
    },
}));
jest.mock('../../../../redis/client/pubsub', () => ({
    __esModule: true,
    default: { publish: jest.fn<() => Promise<number>>().mockResolvedValue(1) },
    PUBSUB_CHANNELS: { INTEGRATION_STATUS: 'INTEGRATION_STATUS' },
}));
jest.mock('../../../../helpers/webhooks/connection', () => ({
    __esModule: true,
    default: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
}));

import workable from './workable';
import { xprisma } from '../../../../prisma/client';
import pubsub from '../../../../redis/client/pubsub';
import sendConnectionAddedEvent from '../../../../helpers/webhooks/connection';

const upsertMock = (xprisma as any).connections.upsert;
const publishMock = (pubsub as any).publish;
const webhookMock = sendConnectionAddedEvent as jest.Mock;

const baseProps = {
    account: { apps: [{ id: 'app1' }] },
    clientId: undefined,
    clientSecret: undefined,
    code: 'workable-account-access-token',
    revertPublicKey: 'pub-key',
    svixAppId: 'svix-app',
    environmentId: 'env1',
    tenantId: 'tenant1',
    tenantSecretToken: 'secret-token',
    integrationId: 'workable',
    redirectUrl: 'https://revert.app/redirect',
    request: {},
    response: { send: jest.fn() },
};

describe('Workable auth handler', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        upsertMock.mockResolvedValue({});
        (baseProps.response as any).send = jest.fn();
    });

    it('stores the account access token and reports success', async () => {
        await workable.handleBasicAuth({ ...baseProps } as any);
        expect(upsertMock).toHaveBeenCalledTimes(1);
        const args = upsertMock.mock.calls[0][0];
        expect(args.where).toEqual({ id: 'tenant1' });
        expect(args.update.tp_access_token).toBe('workable-account-access-token');
        expect(args.update.tp_id).toBe('workable');
        expect(args.update.app_client_id).toBeNull();
        expect(args.update.app_client_secret).toBeNull();
        expect(args.update.tp_customer_id).toBe('Workable user');
        expect(args.update.appId).toBe('app1');
        expect(args.create.id).toBe('tenant1');
        expect(args.create.tp_access_token).toBe('workable-account-access-token');
        expect(args.create.owner_account_public_token).toBe('pub-key');
        expect(args.create.environmentId).toBe('env1');
        expect(webhookMock).toHaveBeenCalledWith(
            'svix-app',
            'tenant1',
            'workable',
            'workable-account-access-token',
            'Workable user',
        );
        expect(publishMock).toHaveBeenCalledWith(
            'INTEGRATION_STATUS_tenant1',
            expect.objectContaining({
                status: 'SUCCESS',
                publicToken: 'pub-key',
                integrationName: 'Workable',
                tenantSecretToken: 'secret-token',
            }),
        );
        expect((baseProps.response as any).send).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'ok', tp_customer_id: 'Workable user' }),
        );
    });

    it('reports failure when the connection cannot be stored', async () => {
        upsertMock.mockRejectedValueOnce(new Error('db down'));
        await workable.handleBasicAuth({ ...baseProps } as any);
        expect((baseProps.response as any).send).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' }));
        expect(publishMock).toHaveBeenCalledWith(
            'INTEGRATION_STATUS_tenant1',
            expect.objectContaining({ status: 'FAILED' }),
        );
    });
});
