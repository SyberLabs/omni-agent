// Test helpers: call the route handlers the way a keyless local caller would.
// No Playwright and no CDP internals, so suites that must not import them can use this.

import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { expect } from 'vitest';
import { GET as discoverGet, POST as discoverPost } from '@/app/api/agent/route';
import { GET as tabsGet, POST as tabsPost } from '@/app/api/agent/tabs/route';
import { DELETE as tabDelete, GET as tabGet } from '@/app/api/agent/tabs/[id]/route';
import { POST as tabAct } from '@/app/api/agent/tabs/[id]/act/route';
import { GET as screenshotGet } from '@/app/api/agent/tabs/[id]/screenshot/route';
import { FORBIDDEN_CALLER_KEYS } from '@/core/agent/contract';
import type { Affordance, AgentTab } from '@/core/agent/types';
import { AgentTabError, str } from '@/core/agent/util';

/** The JSON a route answered. Fields are present only on the replies that carry them. */
export type Body = {
    keyRequired: boolean;
    error: string;
    tab: AgentTab;
    tabs: AgentTab[];
    disposed: string;
    targets: Array<Record<string, string>>;
    attached: boolean;
    launched: boolean;
    tabRuntime: string;
    disposeCloses: string;
    screenshot: { url: string; contentType: string };
    affordances: Affordance[];
    contract: { version: number; snapshotRequired: string[]; tabRuntime: { discoveryOnly: boolean } };
    [key: string]: unknown;
};
export type Reply = { status: number; body: Body };
export type Shot = { status: number; contentType: string; bytes: Buffer };

export const LOCAL = 'http://localhost/api/agent';
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function reply(res: Response): Promise<Reply> {
    const body: Body = await res.json();
    return { status: res.status, body };
}

const postJson = (url: string, body: unknown): Request =>
    new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const params = (id: string): { params: Promise<{ id: string }> } => ({ params: Promise.resolve({ id }) });

export const api = {
    discover: async (): Promise<Reply> => reply(await discoverGet(new Request(LOCAL))),
    invoke: async (affordance: string, input: unknown = {}): Promise<Reply> =>
        reply(await discoverPost(postJson(LOCAL, { affordance, input }))),
    list: async (): Promise<Reply> => reply(await tabsGet(new Request(`${LOCAL}/tabs`))),
    create: async (url: string): Promise<Reply> => reply(await tabsPost(postJson(`${LOCAL}/tabs`, { url }))),
    read: async (id: string): Promise<Reply> => reply(await tabGet(new Request(`${LOCAL}/tabs/${id}`), params(id))),
    dispose: async (id: string): Promise<Reply> => reply(await tabDelete(new Request(`${LOCAL}/tabs/${id}`), params(id))),
    act: async (id: string, affordance: string, input: Record<string, string>): Promise<Reply> =>
        reply(await tabAct(postJson(`${LOCAL}/tabs/${id}/act`, { affordance, input }), params(id))),
    shot: async (id: string): Promise<Shot> => {
        const res = await screenshotGet(new Request(`${LOCAL}/tabs/${id}/screenshot`), params(id));
        const contentType = res.headers.get('content-type') ?? '';
        return { status: res.status, contentType, bytes: Buffer.from(await res.arrayBuffer()) };
    }
};

/** The ref of the action named `name`; fails the test when there is none. */
export function refOf(tab: AgentTab, name: string): string {
    const action = tab.actions.find((item) => item.name === name);
    if (!action) throw new Error(`no action named ${name}`);
    return action.ref;
}

