import test from 'node:test';
import assert from 'node:assert/strict';
import {
    normalizeWorkdayHost,
    validateWorkdayTenant,
    extractWorkdayConfigFromAccountUrl,
    buildWorkdayOAuthEndpoints,
    buildWorkdayAuthorizeUrl,
    buildWorkdayBasicAuthHeader,
    buildWorkdayProxyUrl,
    exchangeWorkdayAuthorizationCode,
    refreshWorkdayAccessToken,
    workdayProxyRequest,
} from './workdayClient.ts';

test('normalizeWorkdayHost accepts valid Workday hosts and strips paths/slashes', () => {
    assert.equal(
        normalizeWorkdayHost('wd2-impl-services1.workday.com/'),
        'https://wd2-impl-services1.workday.com',
    );
    assert.equal(
        normalizeWorkdayHost('https://wd5-services1.myworkday.com/ccx/api/v1/acme'),
        'https://wd5-services1.myworkday.com',
    );
});

test('normalizeWorkdayHost rejects non-HTTPS, non-Workday, private IPs, ports, and embedded credentials', () => {
    assert.throws(() => normalizeWorkdayHost('http://wd2-impl-services1.workday.com'), /HTTPS/);
    assert.throws(() => normalizeWorkdayHost('https://127.0.0.1'), /Blocked non-public/);
    assert.throws(() => normalizeWorkdayHost('https://169.254.169.254'), /Blocked non-public/);
    assert.throws(() => normalizeWorkdayHost('https://evil.example.com'), /Unexpected Workday hostname/);
    assert.throws(() => normalizeWorkdayHost('https://user:pass@wd2.workday.com'), /credentials/);
    assert.throws(() => normalizeWorkdayHost('https://wd2.workday.com:8443'), /Unsupported Workday port/);
});

test('validateWorkdayTenant validates identifiers and blocks traversal', () => {
    assert.equal(validateWorkdayTenant('acme_prod-01'), 'acme_prod-01');
    assert.throws(() => validateWorkdayTenant('../admin'), /Invalid Workday tenant/);
    assert.throws(() => validateWorkdayTenant('acme/prod'), /Invalid Workday tenant/);
    assert.throws(() => validateWorkdayTenant(''), /Invalid Workday tenant/);
});

test('buildWorkdayOAuthEndpoints and extractWorkdayConfigFromAccountUrl round-trip cleanly', () => {
    const endpoints = buildWorkdayOAuthEndpoints({
        host: 'wd2-impl-services1.workday.com',
        tenant: 'acme_corp',
    });
    assert.equal(endpoints.authorizeEndpoint, 'https://wd2-impl-services1.workday.com/ccx/oauth2/acme_corp/authorize');
    assert.equal(endpoints.tokenEndpoint, 'https://wd2-impl-services1.workday.com/ccx/oauth2/acme_corp/token');
    assert.equal(endpoints.apiBaseUrl, 'https://wd2-impl-services1.workday.com/ccx/api/v1/acme_corp');

    assert.deepEqual(extractWorkdayConfigFromAccountUrl(endpoints.apiBaseUrl), {
        host: 'https://wd2-impl-services1.workday.com',
        tenant: 'acme_corp',
    });

    assert.deepEqual(
        extractWorkdayConfigFromAccountUrl('https://wd5-services1.myworkday.com/ccx/api/recruiting/v1/my_tenant/jobRequisitions'),
        {
            host: 'https://wd5-services1.myworkday.com',
            tenant: 'my_tenant',
        },
    );
});

test('buildWorkdayAuthorizeUrl includes required OAuth query parameters and custom authorize override', () => {
    const url = new URL(
        buildWorkdayAuthorizeUrl({
            host: 'wd2-impl-services1.workday.com',
            tenant: 'acme',
            clientId: 'client_123',
            redirectUri: 'https://app.revert.dev/oauth-callback/workday',
            state: '{"tenantId":"t1"}',
            scopes: ['recruiting', 'staffing'],
            authorizeUrl: 'https://impl.workday.com/acme/authorize',
        }),
    );
    assert.equal(url.origin + url.pathname, 'https://impl.workday.com/acme/authorize');
    assert.equal(url.searchParams.get('client_id'), 'client_123');
    assert.equal(url.searchParams.get('redirect_uri'), 'https://app.revert.dev/oauth-callback/workday');
    assert.equal(url.searchParams.get('response_type'), 'code');
    assert.equal(url.searchParams.get('state'), '{"tenantId":"t1"}');
    assert.equal(url.searchParams.get('scope'), 'recruiting staffing');
});

test('exchangeWorkdayAuthorizationCode sends Basic auth and urlencoded body', async () => {
    let captured = null;
    const mockHttp = async (req) => {
        captured = req;
        return {
            data: {
                access_token: 'wd_access_1',
                refresh_token: 'wd_refresh_1',
                token_type: 'Bearer',
            },
        };
    };

    const tokenData = await exchangeWorkdayAuthorizationCode(
        {
            host: 'wd2-impl-services1.workday.com',
            tenant: 'acme',
            clientId: 'cid',
            clientSecret: 'csec',
            code: 'auth_code_99',
            redirectUri: 'https://app.revert.dev/oauth-callback/workday',
        },
        mockHttp,
    );

    assert.equal(tokenData.access_token, 'wd_access_1');
    assert.equal(tokenData.refresh_token, 'wd_refresh_1');
    assert.equal(captured.method, 'post');
    assert.equal(captured.url, 'https://wd2-impl-services1.workday.com/ccx/oauth2/acme/token');
    assert.equal(captured.headers.Authorization, buildWorkdayBasicAuthHeader('cid', 'csec'));
    assert.equal(captured.headers['Content-Type'], 'application/x-www-form-urlencoded');
    const parsedBody = new URLSearchParams(captured.data);
    assert.equal(parsedBody.get('grant_type'), 'authorization_code');
    assert.equal(parsedBody.get('code'), 'auth_code_99');
    assert.equal(parsedBody.get('redirect_uri'), 'https://app.revert.dev/oauth-callback/workday');
});

