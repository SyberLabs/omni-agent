// Live attach and bind: an already-running Chrome via --remote-debugging-port. Skips when this
// machine cannot start Chrome that way. Does not fake attach or bind with Playwright.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
    api,
    devtoolsPages,
    expectNoLeak,
    expectPng,
    getJson,
    importsOf,
    openUserPage,
    refOf,
    serveFixtures,
    startUserChrome,
    waitFor,
    type Server,
    type UserChrome
} from '@/test/agent';
import { __resetAgentTabs } from '../browserTabs';
import { AGENT_TAB_SNAPSHOT_SCHEMA, validateAgainstSchema } from '../contract';
import { findChrome, freePort, isRunning } from './chrome';
import { createCdpRuntime } from './cdpRuntime';
import { resetSeams, seams } from './types';

const chrome = findChrome();
const runLive = chrome !== null && process.env.OMNI_TAB_RUNTIME !== 'playwright';

describe.skipIf(!runLive)('runtime.attach and tabs.bind against an already-open Chrome', () => {
    let fixtures: Server;
    let user: UserChrome;
    const isOpen = async (targetId: string): Promise<boolean> =>
        (await devtoolsPages(user.http)).some((item) => item.id === targetId);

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

    it('lists two pages, binds the non-OmniOS one, acts, unbinds without destroying it', async () => {
        expect(isRunning(user.proc)).toBe(true);
        const userPage = await openUserPage(user.http, `${fixtures.origin}/agent-fixture.html`);
        expect(userPage).toBeTruthy();
        await waitFor(async () =>
            (await devtoolsPages(user.http)).some((item) => item.id === userPage && (item.title === 'Agent Fixture A' || item.url.includes('agent-fixture')))
        );

        const attached = await api.invoke('runtime.attach', { cdpUrl: user.http });
        expect(attached.status).toBe(200);
        expect(attached.body.keyRequired).toBe(false);
        expectNoLeak(attached.body);

        const listed = await api.invoke('runtime.targets');
        expect(listed.status).toBe(200);
        expect(listed.body.keyRequired).toBe(false);
        const targets = listed.body.targets;
        expect(targets.length).toBeGreaterThanOrEqual(2);
        expect(targets.map((t) => t.id)).toContain(userPage);
        for (const target of targets) expect(Object.keys(target).sort()).toEqual(['id', 'title', 'url']);
        expectNoLeak(listed.body);

        const bound = await api.invoke('tabs.bind', { targetId: userPage });
        expect(bound.status).toBe(201);
        expect(bound.body.keyRequired).toBe(false);
        expect(validateAgainstSchema(AGENT_TAB_SNAPSHOT_SCHEMA, bound.body.tab)).toEqual([]);
        expect(bound.body.tab.title).toBe('Agent Fixture A');
        expect(bound.body.tab.url).toContain('agent-fixture.html');
        expectNoLeak(bound.body);
        const tabId = bound.body.tab.id;

        const clicked = await api.act(tabId, 'tab.click', { ref: refOf(bound.body.tab, 'Persist session') });
        expect(clicked.status).toBe(200);
        expect(clicked.body.tab.text).toContain('session: alive / persisted');
        expect(validateAgainstSchema(AGENT_TAB_SNAPSHOT_SCHEMA, clicked.body.tab)).toEqual([]);
        expectNoLeak(clicked.body);
        expectPng(await api.shot(tabId));

        const created = await api.create(`${fixtures.origin}/agent-fixture-b.html`);
        expect(created.status).toBe(201);
        const createdTarget = (await devtoolsPages(user.http)).find((item) => item.type === 'page' && item.title === 'Agent Fixture B')?.id;

        const disposedBound = await api.dispose(tabId);
        expect(disposedBound.status).toBe(200);
        expect(disposedBound.body.disposed).toBe(tabId);
        expectNoLeak(disposedBound.body);
        expect((await api.read(tabId)).status).toBe(404);
        expect(await isOpen(userPage)).toBe(true);
        expect(user.proc.exitCode).toBeNull();
        expect(isRunning(user.proc)).toBe(true);

        expect((await api.dispose(created.body.tab.id)).status).toBe(200);
        if (createdTarget !== undefined) expect(await isOpen(createdTarget)).toBe(false);
        expect(await isOpen(userPage)).toBe(true);
    }, 90_000);
});

describe('runtime.attach and tabs.bind availability', () => {
    it('does not fake attach or bind with Playwright when the live suite is skipped', () => {
        expect(importsOf(import.meta.url)).not.toMatch(/playwright/i);
        if (process.env.OMNI_TAB_RUNTIME === 'playwright') expect(runLive).toBe(false);
    });
});
