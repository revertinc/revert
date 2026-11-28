import express from 'express';
import prisma from '../../../prisma/client';

import authRouter from './auth';
import { logError } from '../../../helpers/logger';
import { InternalServerError } from '../../../generated/typescript/api/resources/common';
import { AppConfig } from '../../../constants/common';
import config from '../../../config';
import { buildWorkdayOAuthEndpoints } from '../../../services/ats/workday/workdayClient';

const atsRouter = express.Router();

atsRouter.get('/ping', async (_, res) => {
    res.send({
        status: 'ok',
        message: 'PONG',
    });
});

atsRouter.get('/lever-app_config', async (req, res) => {
    try {
        const { revertPublicToken } = req.query;

        const app = await prisma.environments.findFirst({
            where: {
                public_token: String(revertPublicToken),
            },
            include: {
                apps: {
                    select: { app_config: true },
                    where: { tp_id: 'lever' },
                },
            },
        });

        const appConfig = app && (app.apps[0].app_config as AppConfig);

        if (appConfig?.env === 'Production') {
            return res.send({ status: 'ok', env: 'Production' });
        }

        return res.send({ status: 'ok', env: 'Sandbox' });
    } catch (error: any) {
        logError(error);
        throw new InternalServerError({
            error: 'Internal Server error',
        });
    }
});


atsRouter.get('/workday-app_config', async (req, res) => {
    try {
        const { revertPublicToken } = req.query;

        const envRecord = await prisma.environments.findFirst({
            where: {
                public_token: String(revertPublicToken),
            },
            include: {
                apps: {
                    select: { app_config: true },
                    where: { tp_id: 'workday' },
                },
            },
        });

        const appConfig = (envRecord?.apps?.[0]?.app_config as AppConfig) || {};
        const host = appConfig.workday_host || appConfig.org_url || config.WORKDAY_HOST;
        const tenant = appConfig.workday_tenant || config.WORKDAY_TENANT;
        if (!host || !tenant) {
            return res.status(400).send({
                status: 'error',
                error: 'Workday host and tenant must be configured',
            });
        }

        const endpoints = buildWorkdayOAuthEndpoints({
            host,
            tenant,
            authorizeUrl: appConfig.workday_authorize_url,
            tokenUrl: appConfig.workday_token_url,
        });

        return res.send({
            status: 'ok',
            workday_host: endpoints.host,
            workday_tenant: endpoints.tenant,
            authorize_url: endpoints.authorizeEndpoint,
        });
    } catch (error: any) {
        logError(error);
        throw new InternalServerError({
            error: 'Internal Server error',
        });
    }
});

atsRouter.use('/', authRouter);

export default atsRouter;
