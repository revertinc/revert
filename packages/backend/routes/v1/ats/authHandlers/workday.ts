import axios from 'axios';
import qs from 'qs';
import config from '../../../../config';
import { logInfo } from '../../../../helpers/logger';
import { xprisma } from '../../../../prisma/client';
import { TP_ID } from '@prisma/client';
import { AppConfig, IntegrationAuthProps, mapIntegrationIdToIntegrationName } from '../../../../constants/common';
import processOAuthResult from '../../../../helpers/auth/processOAuthResult';
import sendConnectionAddedEvent from '../../../../helpers/webhooks/connection';
import BaseOAuthHandler from '../../../../helpers/auth/baseOAuthHandler';
import { getWorkdayTokenUrl, normalizeWorkdayHost } from '../../../../helpers/ats/workday';

class WorkdayAuthHandler extends BaseOAuthHandler {
    async handleOAuth({
        account,
        clientId,
        clientSecret,
        code,
        integrationId,
        revertPublicKey,
        svixAppId,
        environmentId,
        tenantId,
        tenantSecretToken,
        response,
        request,
        redirectUrl,
    }: IntegrationAuthProps) {
        const appConfig = ((account?.apps[0]?.app_config || {}) as AppConfig) || {};

        try {
            // Workday OAuth endpoints are tenant-specific
            // (https://{host}/ccx/oauth2/{tenant}/token), so the tenant host and
            // tenant name are captured at connect time and forwarded by the
            // connect widget as the `host`/`tenant` query params, falling back
            // to the host configured on the app (`app_config.org_url`).
            const host = normalizeWorkdayHost((request.query.host as string | undefined) || appConfig.org_url || '');
            const workdayTenant = String((request.query.tenant as string | undefined) || '').trim();

            if (!host || !workdayTenant) {
                throw new Error('Workday tenant host and tenant name are required to connect a Workday account');
            }

            const workdayHostUrl = `https://${host}`;
            const tokenUrl = getWorkdayTokenUrl({
                app_config: { ...appConfig, org_url: workdayHostUrl },
                tp_customer_id: workdayTenant,
            });

            const effectiveClientId = clientId || config.WORKDAY_CLIENT_ID;
            const effectiveClientSecret = clientSecret || config.WORKDAY_CLIENT_SECRET;

            // Workday authenticates the API client at the token endpoint with
            // HTTP Basic auth and an authorization_code grant.
            const result: any = await axios({
                method: 'post',
                url: tokenUrl,
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    Authorization: `Basic ${Buffer.from(`${effectiveClientId}:${effectiveClientSecret}`).toString(
                        'base64',
                    )}`,
                },
                data: qs.stringify({
                    grant_type: 'authorization_code',
                    code: code,
                    redirect_uri: `${config.OAUTH_REDIRECT_BASE}/workday`,
                }),
            });

            logInfo('OAuth creds for Workday', { tenant: workdayTenant, host });

            const storedAppConfig = {
                ...appConfig,
                org_url: workdayHostUrl,
            };

            await xprisma.connections.upsert({
                where: {
                    id: tenantId,
                },
                create: {
                    id: tenantId,
                    t_id: tenantId,
                    tp_id: integrationId,
                    tp_access_token: result.data.access_token,
                    tp_refresh_token: result.data.refresh_token,
                    tp_customer_id: workdayTenant,
                    tp_account_url: workdayHostUrl,
                    app_client_id: effectiveClientId,
                    app_client_secret: effectiveClientSecret,
                    app_config: storedAppConfig,
                    owner_account_public_token: revertPublicKey,
                    appId: account?.apps[0].id,
                    environmentId: environmentId,
                },
                update: {
                    tp_access_token: result.data.access_token,
                    tp_refresh_token: result.data.refresh_token,
                    app_client_id: effectiveClientId,
                    app_client_secret: effectiveClientSecret,
                    tp_id: integrationId,
                    appId: account?.apps[0].id,
                    tp_customer_id: workdayTenant,
                    tp_account_url: workdayHostUrl,
                    app_config: storedAppConfig,
                },
            });

            // svix stuff here
            await sendConnectionAddedEvent(svixAppId, tenantId, TP_ID.workday, result.data.access_token, workdayTenant);

            return processOAuthResult({
                status: true,
                revertPublicKey,
                tenantSecretToken,
                response,
                tenantId: tenantId,
                integrationName: mapIntegrationIdToIntegrationName[integrationId],
                tpCustomerId: workdayTenant,
                redirectUrl,
            });
        } catch (error: any) {
            return processOAuthResult({
                status: false,
                error,
                revertPublicKey,
                tenantSecretToken,
                response,
                tenantId: tenantId,
                integrationName: mapIntegrationIdToIntegrationName[integrationId],
                redirectUrl,
            });
        }
    }
}

export default new WorkdayAuthHandler();
