import { jest } from '@jest/globals';
import axios from 'axios';

jest.mock('axios');
jest.mock('@prisma/client', () => {
    const actual: any = jest.requireActual('@prisma/client');
    return {
        ...actual,
        PrismaClient: class {
            constructor() {}
            schemas = {
                findFirst: jest.fn().mockImplementation(async (args: any) => {
                    const { atsFields } = require('../../prisma/fields');
                    const { rootSchemaMappingId } = require('../../constants/common');
                    const andList: any[] = args?.where?.AND || [args?.where];
                    const objType = andList.find((c: any) => c && 'object' in c)?.object;
                    const sid = andList.find((c: any) => c && 'schema_mapping_id' in c)?.schema_mapping_id;
                    if (sid && sid !== rootSchemaMappingId) return null;
                    const entry: any[] = (atsFields as any)[objType];
                    if (!entry) return null;
                    return {
                        id: 'root-schema-' + objType,
                        object: objType,
                        fields: entry.map((m: any) => m.target_field_name),
                        fieldMappings: entry.map((m: any) => ({
                            source_tp_id: 'workday',
                            schema_id: 'root-schema-' + objType,
                            source_field_name: m.source_field_name ? m.source_field_name['workday'] ?? null : null,
                            target_field_name: m.target_field_name,
                            is_standard_field: true,
                        })),
                    };
                }),
            };
        },
    };
});

jest.mock('../../helpers/authMiddleware', () => ({
    __esModule: true,
    default: () => jest.fn(),
}));
jest.mock('../../helpers/tenantIdMiddleware', () => ({
    __esModule: true,
    default: () => jest.fn(),
}));
jest.mock('../../helpers/logger', () => ({
    logInfo: jest.fn(),
    logError: jest.fn(),
    logDebug: jest.fn(),
}));

import { jobServiceAts } from './job';
import { candidateServiceAts } from './candidate';
import { departmentServiceAts } from './department';
import { offerServiceAts } from './offer';
import { proxyServiceAts } from './proxy';

const mockedAxios = axios as unknown as jest.MockedFunction<
    (config: any) => Promise<{ data: any; status: number; headers: any }>
>;

const connection = {
    id: 'tenant1',
    t_id: 'tenant1',
    tp_id: 'workday',
    tp_access_token: 'workday-token',
    schema_mapping_id: undefined,
    app: { app_config: { org_url: 'https://acme.wd5.myworkday.com' } },
};
const account = { id: 'account1', accountFieldMappingConfig: undefined };

const makeRes = (conn = connection) => {
    const res: any = { locals: { connection: conn, account }, send: jest.fn() };
    return res;
};

