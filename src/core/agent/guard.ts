// Agent surface: local-only guard.
//
// This surface is keyless BY DESIGN (`keyRequired: false` is part of the
// frozen contract). A surface that checks no key must therefore enforce a
// boundary instead: it is reachable only from this machine, and only by a
// caller that is not a web page. Without that boundary, "keyless" means
// "any website the user visits can drive their browser."
//
// Three layers, because none of them covers what the others do:
//
//   1. Loopback host  — a LAN peer cannot reach the surface even when Next
//      binds 0.0.0.0 (its default), which `next start -H` can always undo.
//   2. Sec-Fetch-Site / Origin — a page the user visits cannot drive it.
//      Browsers always send Sec-Fetch-Site; curl and agents never do.
//   3. JSON content-type on POST — `text/plain` is CORS-safelisted, so a
//      cross-origin POST carrying it is a *simple request*: no preflight,
//      delivered, side effects run, response merely unreadable. Requiring
//      `application/json` forces a preflight this app never answers, so the
//      drive-by is blocked before it is sent.
//
// Layer 3 is the one that matters most: it closes the blind-CSRF hole that
// would otherwise let a visited page call runtime.ensure → tabs.create →
// tab.type against a live, logged-in profile.

import type { HandlerResult } from './types';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
// `same-site` is still another origin (another local port), so only the /surface page
// itself (`same-origin`) and non-browser callers (`none`, or no header) pass.
const SAME_ORIGIN_SITES = new Set(['', 'same-origin', 'none']);

/** Strip the port from a Host value, leaving IPv6 brackets intact. */
function hostnameOf(value: string): string {
    const host = value.trim().toLowerCase();
    const end = host.startsWith('[') ? host.indexOf(']') + 1 : host.lastIndexOf(':');
    return end > 0 ? host.slice(0, end) : host;
}

const isLoopback = (host: string | null): boolean => host !== null && LOOPBACK_HOSTS.has(hostnameOf(host));

function hostOf(url: string): string | null {
    try {
        return new URL(url).host;
    } catch {
        return null;
    }
}

const denied = (status: number, error: string): HandlerResult => ({ status, body: { error, keyRequired: false } });

/** The Host header (what the transport saw), else the URL: an in-process Request has no Host. */
function requestHost(request: Request): string | null {
    const header = request.headers.get('host') ?? '';
    return header === '' ? hostOf(request.url) : header;
}

function crossOrigin(request: Request): boolean {
    if (!SAME_ORIGIN_SITES.has(request.headers.get('sec-fetch-site') ?? '')) return true;
    // Belt and braces for clients that omit Sec-Fetch-Site.
    const origin = request.headers.get('origin') ?? 'null';
    return origin !== 'null' && origin !== '' && !isLoopback(hostOf(origin));
}

/** Only POST can be smuggled as a CORS simple request; GET bodies are unreadable cross-origin and DELETE preflights. */
function postWithoutJson(request: Request): boolean {
    const type = (request.headers.get('content-type') ?? '').split(';')[0] ?? '';
    return request.method === 'POST' && !type.trim().toLowerCase().startsWith('application/json');
}

/** `null` when the request may proceed, else the result to return verbatim. Never throws. */
export function guardAgentRequest(request: Request): HandlerResult | null {
    if (!isLoopback(requestHost(request))) {
        return denied(403, 'Agent surface is local-only: reachable only over localhost');
    }
    if (crossOrigin(request)) {
        return denied(403, 'Agent surface is local-only: cross-origin browser requests are refused');
    }
    if (postWithoutJson(request)) {
        return denied(415, 'Agent surface requires content-type: application/json');
    }
    return null;
}
