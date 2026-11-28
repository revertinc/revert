import config from '../../../../config';
import { logInfo } from '../../../../helpers/logger';
import { xprisma } from '../../../../prisma/client';
import { TP_ID } from '@prisma/client';
import { IntegrationAuthProps, mapIntegrationIdToIntegrationName, AppConfig } from '../../../../constants/common';
import processOAuthResult from '../../../../helpers/auth/processOAuthResult';
import sendConnectionAddedEvent from '../../../../helpers/webhooks/connection';
import BaseOAuthHandler from '../../../../helpers/auth/baseOAuthHandler';
import {
    buildWorkdayOAuthEndpoints,
    exchangeWorkdayAuthorizationCode,
} from '../../../../services/ats/workday/workdayClient';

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
        redirectUrl,
    }: IntegrationAuthProps) {
        const appConfig = (account?.apps?.[0]?.app_config as AppConfig) || {};
        const workdayHost = appConfig.workday_host || appConfig.org_url || config.WORKDAY_HOST;
        const workdayTenant = appConfig.workday_tenant || config.WORKDAY_TENANT;
        const workdayTokenUrl = appConfig.workday_token_url;

        const effectiveClientId = clientId || config.WORKDAY_CLIENT_ID;
        const effectiveClientSecret = clientSecret || config.WORKDAY_CLIENT_SECRET;

        try {
            const endpoints = buildWorkdayOAuthEndpoints({
                host: workdayHost,
                tenant: workdayTenant,
                tokenUrl: workdayTokenUrl,
            });

            const tokenData = await exchangeWorkdayAuthorizationCode({
                host: endpoints.host,
                tenant: endpoints.tenant,
                clientId: effectiveClientId,
                clientSecret: effectiveClientSecret,
                code,
                redirectUri: `${config.OAUTH_REDIRECT_BASE}/workday`,
                tokenUrl: workdayTokenUrl,
            });

            logInfo('OAuth creds acquired for Workday tenant', endpoints.tenant);

            const tpCustomerId = `Workday_${endpoints.tenant}`;
            const connectionAppConfig = {
                workday_host: endpoints.host,
                workday_tenant: endpoints.tenant,
                ...(workdayTokenUrl ? { workday_token_url: workdayTokenUrl } : {}),
            };

            await xprisma.connections.upsert({
                where: {
                    id: tenantId,
                },
                create: {
                    id: tenantId,
                    t_id: tenantId,
                    tp_id: integrationId,
                    tp_access_token: tokenData.access_token,
                    tp_refresh_token: tokenData.refresh_token,
                    tp_customer_id: tpCustomerId,
                    tp_account_url: endpoints.apiBaseUrl,
                    app_client_id: effectiveClientId,
                    app_client_secret: effectiveClientSecret,
                    app_config: connectionAppConfig,
                    owner_account_public_token: revertPublicKey,
                    appId: account?.apps?.[0]?.id,
                    environmentId: environmentId,
                },
                update: {
                    tp_access_token: tokenData.access_token,
                    ...(tokenData.refresh_token ? { tp_refresh_token: tokenData.refresh_token } : {}),
                    tp_account_url: endpoints.apiBaseUrl,
                    app_client_id: effectiveClientId,
                    app_client_secret: effectiveClientSecret,
                    app_config: connectionAppConfig,
                    tp_id: integrationId,
                    appId: account?.apps?.[0]?.id,
                    tp_customer_id: tpCustomerId,
                },
            });

            await sendConnectionAddedEvent(svixAppId, tenantId, TP_ID.workday, tokenData.access_token, tpCustomerId);

            return processOAuthResult({
                status: true,
                revertPublicKey,
                tenantSecretToken,
                response,
                tenantId: tenantId,
                integrationName: mapIntegrationIdToIntegrationName[integrationId],
                tpCustomerId,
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
