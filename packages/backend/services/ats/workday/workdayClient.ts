import https from 'https';

export interface WorkdayEndpointConfig {
    host: string;
    tenant: string;
    authorizeUrl?: string;
    tokenUrl?: string;
    apiPrefix?: string;
}

export interface WorkdayResolvedEndpoints {
    host: string;
    tenant: string;
    authorizeEndpoint: string;
    tokenEndpoint: string;
    apiBaseUrl: string;
}

export interface WorkdayTokenResponse {
    access_token: string;
    refresh_token?: string;
    token_type?: string;
    expires_in?: number;
    scope?: string;
}

export interface WorkdayHttpRequest {
    method: string;
    url: string;
    headers?: Record<string, string>;
    data?: unknown;
    params?: Record<string, string | number | boolean | undefined>;
}

export type WorkdayHttpClient = (req: WorkdayHttpRequest) => Promise<{ data: any }>;

const PRIVATE_HOST_PATTERNS = [
    /^localhost$/i,
    /^127\./,
    /^10\./,
    /^192\.168\./,
    /^169\.254\./,
    /^0\.0\.0\.0$/,
    /^172\.(1[6-9]|2\d|3[0-1])\./,
    /^\[::1\]$/,
    /^fc/i,
    /^fd/i,
    /^fe80:/i,
];

const TENANT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const VERSION_SEGMENT_PATTERN = /^v\d+(?:\.\d+)?$/i;

async function defaultHttpClient(req: WorkdayHttpRequest): Promise<{ data: any }> {
    const targetUrl = new URL(req.url);
    if (req.params) {
        for (const [key, value] of Object.entries(req.params)) {
            if (value !== undefined && value !== null) {
                targetUrl.searchParams.set(key, String(value));
            }
        }
    }

    const method = String(req.method || 'GET').toUpperCase();
    const headers: Record<string, string> = { ...(req.headers || {}) };
    let body: string | undefined;
    if (req.data !== undefined && method !== 'GET' && method !== 'HEAD') {
        if (typeof req.data === 'string') {
            body = req.data;
        } else {
            body = JSON.stringify(req.data);
            if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
                headers['Content-Type'] = 'application/json';
            }
        }
        headers['Content-Length'] = String(Buffer.byteLength(body, 'utf8'));
    }

    return new Promise((resolve, reject) => {
        const request = https.request(
            targetUrl,
            {
                method,
                headers,
                timeout: 15000,
            },
            (res) => {
                const chunks: Buffer[] = [];
                res.on('data', (chunk: Buffer | string) => {
                    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
                });
                res.on('end', () => {
                    const statusCode = res.statusCode || 0;
                    const rawText = Buffer.concat(chunks).toString('utf8');
                    let parsed: any = rawText;
                    try {
                        parsed = rawText ? JSON.parse(rawText) : {};
                    } catch {
                        // Keep raw text when Workday returns a non-JSON payload.
                    }

                    if (statusCode < 200 || statusCode >= 300) {
                        const err: any = new Error(`Workday HTTP ${statusCode}`);
                        err.response = { status: statusCode, data: parsed };
                        reject(err);
                        return;
                    }
                    resolve({ data: parsed });
                });
            },
        );

        request.on('timeout', () => {
            request.destroy(new Error('Workday HTTP request timed out'));
        });
        request.on('error', reject);

        if (body !== undefined) {
            request.write(body);
        }
        request.end();
    });
}

export function normalizeWorkdayHost(hostOrUrl: string): string {
    const raw = String(hostOrUrl || '').trim();
    if (!raw) {
        throw new Error('Workday host is required');
    }

    const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    let parsed: URL;
    try {
        parsed = new URL(withScheme);
    } catch {
        throw new Error(`Invalid Workday host URL: ${raw}`);
    }

    if (parsed.protocol !== 'https:') {
        throw new Error('Workday host must use HTTPS');
    }
    if (parsed.username || parsed.password) {
        throw new Error('Workday host must not contain embedded credentials');
    }
    if (parsed.port && parsed.port !== '443') {
        throw new Error(`Unsupported Workday port: ${parsed.port}`);
    }

    const hostname = parsed.hostname.toLowerCase();
    if (!hostname || PRIVATE_HOST_PATTERNS.some((re) => re.test(hostname))) {
        throw new Error(`Blocked non-public Workday host: ${hostname}`);
    }
    if (!hostname.endsWith('.workday.com') && !hostname.endsWith('.myworkday.com')) {
        throw new Error(`Unexpected Workday hostname: ${hostname}`);
    }

    return parsed.origin;
}