describe('Workday ATS integration', () => {
    beforeEach(() => {
        mockedAxios.mockReset();
    });

    describe('jobs', () => {
        it('getJobs: lists job requisitions with Bearer token and offset pagination', async () => {
            mockedAxios.mockResolvedValueOnce({
                data: {
                    data: [
                        { id: 'jr1', title: 'Engineer' },
                        { id: 'jr2', title: 'Designer' },
                    ],
                    total: 150,
                    offset: 0,
                    limit: 100,
                },
                status: 200,
                headers: {},
            });
            const res = makeRes();
            await jobServiceAts.getJobs({ query: { pageSize: '100', cursor: '' } } as any, res);
            expect(mockedAxios).toHaveBeenCalledWith(
                expect.objectContaining({
                    method: 'get',
                    url: 'https://acme.wd5.myworkday.com/api/v1/acme/jobRequisitions?limit=100&offset=0',
                    headers: { Authorization: 'Bearer workday-token' },
                }),
            );
            const payload = res.send.mock.calls[0][0];
            expect(payload.status).toBe('ok');
            expect(payload.next).toBe('100');
            expect(payload.results).toHaveLength(2);
            expect(payload.results[0].name).toBe('Engineer');
        });

        it('getJobs: continues from a provided offset cursor', async () => {
            mockedAxios.mockResolvedValueOnce({
                data: { data: [], total: 100, offset: 100, limit: 100 },
                status: 200,
                headers: {},
            });
            const res = makeRes();
            await jobServiceAts.getJobs({ query: { cursor: '100' } } as any, res);
            expect(mockedAxios).toHaveBeenCalledWith(
                expect.objectContaining({
                    url: 'https://acme.wd5.myworkday.com/api/v1/acme/jobRequisitions?limit=100&offset=100',
                }),
            );
            const payload = res.send.mock.calls[0][0];
            expect(payload.next).toBeUndefined();
        });

        it('getJob: fetches a job requisition by id', async () => {
            mockedAxios.mockResolvedValueOnce({
                data: { id: 'jr1', title: 'Engineer' },
                status: 200,
                headers: {},
            });
            const res = makeRes();
            await jobServiceAts.getJob({ params: { id: 'jr1' } } as any, res);
            expect(mockedAxios).toHaveBeenCalledWith(
                expect.objectContaining({ url: 'https://acme.wd5.myworkday.com/api/v1/acme/jobRequisitions/jr1' }),
            );
            expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'ok' }));
        });

        it('createJob: returns not supported for Workday', async () => {
            const res = makeRes();
            await jobServiceAts.createJob({ body: {}, query: { fields: '{}' } } as any, res);
            expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'ok' }));
            expect(mockedAxios).not.toHaveBeenCalled();
        });

        it('deleteJob: returns not supported for Workday', async () => {
            const res = makeRes();
            await jobServiceAts.deleteJob({ params: { id: 'jr1' } } as any, res);
            expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'ok' }));
            expect(mockedAxios).not.toHaveBeenCalled();
        });

        it('surfaces upstream 500 as InternalServerError', async () => {
            mockedAxios.mockRejectedValueOnce({ response: { status: 500 }, message: 'boom' });
            const res = makeRes();
            await expect(jobServiceAts.getJobs({ query: {} } as any, res)).rejects.toThrow('Internal server error');
        });

        it('rejects with a clear error when the app has no org_url', async () => {
            const noOrg = { ...connection, app: { app_config: {} } } as any;
            const res = makeRes(noOrg);
            await expect(jobServiceAts.getJobs({ query: {} } as any, res)).rejects.toThrow(
                'Workday org_url is not configured for this app',
            );
            expect(mockedAxios).not.toHaveBeenCalled();
        });
    });

    describe('candidates', () => {
        it('getCandidates: lists candidates and maps firstName/lastName', async () => {
            mockedAxios.mockResolvedValueOnce({
                data: {
                    data: [{ id: 'c1', firstName: 'Ada', lastName: 'Lovelace' }],
                    total: 1,
                    offset: 0,
                    limit: 100,
                },
                status: 200,
                headers: {},
            });
            const res = makeRes();
            await candidateServiceAts.getCandidates({ query: { pageSize: '100' } } as any, res);
            expect(mockedAxios).toHaveBeenCalledWith(
                expect.objectContaining({
                    method: 'get',
                    url: 'https://acme.wd5.myworkday.com/api/v1/acme/candidates?limit=100&offset=0',
                    headers: { Authorization: 'Bearer workday-token' },
                }),
            );
            const payload = res.send.mock.calls[0][0];
            expect(payload.results).toHaveLength(1);
            expect(payload.results[0].first_name).toBe('Ada');
            expect(payload.results[0].last_name).toBe('Lovelace');
        });

        it('createCandidate: returns not supported for Workday', async () => {
            const res = makeRes();
            await candidateServiceAts.createCandidate({ body: { name: 'Ada' }, query: { fields: '{}' } } as any, res);
            expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'ok' }));
            expect(mockedAxios).not.toHaveBeenCalled();
        });

        it('updateCandidate: returns not supported for Workday', async () => {
            const res = makeRes();
            await candidateServiceAts.updateCandidate({ params: { id: 'c1' }, body: {}, query: {} } as any, res);
            expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'ok' }));
            expect(mockedAxios).not.toHaveBeenCalled();
        });
    });

    describe('departments', () => {
        it('getDepartments: lists organizations', async () => {
            mockedAxios.mockResolvedValueOnce({
                data: {
                    data: [
                        { id: 'd1', name: 'Engineering' },
                        { id: 'd2', name: 'Platform' },
                    ],
                    total: 2,
                    offset: 0,
                    limit: 100,
                },
                status: 200,
                headers: {},
            });
            const res = makeRes();
            await departmentServiceAts.getDepartments({ query: {} } as any, res);
            const payload = res.send.mock.calls[0][0];
            expect(payload.status).toBe('ok');
            expect(payload.results).toHaveLength(2);
            expect(payload.results[1].name).toBe('Platform');
        });

        it('getDepartment: fetches an organization by id', async () => {
            mockedAxios.mockResolvedValueOnce({
                data: { id: 'd1', name: 'Engineering' },
                status: 200,
                headers: {},
            });
            const res = makeRes();
            await departmentServiceAts.getDepartment({ params: { id: 'd1' } } as any, res);
            expect(mockedAxios).toHaveBeenCalledWith(
                expect.objectContaining({ url: 'https://acme.wd5.myworkday.com/api/v1/acme/organizations/d1' }),
            );
            expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'ok' }));
        });

        it('deleteDepartment: returns not supported for Workday', async () => {
            const res = makeRes();
            await departmentServiceAts.deleteDepartment({ params: { id: 'd1' } } as any, res);
            expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'ok' }));
            expect(mockedAxios).not.toHaveBeenCalled();
        });
    });

    describe('offers', () => {
        it('getOffers: lists offers', async () => {
            mockedAxios.mockResolvedValueOnce({
                data: { data: [{ id: 'o1' }], total: 1, offset: 0, limit: 100 },
                status: 200,
                headers: {},
            });
            const res = makeRes();
            await offerServiceAts.getOffers({ query: {} } as any, res);
            expect(mockedAxios).toHaveBeenCalledWith(
                expect.objectContaining({
                    url: 'https://acme.wd5.myworkday.com/api/v1/acme/offers?limit=100&offset=0',
                }),
            );
            const payload = res.send.mock.calls[0][0];
            expect(payload.status).toBe('ok');
            expect(payload.results).toHaveLength(1);
        });

        it('getOffer: returns not supported for Workday', async () => {
            const res = makeRes();
            await offerServiceAts.getOffer({ params: { id: 'o1' } } as any, res);
            expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'ok' }));
            expect(mockedAxios).not.toHaveBeenCalled();
        });
    });

    describe('proxy', () => {
        it('tunnels arbitrary Workday REST paths without duplicating query params', async () => {
            mockedAxios.mockResolvedValueOnce({ data: { total: 0, data: [] }, status: 200, headers: {} });
            const res = makeRes();
            await proxyServiceAts.tunnel(
                {
                    body: { path: 'workers', method: 'GET', queryParams: { limit: 10 }, body: null },
                } as any,
                res,
            );
            expect(mockedAxios).toHaveBeenCalledWith(
                expect.objectContaining({
                    method: 'GET',
                    url: 'https://acme.wd5.myworkday.com/api/v1/acme/workers',
                    headers: { Authorization: 'Bearer workday-token' },
                    params: { limit: 10 },
                }),
            );
            expect(res.send).toHaveBeenCalledWith({ result: { total: 0, data: [] } });
        });
    });
});
