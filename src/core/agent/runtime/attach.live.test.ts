// Live attach: an already-running Chrome via --remote-debugging-port. Skips when this machine
// cannot start Chrome that way. Does not fake attach with Playwright.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, expectNoLeak, expectPng, getJson, importsOf, refOf, serveFixtures, startUserChrome, type Server, type UserChrome } from '@/test/agent';
import { __resetAgentTabs } from '../browserTabs';
import { findChrome, freePort, isRunning } from './chrome';
import { createCdpRuntime } from './cdpRuntime';
import { resetSeams, seams } from './seams';

const chrome = findChrome();
const runLiveAttach = chrome !== null && process.env.OMNI_TAB_RUNTIME !== 'playwright';

describe.skipIf(!runLiveAttach)('runtime.attach to an already-open Chrome', () => {
    let fixtures: Server;
    let user: UserChrome;

    beforeAll(async () => {
        process.env.OMNI_CHROME_HEADLESS = '1';
        delete process.env.OMNI_CDP_URL;
        seams.runtime = createCdpRuntime();
        fixtures = await serveFixtures();
        user = await startUserChrome(chrome ?? '', await freePort());
    }, 30_000);

    afterAll(async () => {
        await __resetAgentTabs();
        resetSeams();
        await user.stop();
        await fixtures.close();
    }, 30_000);

    beforeEach(async () => {
        await __resetAgentTabs();
    });

    it('attaches, then create/read/act/screenshot/dispose against that Chrome without quitting it', async () => {
        expect(isRunning(user.proc)).toBe(true);

        const attached = await api.invoke('runtime.attach', { cdpUrl: user.http });
        expect(attached.status).toBe(200);
        expect(attached.body.keyRequired).toBe(false);
        expect(attached.body.attached).toBe(true);
        expect(attached.body.tabRuntime).toBe('cdp');
        expectNoLeak(attached.body);

        const created = await api.create(`${fixtures.origin}/agent-fixture.html`);
        expect(created.status).toBe(201);
        expect(created.body.tab.title).toBe('Agent Fixture A');
        expect(created.body.tab).not.toHaveProperty('tabRuntime');
        expectNoLeak(created.body);
        const tabId = created.body.tab.id;

        const clicked = await api.act(tabId, 'tab.click', { ref: refOf(created.body.tab, 'Persist session') });
        expect(clicked.status).toBe(200);
        expect(clicked.body.tab.text).toContain('session: alive / persisted');

        const read = await api.read(tabId);
        expect(read.status).toBe(200);
        expect(read.body.tab.id).toBe(tabId);
        expectPng(await api.shot(tabId));
        expect(await getJson(`${user.http}/json/version`)).toBeTruthy();

        const disposed = await api.dispose(tabId);
        expect(disposed.status).toBe(200);
        expect(disposed.body.disposed).toBe(tabId);
        expect((await api.read(tabId)).status).toBe(404);

        expect(await getJson(`${user.http}/json/version`)).toBeTruthy();
        expect(user.proc.exitCode).toBeNull();
        expect(isRunning(user.proc)).toBe(true);

        const viaPort = await api.invoke('runtime.attach', { port: user.port });
        expect(viaPort.status).toBe(200);
        expect(viaPort.body.attached).toBe(true);
        expect((await api.discover()).body.affordances.map((a) => a.id)).toContain('tabs.create');
    }, 90_000);
});

describe('runtime.attach availability', () => {
    it('does not fake attach with Playwright when the live suite is skipped', () => {
        expect(importsOf(import.meta.url)).not.toMatch(/playwright/i);
        if (process.env.OMNI_TAB_RUNTIME === 'playwright') expect(runLiveAttach).toBe(false);
    });
});