export function validateWorkdayTenant(tenant: string): string {
    const clean = String(tenant || '').trim();
    if (!clean || !TENANT_PATTERN.test(clean)) {
        throw new Error(`Invalid Workday tenant identifier: ${tenant}`);
    }
    return clean;
}

function validateOptionalWorkdayUrl(urlValue: string | undefined, label: string): string | undefined {
    if (!urlValue) return undefined;
    const raw = String(urlValue).trim();
    if (!raw) return undefined;
    let parsed: URL;
    try {
        parsed = new URL(raw);
    } catch {
        throw new Error(`Invalid ${label}: ${raw}`);
    }
    normalizeWorkdayHost(parsed.origin);
    return parsed.toString().replace(/\/+$/, '');
}

export function extractWorkdayConfigFromAccountUrl(accountUrl?: string | null): {
    host?: string;
    tenant?: string;
} {
    if (!accountUrl) return {};
    try {
        const parsed = new URL(accountUrl);
        const host = normalizeWorkdayHost(parsed.origin);
        const parts = parsed.pathname.split('/').filter(Boolean);
        const ccxIdx = parts.indexOf('ccx');
        if (ccxIdx >= 0) {
            if (parts[ccxIdx + 1] === 'oauth2' && parts[ccxIdx + 2]) {
                return { host, tenant: validateWorkdayTenant(parts[ccxIdx + 2]) };
            }
            if (parts[ccxIdx + 1] === 'api' && parts.length >= ccxIdx + 4) {
                const afterApi = parts.slice(ccxIdx + 2);
                const verIdx = afterApi.findIndex((seg) => VERSION_SEGMENT_PATTERN.test(seg));
                const candidate = verIdx >= 0 && afterApi[verIdx + 1] ? afterApi[verIdx + 1] : parts[parts.length - 1];
                return { host, tenant: validateWorkdayTenant(candidate) };
            }
        }
        return { host };
    } catch {
        return {};
    }
}

export function buildWorkdayOAuthEndpoints(cfg: WorkdayEndpointConfig): WorkdayResolvedEndpoints {
    const host = normalizeWorkdayHost(cfg.host);
    const tenant = validateWorkdayTenant(cfg.tenant);
    const apiPrefix = String(cfg.apiPrefix || 'v1').replace(/^\/+|\/+$/g, '');
    if (!apiPrefix || apiPrefix.includes('..') || !/^[A-Za-z0-9._/-]+$/.test(apiPrefix)) {
        throw new Error(`Invalid Workday API prefix: ${cfg.apiPrefix}`);
    }

    const authorizeEndpoint =
        validateOptionalWorkdayUrl(cfg.authorizeUrl, 'Workday authorize URL') ||
        `${host}/ccx/oauth2/${encodeURIComponent(tenant)}/authorize`;
    const tokenEndpoint =
        validateOptionalWorkdayUrl(cfg.tokenUrl, 'Workday token URL') ||
        `${host}/ccx/oauth2/${encodeURIComponent(tenant)}/token`;
    const apiBaseUrl = `${host}/ccx/api/${apiPrefix}/${encodeURIComponent(tenant)}`;

    return {
        host,
        tenant,
        authorizeEndpoint,
        tokenEndpoint,
        apiBaseUrl,
    };
}

