// Frozen /api/agent contract and the closed action loop on the product page (/surface).
// Runtime-agnostic: hits HTTP / invoke only and does not import Playwright or CDP internals.

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { api, expectClean, expectNoLeak, expectPng, importsOf, refOf, serve, serveFixtures, type Body, type Server } from '@/test/agent';
import { __stopEnsuredChrome } from './runtime/ensure';
import { resetSeams, seams } from './runtime/types';
import {
    AGENT_CONTRACT_VERSION,
    AGENT_DISCOVERY_SCHEMA,
    AGENT_TAB_SNAPSHOT_SCHEMA,
    AGENT_TARGET_SCHEMA,
    FROZEN_AFFORDANCE_IDS,
    SNAPSHOT_REQUIRED_FIELDS,
    TAB_RUNTIME_KINDS,
    validateAgainstSchema
} from './contract';
import { LOOP_BUTTON_ID, LOOP_BUTTON_NAME, LOOP_IDLE, LOOP_READY, LOOP_STATE_ID } from './surfaceLoop';
import type { Affordance } from './types';

const SURFACE = `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Keyless agent surface</title></head>
<body><h1>Keyless agent surface</h1><p id="${LOOP_STATE_ID}">${LOOP_IDLE}</p>
<button id="${LOOP_BUTTON_ID}" type="button" onclick="document.getElementById('${LOOP_STATE_ID}').textContent='${LOOP_READY}'">${LOOP_BUTTON_NAME}</button>
</body></html>`;

let fixtures: Server;
let server: Server;

