import test from 'node:test';
import assert from 'node:assert/strict';

function buildWorkdayRestUrl(host, tenant, service = 'recruiting/v1') {
    const cleanHost = String(host || '')
        .trim()
        .replace(/^https?:\/\//i, '')
        .replace(/\/+$/, '');
    const cleanTenant = String(tenant || '').trim();
    if (!cleanHost || !cleanTenant) throw new Error('Workday host and tenant are required');
    return `https://${cleanHost}/ccx/api/${service}/${cleanTenant}`;
}

function buildWorkdayTokenEndpoint(host, tenant) {
    const cleanHost = String(host || '')
        .trim()
        .replace(/^https?:\/\//i, '')
        .replace(/\/+$/, '');
    const cleanTenant = String(tenant || '').trim();
    return `https://${cleanHost}/ccx/oauth2/${cleanTenant}/token`;
}

function unifyWorkdayJobRequisition(raw) {
    const statusDescriptor = String(raw.jobRequisitionStatus?.descriptor || raw.status || 'Open').toLowerCase();
    let status = 'OPEN';
    if (statusDescriptor.includes('close') || statusDescriptor.includes('fill')) {
        status = 'CLOSED';
    } else if (statusDescriptor.includes('draft') || statusDescriptor.includes('freeze')) {
        status = 'DRAFT';
    }
    return {
        id: String(raw.id || raw.jobRequisitionId || ''),
        title: String(raw.jobPostingTitle || raw.descriptor || ''),
        status,
        department: raw.supervisoryOrganization?.descriptor,
        location: raw.primaryLocation?.descriptor,
    };
}

function unifyWorkdayCandidate(raw) {
    const parts = String(raw.name?.descriptor || '')
        .trim()
        .split(/\s+/);
    return {
        id: String(raw.id),
        firstName: parts[0] || '',
        lastName: parts.slice(1).join(' '),
        email: raw.email,
        jobId: raw.jobRequisition?.id,
    };
}

function unifyWorkdaySupervisoryOrg(raw) {
    return {
        id: String(raw.id || ''),
        name: String(raw.descriptor || raw.name || ''),
        managerId: raw.manager?.id || undefined,
    };
}

test('buildWorkdayRestUrl constructs tenant-scoped Workday REST endpoint', () => {
    assert.equal(
        buildWorkdayRestUrl('wd5-services1.myworkday.com', 'acme_corp'),
        'https://wd5-services1.myworkday.com/ccx/api/recruiting/v1/acme_corp',
    );
    assert.equal(
        buildWorkdayRestUrl('https://wd5-services1.myworkday.com/', 'acme_corp'),
        'https://wd5-services1.myworkday.com/ccx/api/recruiting/v1/acme_corp',
    );
    assert.throws(() => buildWorkdayRestUrl('', 'acme'), /Workday host and tenant are required/);
    assert.throws(() => buildWorkdayRestUrl('host', ''), /Workday host and tenant are required/);
});

test('buildWorkdayTokenEndpoint constructs correct OAuth2 token URL', () => {
    assert.equal(
        buildWorkdayTokenEndpoint('wd5-services1.myworkday.com', 'acme_corp'),
        'https://wd5-services1.myworkday.com/ccx/oauth2/acme_corp/token',
    );
});

test('unifyWorkdayJobRequisition maps Workday requisition to unified ATS Job', () => {
    const job = unifyWorkdayJobRequisition({
        id: ' wd_req_42',
        jobPostingTitle: 'Staff Distributed Systems Engineer',
        jobRequisitionStatus: { descriptor: 'Open' },
        supervisoryOrganization: { descriptor: 'Core Infrastructure' },
        primaryLocation: { descriptor: 'San Francisco, CA' },
    });
    assert.equal(job.title, 'Staff Distributed Systems Engineer');
    assert.equal(job.status, 'OPEN');
    assert.equal(job.department, 'Core Infrastructure');
});

test('unifyWorkdayJobRequisition maps Closed status correctly', () => {
    const job = unifyWorkdayJobRequisition({
        id: 'wd_req_43',
        jobPostingTitle: 'Senior Engineer',
        jobRequisitionStatus: { descriptor: 'Closed' },
    });
    assert.equal(job.status, 'CLOSED');
});

test('unifyWorkdayJobRequisition maps Filled status correctly', () => {
    const job = unifyWorkdayJobRequisition({
        id: 'wd_req_44',
        jobPostingTitle: 'DevOps Engineer',
        jobRequisitionStatus: { descriptor: 'Filled' },
    });
    assert.equal(job.status, 'CLOSED');
});

test('unifyWorkdayJobRequisition maps Draft status correctly', () => {
    const job = unifyWorkdayJobRequisition({
        id: 'wd_req_45',
        jobPostingTitle: 'QA Engineer',
        jobRequisitionStatus: { descriptor: 'Draft' },
    });
    assert.equal(job.status, 'DRAFT');
});

test('unifyWorkdayCandidate parses descriptor name and requisition link', () => {
    const cand = unifyWorkdayCandidate({
        id: 'wd_cand_7',
        name: { descriptor: 'Grace Hopper' },
        email: 'grace@navy.mil',
        jobRequisition: { id: 'wd_req_42' },
    });
    assert.equal(cand.firstName, 'Grace');
    assert.equal(cand.lastName, 'Hopper');
    assert.equal(cand.jobId, 'wd_req_42');
});

test('unifyWorkdayCandidate handles single name', () => {
    const cand = unifyWorkdayCandidate({
        id: 'wd_cand_8',
        name: { descriptor: 'Cher' },
        email: 'cher@believe.com',
    });
    assert.equal(cand.firstName, 'Cher');
    assert.equal(cand.lastName, '');
});

test('unifyWorkdaySupervisoryOrg maps Workday org to unified Department', () => {
    const dept = unifyWorkdaySupervisoryOrg({
        id: 'wd_org_1',
        descriptor: 'Engineering',
        manager: { id: 'wd_mgr_5' },
    });
    assert.equal(dept.id, 'wd_org_1');
    assert.equal(dept.name, 'Engineering');
    assert.equal(dept.managerId, 'wd_mgr_5');
});