export function expectPng(shot: Shot): void {
    expect(shot.status).toBe(200);
    expect(shot.contentType).toMatch(/image\/png/);
    expect(shot.bytes.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
    expect(shot.bytes.length).toBeGreaterThan(100);
}

function keysOf(value: unknown, into = new Set<string>()): Set<string> {
    if (Array.isArray(value)) value.forEach((item: unknown) => keysOf(item, into));
    else if (typeof value === 'object' && value !== null) {
        for (const [key, child] of Object.entries(value)) keysOf(child, into.add(key));
    }
    return into;
}

/** No CDP port, profile path or BrowserContext reaches a caller. */
export function expectNoLeak(value: unknown, allowed: string[] = []): void {
    const keys = keysOf(value);
    for (const forbidden of FORBIDDEN_CALLER_KEYS) {
        if (!allowed.includes(forbidden)) expect(keys.has(forbidden), `caller-visible leak: ${forbidden}`).toBe(false);
    }
}

/** A keyless, leak-free failure with this status (never a 500). */
export function expectClean(res: Reply, status: number, error?: RegExp): void {
    expect(res.status).toBe(status);
    expect(res.body.keyRequired).toBe(false);
    expect(typeof res.body.error).toBe('string');
    expect(res.body.error).toMatch(error ?? /./);
    expectNoLeak(res.body);
}

/** The message of the AgentTabError `promise` rejects with; fails unless the status matches. */
export async function rejection(promise: Promise<unknown>, status: number): Promise<string> {
    const error = await promise.then(
        () => null,
        (reason: unknown) => reason
    );
    expect(error).toBeInstanceOf(AgentTabError);
    expect(error instanceof AgentTabError ? error.status : 0).toBe(status);
    return error instanceof Error ? error.message : '';
}

/** The import lines of a test file, for the "does not import Playwright" checks. */
export function importsOf(fileUrl: string): string {
    const lines = fs.readFileSync(new URL(fileUrl), 'utf8').split('\n');
    return lines.filter((line) => /^\s*import\s/.test(line)).join('\n');
}

export type Server = { origin: string; close: () => Promise<void> };

export function serve(handler: http.RequestListener): Promise<Server> {
    const server = http.createServer(handler);
    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            const port = typeof address === 'object' && address !== null ? address.port : 0;
            const close = (): Promise<void> => new Promise((done) => server.close(() => done()));
            resolve({ origin: `http://127.0.0.1:${port}`, close });
        });
    });
}

const reply200 = (res: http.ServerResponse, type: string, body: string): void => {
    res.writeHead(200, { 'content-type': type });
    res.end(body);
};

/** Serves public/agent-fixture.html, or agent-fixture-b.html for URLs that name it. */
export const serveFixtures = (): Promise<Server> =>
    serve((req, res) => {
        const file = (req.url ?? '').includes('agent-fixture-b') ? 'agent-fixture-b.html' : 'agent-fixture.html';
        reply200(res, 'text/html; charset=utf-8', fs.readFileSync(path.join(process.cwd(), 'public', file), 'utf8'));
    });

/** A fake Chrome DevTools HTTP endpoint listing `pages`. */
export const mockCdp = (pages: unknown[], onVersion = (): void => undefined): Promise<Server> =>
    serve((req, res) => {
        if (req.url === '/json/version') onVersion();
        const body = req.url === '/json/list' ? pages : { webSocketDebuggerUrl: 'ws://127.0.0.1:1/devtools/browser/fake' };
        reply200(res, 'application/json', JSON.stringify(body));
    });

export const OPEN_PAGE = { id: 'PAGE-1', type: 'page', title: 'Already open', url: 'https://example.test/open' };

export async function waitFor(check: () => boolean | Promise<boolean>, ms = 8_000): Promise<boolean> {
    const deadline = Date.now() + ms;
    while (!(await check()) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
    return check();
}

export async function getJson(url: string): Promise<unknown> {
    await waitFor(() => fetch(url).then((res) => res.ok, () => false), 15_000);
    const res = await fetch(url);
    return res.json();
}

export type DevtoolsPage = { id: string; type: string; title: string; url: string };

/** The pages Chrome's /json/list reports at `httpBase`. */
export async function devtoolsPages(httpBase: string): Promise<DevtoolsPage[]> {
    const raw = await getJson(`${httpBase}/json/list`);
    const list: unknown[] = Array.isArray(raw) ? raw : [];
    return list.map((item) => ({ id: str(item, 'id'), type: str(item, 'type'), title: str(item, 'title'), url: str(item, 'url') }));
}

/** Opens `url` in the user's Chrome the way a person would, outside OmniOS; returns its target id. */
export async function openUserPage(httpBase: string, url: string): Promise<string> {
    const res = await fetch(`${httpBase}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' });
    if (!res.ok) throw new Error(`json/new failed: HTTP ${res.status}`);
    const page: unknown = await res.json();
    return str(page, 'id');
}

export type UserChrome = { proc: ChildProcess; port: number; http: string; stop: () => Promise<void> };

/** A user's own headless Chrome, with remote debugging on `port` unless it is 0. */
export async function startUserChrome(binary: string, port: number): Promise<UserChrome> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-user-chrome-'));
    const debug = port === 0 ? [] : [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1'];
    const flags = ['--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-extensions'];
    const args = [`--user-data-dir=${dir}`, ...debug, ...flags, '--disable-default-apps', '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', 'about:blank'];
    const proc = spawn(binary, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    const httpBase = `http://127.0.0.1:${port}`;
    if (port !== 0) await getJson(`${httpBase}/json/version`);
    const stop = async (): Promise<void> => {
        if (proc.exitCode === null) proc.kill('SIGTERM');
        await new Promise((resolve) => setTimeout(resolve, 400));
        if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
        fs.rmSync(dir, { recursive: true, force: true });
    };
    return { proc, port, http: httpBase, stop };
}