beforeAll(async () => {
    fixtures = await serveFixtures();
    server = await serve((req, res) => {
        const isSurface = /^\/surface(\?|$)/.test(req.url ?? '/');
        res.writeHead(isSurface ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
        res.end(isSurface ? SURFACE : '');
    });
}, 30_000);

afterAll(async () => {
    await fixtures.close();
    await server.close();
});

afterEach(async () => {
    const listed = await api.invoke('tabs.list');
    await Promise.all(listed.body.tabs.map((tab) => api.invoke('tabs.dispose', { tabId: tab.id })));
});

function affordance(body: Body, id: string): Affordance {
    const found = body.affordances.find((a) => a.id === id);
    if (!found) throw new Error(`missing affordance ${id}`);
    expect(found.keyRequired).toBe(false);
    expect(found.path).toBe('/api/agent');
    return found;
}

const validSnapshot = (tab: unknown): string[] => validateAgainstSchema(AGENT_TAB_SNAPSHOT_SCHEMA, tab);

describe('frozen agent contract (runtime-agnostic)', () => {
    it('this file does not import Playwright or CDP internals', () => {
        const imports = importsOf(import.meta.url);
        expect(imports).not.toMatch(/playwright/i);
        expect(imports).not.toMatch(/cdpRuntime|cdpClient|\/chrome['"]|runtime\/resolve/);
        expect(imports).not.toMatch(/browserTabs|agent-fixture/);
    });

    it('GET /api/agent is the frozen discover contract', async () => {
        const { status, body } = await api.discover();
        expect(status).toBe(200);
        expect(validateAgainstSchema(AGENT_DISCOVERY_SCHEMA, body)).toEqual([]);
        expect(body.keyRequired).toBe(false);
        expect(body.auth).toBeUndefined();
        expect(TAB_RUNTIME_KINDS).toContain(body.tabRuntime);
        expect(body.contract.version).toBe(AGENT_CONTRACT_VERSION);
        expect(body.contract.snapshotRequired).toEqual([...SNAPSHOT_REQUIRED_FIELDS]);
        expect(body.contract.tabRuntime.discoveryOnly).toBe(true);

        const ids = body.affordances.map((a) => a.id);
        expect(ids).toEqual([...FROZEN_AFFORDANCE_IDS]);
        expect(ids).toEqual(expect.arrayContaining(['runtime.ensure', 'runtime.attach', 'runtime.targets', 'tabs.bind']));
        for (const item of body.affordances) expect(item.keyRequired).toBe(false);
        // cdpUrl is the advertised attach input, not a snapshot leak.
        expect(body.cdpUrl).toBeUndefined();
        expect(body.debugPort).toBeUndefined();
        expectNoLeak(body, ['cdpUrl']);

        const ensure = affordance(body, 'runtime.ensure');
        expect(ensure.method).toBe('POST');
        expect(ensure.inputSchema.required ?? []).toEqual([]);

        const attach = affordance(body, 'runtime.attach');
        expect(attach.method).toBe('POST');
        expect(attach.inputSchema.properties?.cdpUrl?.type).toBe('string');
        expect(attach.inputSchema.properties?.port).toBeTruthy();

        const targets = affordance(body, 'runtime.targets');
        expect(targets.method).toBe('POST');
        expect(targets.mutates).toEqual([]);

        const bind = affordance(body, 'tabs.bind');
        expect(bind.inputSchema.required).toEqual(['targetId']);
        expect(bind.inputSchema.properties?.targetId?.type).toBe('string');
    });

    it('runtime.targets and tabs.bind without attach fail cleanly, not 500', async () => {
        expectClean(await api.invoke('runtime.targets'), 400, /runtime\.attach/i);
        expectClean(await api.invoke('tabs.bind'), 400, /targetId/i);
        const unbound = await api.invoke('tabs.bind', { targetId: 'missing-target' });
        expectClean(unbound, 400, /runtime\.attach/i);
        expect(unbound.body.tab).toBeUndefined();
        expect(AGENT_TARGET_SCHEMA.required).toEqual(['id', 'title', 'url']);
    });

    it('runtime.ensure succeeds or fails clean, not 500, and never leaks debug fields', async () => {
        process.env.OMNI_CHROME_HEADLESS = '1';
        delete process.env.OMNI_CDP_URL;
        // Force the no-binary path here so this file cannot launch a real
        // Chrome into the Playwright adapter suite. Success is the live test.
        seams.findChrome = () => null;
        seams.everydayChrome = false;
        try {
            const ensured = await api.invoke('runtime.ensure');
            expect(ensured.status).not.toBe(500);
            expect(ensured.status).toBeGreaterThanOrEqual(400);
            expectClean(ensured, ensured.status);
            expect(ensured.body.attached).toBeUndefined();
            for (const key of ['debugPort', 'profileDir', 'userDataDir', 'BrowserContext']) {
                expect(ensured.body[key]).toBeUndefined();
            }
        } finally {
            resetSeams();
            await __stopEnsuredChrome();
        }
    });

    it('runtime.attach rejects invalid CDP with a clean error, not 500', async () => {
        expectClean(await api.invoke('runtime.attach'), 400, /cdpUrl|port/i);
        expectClean(await api.invoke('runtime.attach', { cdpUrl: 'not-a-url' }), 400, /cdpUrl|invalid/i);
        const unreachable = await api.invoke('runtime.attach', { cdpUrl: 'http://127.0.0.1:1' });
        expect(unreachable.status).toBeGreaterThanOrEqual(400);
        expect(unreachable.status).not.toBe(500);
        expectClean(unreachable, unreachable.status);
        expect(unreachable.body.tab).toBeUndefined();
    });

    it('create/read/list/act/screenshot/dispose stay on the snapshot shape', async () => {
        const created = await api.create(`${fixtures.origin}/agent-fixture.html`);
        expect(created.status).toBe(201);
        expect(created.body.keyRequired).toBe(false);
        expect(validSnapshot(created.body.tab)).toEqual([]);
        expectNoLeak(created.body);
        expect(created.body.tab).not.toHaveProperty('tabRuntime');
        const tabId = created.body.tab.id;

        const listed = await api.list();
        expect(listed.status).toBe(200);
        expect(listed.body.tabs.map((t) => t.id)).toContain(tabId);

        const clicked = await api.act(tabId, 'tab.click', { ref: refOf(created.body.tab, 'Persist session') });
        expect(clicked.status).toBe(200);
        expect(clicked.body.tab.text).toContain('session: alive / persisted');
        expect(validSnapshot(clicked.body.tab)).toEqual([]);
        expectNoLeak(clicked.body);

        const typed = await api.invoke('tab.type', { tabId, ref: 'e3', text: 'Ada' });
        expect(typed.status).toBe(200);
        expect(validSnapshot(typed.body.tab)).toEqual([]);

        const navigated = await api.invoke('tab.navigate', { tabId, url: `${fixtures.origin}/agent-fixture-b.html` });
        expect(navigated.status).toBe(200);
        expect(navigated.body.tab.title).toBe('Agent Fixture B');
        expect(validSnapshot(navigated.body.tab)).toEqual([]);

        const read = await api.read(tabId);
        expect(read.status).toBe(200);
        expect(read.body.tab.id).toBe(tabId);
        expect(validSnapshot(read.body.tab)).toEqual([]);
        expect(read.body.tab).not.toHaveProperty('tabRuntime');

        expectPng(await api.shot(tabId));

        const viaInvoke = await api.invoke('tab.screenshot', { tabId });
        expect(viaInvoke.status).toBe(200);
        expect(viaInvoke.body.screenshot.contentType).toBe('image/png');
        expect(viaInvoke.body.screenshot.url).toMatch(new RegExp(`^/api/agent/tabs/${tabId}/screenshot`));
        expectNoLeak(viaInvoke.body);

        const disposed = await api.dispose(tabId);
        expect(disposed.status).toBe(200);
        expect(disposed.body.disposed).toBe(tabId);
        expectNoLeak(disposed.body);

        const gone = await api.read(tabId);
        expect(gone.status).toBe(404);
        expect(gone.body.keyRequired).toBe(false);
    }, 90_000);
});

describe('closed action loop on /surface', () => {
    it('discover → create /surface → act-by-ref → snapshot on the same response → dispose', async () => {
        const discovered = await api.discover();
        expect(discovered.status).toBe(200);
        expect(discovered.body.keyRequired).toBe(false);
        expect(discovered.body.auth).toBeUndefined();

        const created = await api.create(`${server.origin}/surface`);
        expect(created.status).toBe(201);
        expect(created.body.keyRequired).toBe(false);
        const tab = created.body.tab;
        expect(tab.url).toContain('/surface');
        expect(tab.url).not.toContain('agent-fixture');
        expect(tab.text).toContain(LOOP_IDLE);
        expect(tab.text).not.toContain(LOOP_READY);
        expect(tab.screenshot).toMatch(/\/api\/agent\/tabs\/.+\/screenshot/);
        expect(validateAgainstSchema(AGENT_TAB_SNAPSHOT_SCHEMA, tab)).toEqual([]);

        const mark = tab.actions.find((action) => action.name === LOOP_BUTTON_NAME);
        expect(mark?.ref).toMatch(/^e\d+$/);
        expect(mark?.actions).toContain('click');

        const acted = await api.act(tab.id, 'tab.click', { ref: refOf(tab, LOOP_BUTTON_NAME) });
        expect(acted.status).toBe(200);
        expect(acted.body.keyRequired).toBe(false);
        expect(acted.body.tab.id).toBe(tab.id);
        expect(acted.body.tab.text).toContain(LOOP_READY);
        expect(acted.body.tab.text).not.toContain(LOOP_IDLE);
        expect(validateAgainstSchema(AGENT_TAB_SNAPSHOT_SCHEMA, acted.body.tab)).toEqual([]);

        expectPng(await api.shot(tab.id));
        expect((await api.read(tab.id)).body.tab.text).toContain(LOOP_READY);

        const disposed = await api.dispose(tab.id);
        expect(disposed.status).toBe(200);
        expect(disposed.body.disposed).toBe(tab.id);

        const gone = await api.read(tab.id);
        expect(gone.status).toBe(404);
        expect(gone.body.keyRequired).toBe(false);
    }, 90_000);
});
