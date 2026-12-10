// Live runtime.ensure: launch or reuse a real Chrome with remote debugging. Skips when this
// machine cannot start Chrome, or under OMNI_TAB_RUNTIME=playwright. Does not fake ensure
// with Playwright.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, expectClean, expectNoLeak, importsOf, serveFixtures, startUserChrome, waitFor, type Reply, type Server } from '@/test/agent';
import { __resetAgentTabs } from '../browserTabs';
import { findChrome, freePort } from './chrome';
import { hasEverydayChrome } from './chromeProcesses';
import { createCdpRuntime } from './cdpRuntime';
import { __ensuredChrome, __stopEnsuredChrome } from './ensure';
import { resetSeams, seams } from './types';

const chrome = findChrome();
const runLiveEnsure = chrome !== null && process.env.OMNI_TAB_RUNTIME !== 'playwright';

/** runtime.ensure answered 200 with `launched`, and leaked nothing. */
async function ensure(launched: boolean): Promise<Reply> {
    const ensured = await api.invoke('runtime.ensure');
    expect(ensured.status).toBe(200);
    expect(ensured.body.keyRequired).toBe(false);
    expect(ensured.body.attached).toBe(true);
    expect(ensured.body.launched).toBe(launched);
    expectNoLeak(ensured.body);
    return ensured;
}

async function expectTargetsList(): Promise<void> {
    const targets = await api.invoke('runtime.targets');
    expect(targets.status).toBe(200);
    expect(Array.isArray(targets.body.targets)).toBe(true);
    expectNoLeak(targets.body);
}

describe.skipIf(!runLiveEnsure)('runtime.ensure launches or reuses a real Chrome', () => {
    let fixtures: Server;

    beforeAll(async () => {
        process.env.OMNI_CHROME_HEADLESS = '1';
        delete process.env.OMNI_CDP_URL;
        fixtures = await serveFixtures();
    }, 30_000);

    afterAll(async () => {
        await __resetAgentTabs();
        await __stopEnsuredChrome();
        resetSeams();
        await fixtures.close();
    }, 30_000);

    beforeEach(async () => {
        await __resetAgentTabs();
        await __stopEnsuredChrome();
        delete process.env.OMNI_CDP_URL;
        seams.everydayChrome = false;
        seams.defaultUserDataDir = false;
        seams.runtime = createCdpRuntime();
    });

    it('ensure with empty input attaches, then the tab loop works without runtime.attach', async () => {
        const first = await api.invoke('runtime.ensure');
        expect(first.status).toBe(200);
        expect(first.body.keyRequired).toBe(false);
        expect(first.body.attached).toBe(true);
        expect(typeof first.body.launched).toBe('boolean');
        expect(first.body.tabRuntime).toBe('cdp');
        expect(first.body.disposeCloses).toBe('omni-target');
        expectNoLeak(first.body);
        await ensure(false);
        await expectTargetsList();

        const created = await api.create(`${fixtures.origin}/agent-fixture.html`);
        expect(created.status).toBe(201);
        expect(created.body.tab.title).toBe('Agent Fixture A');
        expectNoLeak(created.body);
        const tabId = created.body.tab.id;
        const read = await api.read(tabId);
        expect(read.status).toBe(200);
        expect(read.body.tab.id).toBe(tabId);
        expect((await api.dispose(tabId)).status).toBe(200);

        await ensure(false);
        expect((await api.discover()).body.affordances.map((a) => a.id)).toContain('runtime.ensure');
    }, 90_000);

    it('prefers an already-open debug Chrome over launching a second one', async () => {
        const user = await startUserChrome(chrome ?? '', await freePort());
        try {
            process.env.OMNI_CDP_URL = user.http;
            await ensure(false);
            expect(user.proc.exitCode).toBeNull();
        } finally {
            delete process.env.OMNI_CDP_URL;
            await user.stop();
        }
    }, 90_000);

    it('does not launch chrome-debug when everyday Chrome is already open without a debug port', async () => {
        delete seams.everydayChrome;
        const user = await startUserChrome(chrome ?? '', 0);
        try {
            await waitFor(() => hasEverydayChrome());
            expect(user.proc.exitCode).toBeNull();
            expect(hasEverydayChrome()).toBe(true);

            const blocked = await api.invoke('runtime.ensure');
            expect(blocked.status).not.toBe(500);
            expect(blocked.status).not.toBe(503);
            expectClean(blocked, 409, /already open/i);
            expect(blocked.body.error).toMatch(/not debuggable/i);
            expect(blocked.body.error).not.toMatch(/cdpUrl|9222|BrowserContext|user-data-dir|\.omni|profile/i);
            expect(blocked.body.attached).toBeUndefined();
            expect(__ensuredChrome()).toBeNull();
            expect(user.proc.exitCode).toBeNull();
        } finally {
            await user.stop();
        }
        // Another file's Chrome may still be up; launch-when-idle is then the next call.
        if (!(await waitFor(() => !hasEverydayChrome()))) return;
        await ensure(true);
    }, 90_000);

    it('launches a real Chrome on an existing default profile, not chrome-debug', async () => {
        const defaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-live-default-'));
        seams.defaultUserDataDir = defaultDir;
        try {
            const ensured = await ensure(true);
            expect(ensured.body.tabRuntime).toBe('cdp');
            expect(ensured.body.userDataDir).toBeUndefined();
            expect(__ensuredChrome()?.profile).toEqual({ dir: defaultDir, kind: 'default' });
            expect(__ensuredChrome()?.alive()).toBe(true);
            await expectTargetsList();
        } finally {
            await __stopEnsuredChrome();
            expect(fs.existsSync(defaultDir)).toBe(true);
            fs.rmSync(defaultDir, { recursive: true, force: true });
        }
    }, 90_000);
});

describe('runtime.ensure availability', () => {
    it('does not fake ensure with Playwright when the live suite is skipped', () => {
        expect(importsOf(import.meta.url)).not.toMatch(/playwright/i);
        if (process.env.OMNI_TAB_RUNTIME === 'playwright') expect(runLiveEnsure).toBe(false);
    });
});
