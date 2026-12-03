import { AppConfig } from '../../constants/common';

type WorkdayConnection = {
    app_config?: unknown;
    tp_account_url?: string | null;
    tp_customer_id?: string | null;
    app?: {
        app_config?: unknown;
    } | null;
};

// Workday is tenant-hosted: every OAuth and REST URL for an account is scoped
// to the tenant's own host (e.g. wd2-impl-services1.workday.com) and tenant
// name (e.g. acme_corp):
//   authorize: https://{host}/ccx/oauth2/{tenant}/authorize
//   token:     https://{host}/ccx/oauth2/{tenant}/token
//   REST:      https://{host}/ccx/api/{service}/{tenant}/...
// The host is stored in the app config `org_url` (and mirrored onto
// `tp_account_url`); the tenant name is stored in `tp_customer_id` — the same
// connection fields the other ATS integrations use, no new storage is needed.
export const getWorkdayAppConfig = (connection: WorkdayConnection): AppConfig => {
    return ((connection.app_config || connection.app?.app_config || {}) as AppConfig) || {};
};

export const normalizeWorkdayHost = (value: string): string => {
    return String(value)
        .trim()
        .replace(/^https?:\/\//, '')
        .replace(/\/.*$/, '');
};

export const getWorkdayHost = (connection: WorkdayConnection): string => {
    const config = getWorkdayAppConfig(connection);
    const configuredValue = config.org_url || connection.tp_account_url;

    if (!configuredValue) {
        throw new Error('Workday tenant host is required (app_config.org_url)');
    }

    return normalizeWorkdayHost(configuredValue);
};

export const getWorkdayTenant = (connection: WorkdayConnection): string => {
    const tenant = connection.tp_customer_id;

    if (!tenant) {
        throw new Error('Workday tenant name is required (tp_customer_id)');
    }

    return String(tenant).trim();
};

export const getWorkdayHostUrl = (connection: WorkdayConnection): string => {
    return `https://${getWorkdayHost(connection)}`;
};

export const getWorkdayTokenUrl = (connection: WorkdayConnection): string => {
    return `${getWorkdayHostUrl(connection)}/ccx/oauth2/${getWorkdayTenant(connection)}/token`;
};

export type WorkdayService = 'v1' | 'recruiting/v1' | 'staffing/v1';

export const getWorkdayApiBaseUrl = (connection: WorkdayConnection, service: WorkdayService = 'v1'): string => {
    return `${getWorkdayHostUrl(connection)}/ccx/api/${service}/${getWorkdayTenant(connection)}`;
};

export const getWorkdayHeaders = (token: string) => ({
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
});

// Workday REST list endpoints are paginated with `limit`/`offset` and respond
// with a `{ total, data: [...] }` envelope. Revert's `cursor` carries the
// offset of the next page.
export const parseWorkdayOffset = (cursor?: unknown): number => {
    const offset = parseInt(String(cursor), 10);
    return Number.isNaN(offset) || offset < 0 ? 0 : offset;
};

export const buildWorkdayParams = ({
    pageSize,
    cursor,
    fields,
}: {
    pageSize?: number;
    cursor?: unknown;
    fields?: Record<string, any>;
}) => {
    const params: Record<string, any> = { ...(fields || {}) };

    if (pageSize && !Number.isNaN(pageSize)) {
        params.limit = pageSize;
    }

    const offset = parseWorkdayOffset(cursor);
    if (offset > 0) {
        params.offset = offset;
    }

    return params;
};

export const getWorkdayCollection = (data: any): any[] => {
    if (Array.isArray(data?.data)) {
        return data.data;
    }

    if (Array.isArray(data)) {
        return data;
    }

    return [];
};

export const getWorkdayNextCursor = (
    data: any,
    { cursor }: { pageSize?: number; cursor?: unknown },
): string | undefined => {
    const total = data?.total;
    const fetched = getWorkdayCollection(data).length;
    const offset = parseWorkdayOffset(cursor);

    if (typeof total === 'number' && fetched > 0 && offset + fetched < total) {
        return String(offset + fetched);
    }

    return undefined;
};
