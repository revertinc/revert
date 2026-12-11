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
                            source_tp_id: 'workable',
                            schema_id: 'root-schema-' + objType,
                            source_field_name: m.source_field_name ? m.source_field_name['workable'] ?? null : null,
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
    tp_id: 'workable',
    tp_access_token: 'workable-token',
    schema_mapping_id: undefined,
    app: { app_config: {} },
};
const account = { id: 'account1', accountFieldMappingConfig: undefined };

const makeRes = () => {
    const res: any = { locals: { connection, account }, send: jest.fn() };
    return res;
};

describe('Workable ATS integration', () => {
    beforeEach(() => {
        mockedAxios.mockReset();
    });

    describe('jobs', () => {
        it('getJobs: lists jobs with Bearer token and returns cursor from paging.next', async () => {
            mockedAxios.mockResolvedValueOnce({
                data: {
                    jobs: [
                        {
                            id: 'j1',
                            full_title: 'Engineer',
                            shortcode: 'eng',
                            state: 'published',
                            confidential: false,
                            created_on: '2026-01-01T00:00:00Z',
                            posted_on: '2026-01-02T00:00:00Z',
                            closed_on: null,
                            updated_on: '2026-01-03T00:00:00Z',
                        },
                        {
                            id: 'j2',
                            full_title: 'Designer',
                            shortcode: 'des',
                            state: 'draft',
                            confidential: true,
                            created_on: '2026-01-04T00:00:00Z',
                            posted_on: null,
                            closed_on: null,
                            updated_on: '2026-01-05T00:00:00Z',
                        },
                    ],
                    paging: { next: 'https://api.workable.com/api/v4/jobs?limit=100&cursor=abc123' },
                },
                status: 200,
                headers: {},
            });
            const res = makeRes();
            await jobServiceAts.getJobs({ query: { pageSize: '100', cursor: '' } } as any, res);
            expect(mockedAxios).toHaveBeenCalledWith(
                expect.objectContaining({
                    method: 'get',
                    url: 'https://api.workable.com/api/v4/jobs?limit=100',
                    headers: { Authorization: 'Bearer workable-token' },
                }),
            );
            expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'ok', next: 'abc123' }));
            const payload = res.send.mock.calls[0][0];
            expect(payload.results).toHaveLength(2);
            expect(payload.results[0].name).toBe('Engineer');
            expect(payload.results[0].requisition_id).toBe('eng');
            expect(payload.results[0].status).toBe('published');
        });

        it('getJob: fetches job by shortcode directly', async () => {
            mockedAxios.mockResolvedValueOnce({
                data: { id: 'j1', full_title: 'Engineer', shortcode: 'eng', state: 'published' },
                status: 200,
                headers: {},
            });
            const res = makeRes();
            await jobServiceAts.getJob({ params: { id: 'eng' } } as any, res);
            expect(mockedAxios).toHaveBeenCalledWith(
                expect.objectContaining({ url: 'https://api.workable.com/api/v4/jobs/eng' }),
            );
            expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'ok' }));
        });

        it('getJob: falls back to scanning the list when direct fetch 404s', async () => {
            mockedAxios
                .mockRejectedValueOnce({ response: { status: 404 }, message: 'Not Found' })
                .mockResolvedValueOnce({
                    data: {
                        jobs: [{ id: 'j9', shortcode: 'real', full_title: 'Real', state: 'published' }],
                        paging: { next: null },
                    },
                    status: 200,
                    headers: {},
                });
            const res = makeRes();
            await jobServiceAts.getJob({ params: { id: 'j9' } } as any, res);
            expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'ok' }));
            const sent = res.send.mock.calls[0][0];
            expect(sent.result.requisition_id).toBe('real');
        });

        it('getJob: throws NotFoundError when the job does not exist', async () => {
            mockedAxios
                .mockRejectedValueOnce({ response: { status: 404 }, message: 'Not Found' })
                .mockResolvedValueOnce({
                    data: { jobs: [], paging: { next: null } },
                    status: 200,
                    headers: {},
                });
            const res = makeRes();
            await expect(jobServiceAts.getJob({ params: { id: 'nope' } } as any, res)).rejects.toThrow();
            expect(res.send).not.toHaveBeenCalled();
        });

        it('createJob: returns not supported for Workable', async () => {
            const res = makeRes();
            await jobServiceAts.createJob({ body: {}, query: { fields: '{}' } } as any, res);
            expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'ok' }));
            expect(mockedAxios).not.toHaveBeenCalled();
        });

        it('surfaces upstream 500 as InternalServerError', async () => {
            mockedAxios.mockRejectedValueOnce({ response: { status: 500 }, message: 'boom' });
            const res = makeRes();
            await expect(jobServiceAts.getJobs({ query: {} } as any, res)).rejects.toThrow('Internal server error');
        });
    });

    describe('candidates', () => {
        it('getCandidates: lists candidates with Bearer token', async () => {
            mockedAxios.mockResolvedValueOnce({
                data: {
                    candidates: [
                        {
                            id: 'c1',
                            firstname: 'Ada',
                            lastname: 'Lovelace',
                            headline: 'Analyst',
                            image_url: null,
                            account: { name: 'Acme' },
                        },
                    ],
                    paging: { next: 'https://api.workable.com/api/v4/candidates?limit=100&cursor=xyz' },
                },
                status: 200,
                headers: {},
            });
            const res = makeRes();
            await candidateServiceAts.getCandidates({ query: { pageSize: '100' } } as any, res);
            expect(mockedAxios).toHaveBeenCalledWith(
                expect.objectContaining({
                    method: 'get',
                    headers: { Authorization: 'Bearer workable-token' },
                }),
            );
            const payload = res.send.mock.calls[0][0];
            expect(payload.status).toBe('ok');
            expect(payload.next).toBe('xyz');
            expect(payload.results).toHaveLength(1);
            expect(payload.results[0].first_name).toBe('Ada');
            expect(payload.results[0].last_name).toBe('Lovelace');
            expect(payload.results[0].company).toBe('Acme');
            expect(payload.results[0].title).toBe('Analyst');
        });

        it('createCandidate: requires jobShortcode in fields', async () => {
            const res = makeRes();
            await expect(
                candidateServiceAts.createCandidate({ body: {}, query: { fields: '{}' } } as any, res),
            ).rejects.toThrow();
            expect(mockedAxios).not.toHaveBeenCalled();
        });

        it('createCandidate: posts under the job shortcode', async () => {
            mockedAxios.mockResolvedValueOnce({ data: { id: 'c2' }, status: 201, headers: {} });
            const res = makeRes();
            await candidateServiceAts.createCandidate(
                { body: { name: 'Ada' }, query: { fields: '{"jobShortcode":"eng"}' } } as any,
                res,
            );
            expect(mockedAxios).toHaveBeenCalledWith(
                expect.objectContaining({
                    method: 'post',
                    url: 'https://api.workable.com/api/v4/jobs/eng/candidates',
                    data: { name: 'Ada' },
                }),
            );
            expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'ok' }));
        });

        it('updateCandidate: patches the candidate', async () => {
            mockedAxios.mockResolvedValueOnce({ data: { id: 'c1' }, status: 200, headers: {} });
            const res = makeRes();
            await candidateServiceAts.updateCandidate(
                { params: { id: 'c1' }, body: { headline: 'CTO' }, query: {} } as any,
                res,
            );
            expect(mockedAxios).toHaveBeenCalledWith(
                expect.objectContaining({
                    method: 'put',
                    url: 'https://api.workable.com/api/v4/candidates/c1',
                }),
            );
            expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'ok' }));
        });

        it('deleteCandidate: returns not supported', async () => {
            const res = makeRes();
            await candidateServiceAts.deleteCandidate({ params: { id: 'c1' }, query: {} } as any, res);
            expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'ok' }));
            expect(mockedAxios).not.toHaveBeenCalled();
        });
    });

    describe('departments', () => {
        it('getDepartments: accepts the bare-array response shape', async () => {
            mockedAxios.mockResolvedValueOnce({
                data: [
                    { id: 'd1', name: 'Engineering', parent_id: null },
                    { id: 'd2', name: 'Platform', parent_id: 'd1' },
                ],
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

        it('createDepartment: posts the department', async () => {
            mockedAxios.mockResolvedValueOnce({ data: { id: 'd3' }, status: 201, headers: {} });
            const res = makeRes();
            await departmentServiceAts.createDepartment({ body: { name: 'Data' }, query: {} } as any, res);
            expect(mockedAxios).toHaveBeenCalledWith(
                expect.objectContaining({ method: 'post', url: 'https://api.workable.com/api/v4/departments' }),
            );
            expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'ok' }));
        });

        it('updateDepartment: sends the full body (id, name, parent_id)', async () => {
            mockedAxios.mockResolvedValueOnce({ data: { id: 'd1' }, status: 200, headers: {} });
            const res = makeRes();
            await departmentServiceAts.updateDepartment(
                { params: { id: 'd1' }, body: { name: 'Eng' }, query: {} } as any,
                res,
            );
            const call = mockedAxios.mock.calls[0][0];
            expect(call.method).toBe('put');
            expect(call.url).toBe('https://api.workable.com/api/v4/departments/d1');
            expect(call.data).toEqual(expect.objectContaining({ id: 'd1', name: 'Eng' }));
        });

        it('deleteDepartment: deletes the department', async () => {
            mockedAxios.mockResolvedValueOnce({ data: null, status: 200, headers: {} });
            const res = makeRes();
            await departmentServiceAts.deleteDepartment({ params: { id: 'd1' } } as any, res);
            expect(mockedAxios).toHaveBeenCalledWith(
                expect.objectContaining({ method: 'delete', url: 'https://api.workable.com/api/v4/departments/d1' }),
            );
            expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'ok' }));
        });
    });

    describe('offers', () => {
        it('getOffers: returns not supported for Workable', async () => {
            const res = makeRes();
            await offerServiceAts.getOffers({ query: {} } as any, res);
            expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'ok' }));
            expect(mockedAxios).not.toHaveBeenCalled();
        });
    });

    describe('proxy', () => {
        it('tunnels arbitrary Workable API paths', async () => {
            mockedAxios.mockResolvedValueOnce({ data: { ok: true }, status: 200, headers: {} });
            const res = makeRes();
            await proxyServiceAts.tunnel(
                {
                    body: { path: 'jobs/eng/applications', method: 'GET', queryParams: { limit: 10 }, body: null },
                } as any,
                res,
            );
            expect(mockedAxios).toHaveBeenCalledWith(
                expect.objectContaining({
                    method: 'GET',
                    url: 'https://api.workable.com/api/v4/jobs/eng/applications',
                    headers: { Authorization: 'Bearer workable-token' },
                    params: { limit: 10 },
                }),
            );
            expect(res.send).toHaveBeenCalledWith({ result: { ok: true } });
        });
    });
});