test('exchangeWorkdayAuthorizationCode rejects missing access_token or missing credentials', async () => {
    await assert.rejects(
        () =>
            exchangeWorkdayAuthorizationCode(
                {
                    host: 'wd2-impl-services1.workday.com',
                    tenant: 'acme',
                    clientId: 'cid',
                    clientSecret: 'csec',
                    code: 'auth_code_99',
                    redirectUri: 'https://app.revert.dev/oauth-callback/workday',
                },
                async () => ({ data: {} }),
            ),
        /access_token/,
    );
    await assert.rejects(
        () =>
            exchangeWorkdayAuthorizationCode(
                {
                    host: 'wd2-impl-services1.workday.com',
                    tenant: 'acme',
                    clientId: '',
                    clientSecret: 'csec',
                    code: 'auth_code_99',
                    redirectUri: 'https://app.revert.dev/oauth-callback/workday',
                },
                async () => ({ data: { access_token: 'x' } }),
            ),
        /client_id/,
    );
});

test('refreshWorkdayAccessToken preserves non-expiring refresh_token and supports rotation', async () => {
    const persisted = await refreshWorkdayAccessToken(
        {
            host: 'wd2-impl-services1.workday.com',
            tenant: 'acme',
            clientId: 'cid',
            clientSecret: 'csec',
            refreshToken: 'wd_refresh_persistent',
        },
        async () => ({ data: { access_token: 'wd_access_2', token_type: 'Bearer' } }),
    );
    assert.equal(persisted.access_token, 'wd_access_2');
    assert.equal(persisted.refresh_token, 'wd_refresh_persistent');

    const rotated = await refreshWorkdayAccessToken(
        {
            host: 'wd2-impl-services1.workday.com',
            tenant: 'acme',
            clientId: 'cid',
            clientSecret: 'csec',
            refreshToken: 'wd_refresh_old',
        },
        async () => ({ data: { access_token: 'wd_access_3', refresh_token: 'wd_refresh_new' } }),
    );
    assert.equal(rotated.refresh_token, 'wd_refresh_new');
});

test('buildWorkdayProxyUrl builds safe paths and blocks SSRF, encoded traversal, and backslashes', () => {
    assert.equal(
        buildWorkdayProxyUrl({
            host: 'wd2-impl-services1.workday.com',
            tenant: 'acme',
            path: '/workers?limit=20',
        }),
        'https://wd2-impl-services1.workday.com/ccx/api/v1/acme/workers?limit=20',
    );
    assert.equal(
        buildWorkdayProxyUrl({
            host: 'wd2-impl-services1.workday.com',
            tenant: 'acme',
            path: 'ccx/api/recruiting/v1/acme/jobRequisitions',
        }),
        'https://wd2-impl-services1.workday.com/ccx/api/recruiting/v1/acme/jobRequisitions',
    );
    assert.throws(
        () => buildWorkdayProxyUrl({ host: 'wd2.workday.com', tenant: 'acme', path: '../other/secret' }),
        /path traversal/,
    );
    assert.throws(
        () => buildWorkdayProxyUrl({ host: 'wd2.workday.com', tenant: 'acme', path: '%2e%2e/other/secret' }),
        /path traversal/,
    );
    assert.throws(
        () => buildWorkdayProxyUrl({ host: 'wd2.workday.com', tenant: 'acme', path: 'workers%2f..%2fadmin' }),
        /path traversal/,
    );
    assert.throws(
        () => buildWorkdayProxyUrl({ host: 'wd2.workday.com', tenant: 'acme', path: 'workers\\..\\secret' }),
        /backslashes/,
    );
    assert.throws(
        () => buildWorkdayProxyUrl({ host: 'wd2.workday.com', tenant: 'acme', path: '%E0%A4%A' }),
        /percent-encoding/,
    );
    assert.throws(
        () => buildWorkdayProxyUrl({ host: 'wd2.workday.com', tenant: 'acme', path: 'https://evil.com/x' }),
        /must be relative/,
    );
    assert.throws(
        () => buildWorkdayProxyUrl({ host: 'wd2.workday.com', tenant: 'acme', path: '//evil.com/x' }),
        /must be relative/,
    );
});

test('workdayProxyRequest forwards Bearer token, method, payload, and query params', async () => {
    let captured = null;
    const mockHttp = async (req) => {
        captured = req;
        return { data: { data: [{ id: 'req_1' }], total: 1 } };
    };

    const result = await workdayProxyRequest(
        {
            host: 'wd2-impl-services1.workday.com',
            tenant: 'acme',
            accessToken: 'tok_xyz',
            method: 'GET',
            path: 'ccx/api/recruiting/v1/acme/jobRequisitions',
            params: { limit: 10, offset: 0 },
        },
        mockHttp,
    );

    assert.deepEqual(result, { data: [{ id: 'req_1' }], total: 1 });
    assert.equal(captured.headers.Authorization, 'Bearer tok_xyz');
    assert.equal(captured.url, 'https://wd2-impl-services1.workday.com/ccx/api/recruiting/v1/acme/jobRequisitions');
    assert.deepEqual(captured.params, { limit: 10, offset: 0 });
});
