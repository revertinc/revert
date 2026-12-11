import { NotFoundError } from '../../generated/typescript/api/resources/common';
import { AppConfig } from '../../constants/common';

/**
 * Workday REST tenant context derived from the app's org_url.
 * org_url example: https://acme.wd5.myworkday.com
 * tenant alias = first hostname label (acme)
 * api base = the org url itself
 */
export const getWorkdayTenant = (appConfig: AppConfig | null | undefined): { apiBase: string; tenantAlias: string } => {
    const orgUrl = (appConfig?.org_url || '').trim();

    if (!orgUrl) {
        throw new NotFoundError({ error: 'Workday org_url is not configured for this app' });
    }

    let host: string;
    try {
        const u = new URL(orgUrl.startsWith('http') ? orgUrl : 'https://' + orgUrl);
        host = u.hostname;
    } catch {
        host = orgUrl.replace(/^https?:\/\//, '').split('/')[0];
    }

    const tenantAlias = host.split('.')[0];
    const apiBase = orgUrl.replace(/\/+$/, '');

    return { apiBase, tenantAlias };
};

/**
 * Build a Workday REST resource url: {apiBase}/api/v1/{tenantAlias}/{path}?params
 */
export const workdayResourceUrl = (apiBase: string, tenantAlias: string, path: string, params: Record<string, any> = {}): string => {
    const url = new URL(apiBase + '/api/v1/' + tenantAlias + '/' + path.replace(/^\//, ''));
    Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    });
    return url.toString();
};

/**
 * Workday list responses: { data: [...], total, offset, limit }
 * Returns the next offset cursor or undefined when exhausted.
 */
export const workdayNextOffset = (data: any, offset: number): string | undefined => {
    const total = typeof data?.total === 'number' ? data.total : 0;
    const len = typeof data?.limit === 'number' ? data.limit : Array.isArray(data?.data) ? data.data.length : 0;
    return offset + len < total ? String(offset + len) : undefined;
};
