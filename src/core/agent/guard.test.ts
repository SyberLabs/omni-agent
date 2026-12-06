// The keyless surface must still be unreachable from a web page or a LAN peer. These lock
// the three layers of src/core/agent/guard.ts.

import { describe, expect, it } from 'vitest';
import { LOCAL } from '@/test/agent';
import { guardAgentRequest } from './guard';
import { POST as discoverPost, GET as discoverGet } from '@/app/api/agent/route';

const JSON_TYPE = { 'content-type': 'application/json' };
const get = (host: string): Request => new Request(LOCAL, { headers: { host } });
const post = (headers: Record<string, string>): Request => new Request(LOCAL, { method: 'POST', headers, body: '{}' });
const statusOf = (request: Request): number | undefined => guardAgentRequest(request)?.status;

describe('agent guard: local-only boundary', () => {
    it('allows the ordinary keyless caller (curl: no browser headers)', () => {
        expect(guardAgentRequest(new Request(LOCAL))).toBeNull();
        expect(guardAgentRequest(post(JSON_TYPE))).toBeNull();
    });

    it('allows the /surface page calling its own origin', () => {
        expect(guardAgentRequest(post({ ...JSON_TYPE, 'sec-fetch-site': 'same-origin', origin: 'http://localhost:3000' }))).toBeNull();
    });

    it('refuses a LAN peer even though Next binds 0.0.0.0', () => {
        const blocked = guardAgentRequest(get('192.168.1.44:3000'));
        expect(blocked?.status).toBe(403);
        expect(blocked?.body.keyRequired).toBe(false);
    });

    it('trusts the Host header over the URL', () => {
        // A loopback URL must not launder a non-loopback Host.
        expect(statusOf(get('evil.example.com'))).toBe(403);
    });

    it('accepts IPv6 loopback with a port', () => {
        expect(guardAgentRequest(get('[::1]:3000'))).toBeNull();
    });

    it.each([
        ['a cross-site browser request', { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example.com' }],
        ['same-site (another local port is still another app)', { 'sec-fetch-site': 'same-site' }],
        ['a foreign Origin even without Sec-Fetch-Site', { origin: 'https://evil.example.com' }]
    ])('refuses %s', (_name, headers) => {
        expect(statusOf(post({ ...JSON_TYPE, ...headers }))).toBe(403);
    });
});

describe('agent guard: the CORS simple-request hole', () => {
    // text/plain is CORS-safelisted, so this POST is a *simple request*:
    // no preflight, delivered, side effects run. Requiring JSON forces a
    // preflight this app never answers, so it is blocked before it is sent.
    it.each(['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data', ''])(
        'refuses a POST carrying safelisted content-type %j',
        (ct) => {
            expect(statusOf(post(ct === '' ? {} : { 'content-type': ct }))).toBe(415);
        }
    );

    it('accepts application/json with a charset parameter', () => {
        expect(guardAgentRequest(post({ 'content-type': 'application/json; charset=utf-8' }))).toBeNull();
    });
});

describe('agent routes enforce the guard', () => {
    it('drive-by POST to /api/agent never reaches an affordance', async () => {
        const headers = { 'content-type': 'text/plain', 'sec-fetch-site': 'cross-site' };
        const body = JSON.stringify({ affordance: 'runtime.ensure', input: {} });
        const res = await discoverPost(new Request(LOCAL, { method: 'POST', headers, body }));
        expect(res.status).toBe(403);
        const reply: { error: string } = await res.json();
        expect(reply.error).toMatch(/local-only/i);
    });

    it('discovery still answers the local caller', async () => {
        const res = await discoverGet(new Request(LOCAL));
        expect(res.status).toBe(200);
        const reply: { keyRequired: boolean } = await res.json();
        expect(reply.keyRequired).toBe(false);
    });
});
