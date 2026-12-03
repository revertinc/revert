import { AppConfig } from '../../constants/common';

type WorkableConnection = {
    app_config?: unknown;
    tp_account_url?: string | null;
    tp_customer_id?: string | null;
    app?: {
        app_config?: unknown;
    } | null;
};

export const getWorkableAppConfig = (connection: WorkableConnection): AppConfig => {
    return ((connection.app_config || connection.app?.app_config || {}) as AppConfig) || {};
};

// Workable accounts are addressed by a subdomain: https://{subdomain}.workable.com
// The subdomain is captured at connect time (stored in the app config / account url)
// because every API call for the account is scoped to it.
export const getWorkableSubdomain = (connection: WorkableConnection): string => {
    const config = getWorkableAppConfig(connection);
    const configuredValue =
        config.subdomain || config.org_url || connection.tp_account_url || connection.tp_customer_id;

    if (!configuredValue) {
        throw new Error('Workable account subdomain is required (app_config.subdomain)');
    }

    return String(configuredValue)
        .trim()
        .replace(/^https?:\/\//, '')
        .replace(/\/.*$/, '')
        .replace(/\.workable\.com$/i, '');
};

export const getWorkableBaseUrl = (connection: WorkableConnection): string => {
    return `https://${getWorkableSubdomain(connection)}.workable.com/spi/v3`;
};

export const getWorkableHeaders = (token: string) => ({
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
});

// Workable SPI v3 lists are paginated with `limit` and a `paging.next` URL that
// carries the continuation in its `since_id`/`max_id` query params.
export const buildWorkableParams = ({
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

    if (cursor) {
        params.since_id = cursor;
    }

    return params;
};

export const getWorkableCollection = (data: any, collectionKey: string): any[] => {
    if (Array.isArray(data?.[collectionKey])) {
        return data[collectionKey];
    }

    if (Array.isArray(data?.data)) {
        return data.data;
    }

    if (Array.isArray(data)) {
        return data;
    }

    return [];
};

export const getWorkableNextCursor = (data: any): string | undefined => {
    const next = data?.paging?.next;

    if (!next) {
        return undefined;
    }

    try {
        const url = new URL(next);
        return url.searchParams.get('since_id') || url.searchParams.get('max_id') || undefined;
    } catch (_error) {
        return undefined;
    }
};
