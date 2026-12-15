export interface WorkableConnectionConfig {
    subdomain: string;
    accessToken: string;
}

export function buildWorkableBaseUrl(subdomain: string): string {
    const cleanSubdomain = String(subdomain || '')
        .trim()
        .replace(/^https?:\/\//i, '')
        .replace(/\/+$/, '');
    if (!cleanSubdomain) {
        throw new Error('Workable subdomain is required');
    }
    return `https://${cleanSubdomain}.workable.com/spi/v3`;
}

export function unifyWorkableCandidate(raw: Record<string, any>) {
    return {
        id: String(raw.id || ''),
        firstName: String(raw.first_name || ''),
        lastName: String(raw.last_name || ''),
        email: String(raw.email || ''),
        phone: raw.phone || undefined,
        stage: raw.stage || undefined,
        jobId: raw.job_id || undefined,
        remoteData: raw,
    };
}

export function unifyWorkableJob(raw: Record<string, any>) {
    let status: 'OPEN' | 'CLOSED' | 'DRAFT' = 'OPEN';
    const statusValue = String(raw.state || raw.status || 'published').toLowerCase();
    if (statusValue.includes('closed') || statusValue.includes('filled') || statusValue === 'archived') {
        status = 'CLOSED';
    } else if (statusValue.includes('draft') || statusValue === 'pending') {
        status = 'DRAFT';
    }

    return {
        id: String(raw.id || raw.shortcode || ''),
        title: String(raw.title || ''),
        description: String(raw.description || ''),
        status,
        department: raw.department || undefined,
        location: raw.location?.city || raw.location?.country || undefined,
        remoteData: raw,
    };
}

export function unifyWorkableDepartment(raw: Record<string, any>) {
    return {
        id: String(raw.id || ''),
        name: String(raw.name || ''),
        parentId: raw.parent_id || undefined,
        remoteData: raw,
    };
}

export function unifyWorkableOffer(raw: Record<string, any>) {
    return {
        id: String(raw.id || ''),
        version: raw.version || 1,
        applicationId: raw.candidate_id || raw.application_id || '',
        jobId: raw.job_id || '',
        candidateId: raw.candidate_id || '',
        status: String(raw.state || 'pending'),
        remoteData: raw,
    };
}
