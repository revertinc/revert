import {
    buildWorkdayParams,
    getWorkdayApiBaseUrl,
    getWorkdayCollection,
    getWorkdayHeaders,
    getWorkdayHost,
    getWorkdayNextCursor,
    getWorkdayTenant,
    getWorkdayTokenUrl,
    normalizeWorkdayHost,
    parseWorkdayOffset,
} from './workday';

const connection = {
    app_config: { org_url: 'https://wd2-impl-services1.workday.com' },
    tp_customer_id: 'acme_corp',
};

describe('workday helpers', () => {
    describe('normalizeWorkdayHost', () => {
        it('strips the scheme and any path from a full url', () => {
            expect(normalizeWorkdayHost('https://wd5-services1.myworkday.com/ccx/api/v1/acme')).toBe(
                'wd5-services1.myworkday.com',
            );
        });

        it('leaves a bare host untouched', () => {
            expect(normalizeWorkdayHost('wd2-impl-services1.workday.com')).toBe('wd2-impl-services1.workday.com');
        });
    });

    describe('getWorkdayHost', () => {
        it('reads the host from app_config org_url', () => {
            expect(getWorkdayHost(connection)).toBe('wd2-impl-services1.workday.com');
        });

        it('falls back to tp_account_url', () => {
            expect(getWorkdayHost({ tp_account_url: 'https://wd3.workday.com/' })).toBe('wd3.workday.com');
        });

        it('throws when no host is stored on the connection', () => {
            expect(() => getWorkdayHost({})).toThrow('Workday tenant host is required');
        });
    });

    describe('getWorkdayTenant', () => {
        it('reads the tenant name from tp_customer_id', () => {
            expect(getWorkdayTenant(connection)).toBe('acme_corp');
        });

        it('throws when no tenant is stored on the connection', () => {
            expect(() => getWorkdayTenant({})).toThrow('Workday tenant name is required');
        });
    });

    describe('getWorkdayTokenUrl', () => {
        it('builds the tenant-scoped OAuth token endpoint', () => {
            expect(getWorkdayTokenUrl(connection)).toBe(
                'https://wd2-impl-services1.workday.com/ccx/oauth2/acme_corp/token',
            );
        });
    });

    describe('getWorkdayApiBaseUrl', () => {
        it('defaults to the REST v1 service', () => {
            expect(getWorkdayApiBaseUrl(connection)).toBe(
                'https://wd2-impl-services1.workday.com/ccx/api/v1/acme_corp',
            );
        });

        it('builds the recruiting service base url', () => {
            expect(getWorkdayApiBaseUrl(connection, 'recruiting/v1')).toBe(
                'https://wd2-impl-services1.workday.com/ccx/api/recruiting/v1/acme_corp',
            );
        });
    });

    describe('getWorkdayHeaders', () => {
        it('sends the access token as a bearer token', () => {
            expect(getWorkdayHeaders('token-123')).toEqual({
                Authorization: 'Bearer token-123',
                Accept: 'application/json',
                'Content-Type': 'application/json',
            });
        });
    });

    describe('parseWorkdayOffset', () => {
        it('parses a numeric cursor', () => {
            expect(parseWorkdayOffset('40')).toBe(40);
        });

        it('treats missing or invalid cursors as the first page', () => {
            expect(parseWorkdayOffset(undefined)).toBe(0);
            expect(parseWorkdayOffset('not-a-number')).toBe(0);
            expect(parseWorkdayOffset('-5')).toBe(0);
        });
    });

    describe('buildWorkdayParams', () => {
        it('maps pageSize/cursor to limit/offset and passes fields through', () => {
            expect(buildWorkdayParams({ pageSize: 20, cursor: '40', fields: { search: 'eng' } })).toEqual({
                search: 'eng',
                limit: 20,
                offset: 40,
            });
        });

        it('omits offset on the first page and limit when pageSize is not a number', () => {
            expect(buildWorkdayParams({ pageSize: Number.NaN, cursor: undefined })).toEqual({});
        });
    });

    describe('getWorkdayCollection', () => {
        it('unwraps the data array from the Workday envelope', () => {
            expect(getWorkdayCollection({ total: 2, data: [{ id: 1 }, { id: 2 }] })).toEqual([{ id: 1 }, { id: 2 }]);
        });

        it('falls back to a bare array payload', () => {
            expect(getWorkdayCollection([{ id: 3 }])).toEqual([{ id: 3 }]);
        });

        it('returns an empty array for unexpected payloads', () => {
            expect(getWorkdayCollection({ total: 0 })).toEqual([]);
        });
    });

    describe('getWorkdayNextCursor', () => {
        it('returns the next offset while more results remain', () => {
            expect(getWorkdayNextCursor({ total: 50, data: new Array(20) }, { pageSize: 20, cursor: '0' })).toBe('20');
            expect(getWorkdayNextCursor({ total: 50, data: new Array(20) }, { pageSize: 20, cursor: '20' })).toBe('40');
        });

        it('returns undefined on the last page', () => {
            expect(
                getWorkdayNextCursor({ total: 50, data: new Array(10) }, { pageSize: 20, cursor: '40' }),
            ).toBeUndefined();
        });

        it('returns undefined when the total is unknown', () => {
            expect(getWorkdayNextCursor({ data: [{ id: 1 }] }, { pageSize: 20, cursor: undefined })).toBeUndefined();
        });
    });
});
