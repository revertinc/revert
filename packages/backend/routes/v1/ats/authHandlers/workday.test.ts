import { jest } from '@jest/globals';
import axios from 'axios';

jest.mock('axios');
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
jest.mock('../../../../config', () => ({
    __esModule: true,
    default: {
        OAUTH_REDIRECT_BASE: 'https://revert.app/redirect',
        WORKDAY_CLIENT_ID: 'env-cid',
        WORKDAY_CLIENT_SECRET: 'env-csecret',
    },
}));

import workday from './workday';
import { xprisma } from '../../../../prisma/client';
import pubsub from '../../../../redis/client/pubsub';
import sendConnectionAddedEvent from '../../../../helpers/webhooks/connection';

const mockedAxios = axios as unknown as jest.MockedFunction<(config: any) => Promise<{ data: any }>>;
const upsertMock = (xprisma as any).connections.upsert;
const publishMock = (pubsub as any).publish;
const webhookMock = sendConnectionAddedEvent as jest.Mock;

const baseProps = {
    account: { apps: [{ id: 'app1', app_config: { org_url: 'https://acme.wd5.myworkday.com' } }] },
    clientId: 'cid',
    clientSecret: 'csecret',
    code: 'auth-code',
    revertPublicKey: 'pub-key',
    svixAppId: 'svix-app',
    environmentId: 'env1',
    tenantId: 'tenant1',
    tenantSecretToken: 'secret-token',
    integrationId: 'workday',
    redirectUrl: 'https://revert.app/redirect',
    request: {},
    response: { send: jest.fn() },
};

describe('Workday auth handler', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        upsertMock.mockResolvedValue({});
        (baseProps.response as any).send = jest.fn();
    });

    it('exchanges the code, stores tokens and reports success', async () => {
        mockedAxios.mockResolvedValueOnce({ data: { access_token: 'at', refresh_token: 'rt' } });
        await workday.handleOAuth({ ...baseProps } as any);
        expect(mockedAxios).toHaveBeenCalledTimes(1);
        const call = mockedAxios.mock.calls[0][0];
        expect(call.url).toBe('https://acme.wd5.myworkday.com/ccx/oauth2/acme/token');
        expect(call.method).toBe('post');
        expect(call.data).toContain('grant_type=authorization_code');
        expect(call.data).toContain('code=auth-code');
        expect(call.data).toContain('client_id=cid');
        expect(call.data).toContain('client_secret=csecret');
        expect(call.data).toContain('redirect_uri=https%3A%2F%2Frevert.app%2Fredirect%2Fworkday');

        expect(upsertMock).toHaveBeenCalledTimes(1);
        const args = upsertMock.mock.calls[0][0];
        expect(args.where).toEqual({ id: 'tenant1' });
        expect(args.update.tp_access_token).toBe('at');
        expect(args.update.tp_refresh_token).toBe('rt');
        expect(args.update.tp_id).toBe('workday');
        expect(args.update.app_client_id).toBe('cid');
        expect(args.update.app_client_secret).toBe('csecret');
        expect(args.update.tp_customer_id).toBe('Workday user');
        expect(args.update.appId).toBe('app1');
        expect(args.create.id).toBe('tenant1');
        expect(args.create.tp_access_token).toBe('at');
        expect(args.create.owner_account_public_token).toBe('pub-key');
        expect(args.create.environmentId).toBe('env1');
        expect(webhookMock).toHaveBeenCalledWith('svix-app', 'tenant1', 'workday', 'at', 'Workday user');
        expect(publishMock).toHaveBeenCalledWith(
            'INTEGRATION_STATUS_tenant1',
            expect.objectContaining({
                status: 'SUCCESS',
                publicToken: 'pub-key',
                integrationName: 'Workday',
                tenantSecretToken: 'secret-token',
            }),
        );
        expect((baseProps.response as any).send).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'ok', tp_customer_id: 'Workday user' }),
        );
    });

    it('falls back to env client credentials when the app has none', async () => {
        mockedAxios.mockResolvedValueOnce({ data: { access_token: 'at', refresh_token: 'rt' } });
        await workday.handleOAuth({ ...baseProps, clientId: undefined, clientSecret: undefined } as any);
        const args = upsertMock.mock.calls[0][0];
        expect(args.update.app_client_id).toBe('env-cid');
        expect(args.update.app_client_secret).toBe('env-csecret');
    });

    it('fails fast when the app has no org_url configured', async () => {
        const props = { ...baseProps, account: { apps: [{ id: 'app1', app_config: {} }] } };
        await workday.handleOAuth(props as any);
        expect(mockedAxios).not.toHaveBeenCalled();
        expect(upsertMock).not.toHaveBeenCalled();
        expect((props as any).response.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' }));
        expect(publishMock).toHaveBeenCalledWith(
            'INTEGRATION_STATUS_tenant1',
            expect.objectContaining({ status: 'FAILED' }),
        );
    });

    it('reports failure when the token exchange errors', async () => {
        mockedAxios.mockRejectedValueOnce(new Error('upstream down'));
        await workday.handleOAuth({ ...baseProps } as any);
        expect(upsertMock).not.toHaveBeenCalled();
        expect((baseProps.response as any).send).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' }));
        expect(publishMock).toHaveBeenCalledWith(
            'INTEGRATION_STATUS_tenant1',
            expect.objectContaining({ status: 'FAILED' }),
        );
    });
});