export function buildWorkdayAuthorizeUrl(params: {
    host: string;
    tenant: string;
    clientId: string;
    redirectUri: string;
    state: string;
    scopes?: string[];
    authorizeUrl?: string;
}): string {
    const { authorizeEndpoint } = buildWorkdayOAuthEndpoints({
        host: params.host,
        tenant: params.tenant,
        authorizeUrl: params.authorizeUrl,
    });
    const url = new URL(authorizeEndpoint);
    url.searchParams.set('client_id', params.clientId);
    url.searchParams.set('redirect_uri', params.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('state', params.state);
    if (params.scopes && params.scopes.length > 0) {
        url.searchParams.set('scope', params.scopes.join(' '));
    }
    return url.toString();
}

export function buildWorkdayBasicAuthHeader(clientId: string, clientSecret: string): string {
    if (!clientId || !clientSecret) {
        throw new Error('Workday client_id and client_secret are required');
    }
    return 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
}

export function buildWorkdayProxyUrl(params: {
    host: string;
    tenant: string;
    path: string;
    apiPrefix?: string;
}): string {
    const { host, apiBaseUrl } = buildWorkdayOAuthEndpoints({
        host: params.host,
        tenant: params.tenant,
        apiPrefix: params.apiPrefix,
    });
    const rawPath = String(params.path || '').trim();
    if (!rawPath) {
        throw new Error('Workday proxy path is required');
    }
    if (/^https?:\/\//i.test(rawPath) || rawPath.startsWith('//')) {
        throw new Error('Workday proxy path must be relative');
    }
    const cleanPath = rawPath.replace(/^\/+/, '');
    const pathOnly = cleanPath.split('?')[0].split('#')[0];

    let decodedPath: string;
    try {
        decodedPath = decodeURIComponent(pathOnly);
    } catch {
        throw new Error('Workday proxy path contains invalid percent-encoding');
    }

    if (decodedPath.includes('\\') || pathOnly.includes('\\')) {
        throw new Error('Workday proxy path must not contain backslashes');
    }
    const rawSegments = pathOnly.split('/');
    const decodedSegments = decodedPath.split('/');
    if (
        rawSegments.some((seg) => seg === '..' || seg === '.') ||
        decodedSegments.some((seg) => seg === '..' || seg === '.')
    ) {
        throw new Error('Workday proxy path must not contain path traversal segments');
    }

    const candidateUrl = cleanPath.startsWith('ccx/api/') ? `${host}/${cleanPath}` : `${apiBaseUrl}/${cleanPath}`;
    const resolved = new URL(candidateUrl);
    if (resolved.origin !== host) {
        throw new Error('Workday proxy URL resolved outside expected host');
    }
    return candidateUrl;
}

export async function exchangeWorkdayAuthorizationCode(
    params: {
        host: string;
        tenant: string;
        clientId: string;
        clientSecret: string;
        code: string;
        redirectUri: string;
        tokenUrl?: string;
    },
    httpClient: WorkdayHttpClient = defaultHttpClient,
): Promise<WorkdayTokenResponse> {
    if (!params.code) {
        throw new Error('Workday authorization code is required');
    }
    const { tokenEndpoint } = buildWorkdayOAuthEndpoints({
        host: params.host,
        tenant: params.tenant,
        tokenUrl: params.tokenUrl,
    });
    const authHeader = buildWorkdayBasicAuthHeader(params.clientId, params.clientSecret);
    const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code: params.code,
        redirect_uri: params.redirectUri,
    }).toString();

    const response = await httpClient({
        method: 'post',
        url: tokenEndpoint,
        headers: {
            Authorization: authHeader,
            'Content-Type': 'application/x-www-form-urlencoded',
        },
        data: body,
    });

    const data = response?.data as WorkdayTokenResponse | undefined;
    if (!data?.access_token) {
        throw new Error('Workday token endpoint did not return an access_token');
    }
    return data;
}

export async function refreshWorkdayAccessToken(
    params: {
        host: string;
        tenant: string;
        clientId: string;
        clientSecret: string;
        refreshToken: string;
        tokenUrl?: string;
    },
    httpClient: WorkdayHttpClient = defaultHttpClient,
): Promise<WorkdayTokenResponse> {
    if (!params.refreshToken) {
        throw new Error('Workday refresh_token is required');
    }
    const { tokenEndpoint } = buildWorkdayOAuthEndpoints({
        host: params.host,
        tenant: params.tenant,
        tokenUrl: params.tokenUrl,
    });
    const authHeader = buildWorkdayBasicAuthHeader(params.clientId, params.clientSecret);
    const body = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: params.refreshToken,
    }).toString();

    const response = await httpClient({
        method: 'post',
        url: tokenEndpoint,
        headers: {
            Authorization: authHeader,
            'Content-Type': 'application/x-www-form-urlencoded',
        },
        data: body,
    });

    const data = response?.data as WorkdayTokenResponse | undefined;
    if (!data?.access_token) {
        throw new Error('Workday token refresh did not return an access_token');
    }

    return {
        ...data,
        refresh_token: data.refresh_token || params.refreshToken,
    };
}

export async function workdayProxyRequest(
    params: {
        host: string;
        tenant: string;
        accessToken: string;
        method: string;
        path: string;
        data?: unknown;
        params?: Record<string, string | number | boolean | undefined>;
        apiPrefix?: string;
    },
    httpClient: WorkdayHttpClient = defaultHttpClient,
): Promise<any> {
    if (!params.accessToken) {
        throw new Error('Workday access token is required');
    }
    const url = buildWorkdayProxyUrl({
        host: params.host,
        tenant: params.tenant,
        path: params.path,
        apiPrefix: params.apiPrefix,
    });

    const response = await httpClient({
        method: params.method,
        url,
        headers: {
            Authorization: `Bearer ${params.accessToken}`,
            Accept: 'application/json',
        },
        data: params.data,
        params: params.params,
    });

    return response?.data;
}
