// Closed action loop on the product page (/surface). HTTP / invoke only; no Playwright or CDP internals.

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { api, expectPng, importsOf, refOf, serve, type Server } from '@/test/agent';
import { AGENT_TAB_SNAPSHOT_SCHEMA, validateAgainstSchema } from './contract';
import { LOOP_BUTTON_ID, LOOP_BUTTON_NAME, LOOP_IDLE, LOOP_READY, LOOP_STATE_ID } from './surfaceLoop';

const SURFACE = `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Keyless agent surface</title></head>
<body><h1>Keyless agent surface</h1><p id="${LOOP_STATE_ID}">${LOOP_IDLE}</p>
<button id="${LOOP_BUTTON_ID}" type="button" onclick="document.getElementById('${LOOP_STATE_ID}').textContent='${LOOP_READY}'">${LOOP_BUTTON_NAME}</button>
</body></html>`;

let server: Server;

beforeAll(async () => {
    server = await serve((req, res) => {
        const isSurface = /^\/surface(\?|$)/.test(req.url ?? '/');
        res.writeHead(isSurface ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
        res.end(isSurface ? SURFACE : '');
    });
}, 30_000);

afterAll(async () => {
    await server.close();
});

afterEach(async () => {
    const listed = await api.invoke('tabs.list');
    await Promise.all(listed.body.tabs.map((tab) => api.invoke('tabs.dispose', { tabId: tab.id })));
});

describe('closed action loop on /surface', () => {
    it('this file does not import Playwright or CDP internals', () => {
        const imports = importsOf(import.meta.url);
        expect(imports).not.toMatch(/playwright/i);
        expect(imports).not.toMatch(/cdpRuntime|cdpClient|\/chrome['"]|runtime\/resolve/);
        expect(imports).not.toMatch(/agent-fixture/);
    });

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
