import {
    buildWorkableParams,
    getWorkableBaseUrl,
    getWorkableCollection,
    getWorkableHeaders,
    getWorkableNextCursor,
    getWorkableSubdomain,
} from './workable';

describe('workable helpers', () => {
    describe('getWorkableSubdomain', () => {
        it('reads the subdomain from app_config', () => {
            expect(getWorkableSubdomain({ app_config: { subdomain: 'acme' } })).toBe('acme');
        });

        it('normalizes a full account url', () => {
            expect(getWorkableSubdomain({ tp_account_url: 'https://acme.workable.com/' })).toBe('acme');
        });

        it('falls back to tp_customer_id', () => {
            expect(getWorkableSubdomain({ tp_customer_id: 'acme' })).toBe('acme');
        });

        it('throws when no subdomain is stored on the connection', () => {
            expect(() => getWorkableSubdomain({})).toThrow('Workable account subdomain is required');
        });
    });

    describe('getWorkableBaseUrl', () => {
        it('builds the SPI v3 base url for the account subdomain', () => {
            expect(getWorkableBaseUrl({ app_config: { subdomain: 'acme' } })).toBe('https://acme.workable.com/spi/v3');
        });
    });

    describe('getWorkableHeaders', () => {
        it('sends the access token as a bearer token', () => {
            expect(getWorkableHeaders('token-123')).toEqual({
                Authorization: 'Bearer token-123',
                Accept: 'application/json',
                'Content-Type': 'application/json',
            });
        });
    });

    describe('buildWorkableParams', () => {
        it('maps pageSize/cursor to limit/since_id and passes fields through', () => {
            expect(buildWorkableParams({ pageSize: 25, cursor: 'cand_1', fields: { stage: 'applied' } })).toEqual({
                stage: 'applied',
                limit: 25,
                since_id: 'cand_1',
            });
        });

        it('omits limit when pageSize is not a number', () => {
            expect(buildWorkableParams({ pageSize: Number.NaN })).toEqual({});
        });
    });

    describe('getWorkableCollection', () => {
        it('unwraps the named collection key', () => {
            expect(getWorkableCollection({ candidates: [{ id: 1 }] }, 'candidates')).toEqual([{ id: 1 }]);
        });

        it('falls back to a bare array payload', () => {
            expect(getWorkableCollection([{ id: 2 }], 'jobs')).toEqual([{ id: 2 }]);
        });

        it('returns an empty array for unexpected payloads', () => {
            expect(getWorkableCollection({ paging: {} }, 'jobs')).toEqual([]);
        });
    });

    describe('getWorkableNextCursor', () => {
        it('extracts since_id from the paging.next url', () => {
            expect(
                getWorkableNextCursor({
                    paging: { next: 'https://acme.workable.com/spi/v3/candidates?since_id=cand_9&limit=25' },
                }),
            ).toBe('cand_9');
        });

        it('extracts max_id when since_id is absent', () => {
            expect(getWorkableNextCursor({ paging: { next: 'https://acme.workable.com/spi/v3/jobs?max_id=42' } })).toBe(
                '42',
            );
        });

        it('returns undefined when there is no next page', () => {
            expect(getWorkableNextCursor({ paging: {} })).toBeUndefined();
            expect(getWorkableNextCursor({})).toBeUndefined();
        });
    });
});
