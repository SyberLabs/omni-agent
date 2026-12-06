// Product path: real local Chrome via CDP. Skips when this machine has no Chrome/Edge; does
// not fall back to Playwright and call that "local".

import fs from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, expectPng, refOf, serveFixtures, type Server } from '@/test/agent';
import { __dropLiveContexts, __resetAgentTabs } from '../browserTabs';
import { findChrome } from './chrome';
import { createCdpRuntime } from './cdpRuntime';
import { resetSeams, seams } from './seams';

const chrome = findChrome();
// CI sets OMNI_TAB_RUNTIME=playwright. A runner may still have a Chrome
// binary that cannot launch; do not fail the adapter job by probing it.
const runLiveCdp = chrome !== null && process.env.OMNI_TAB_RUNTIME !== 'playwright';

describe.skipIf(!runLiveCdp)('local Chrome/CDP product runtime', () => {
    let fixtures: Server;
    const pageA = (): string => `${fixtures.origin}/agent-fixture.html`;

    beforeAll(async () => {
        process.env.OMNI_CHROME_HEADLESS = '1';
        seams.runtime = createCdpRuntime();
        fixtures = await serveFixtures();
    }, 30_000);

    afterAll(async () => {
        await __resetAgentTabs();
        resetSeams();
        await fixtures.close();
    }, 30_000);

    beforeEach(async () => {
        await __resetAgentTabs();
    });

    it('isolates two Chrome profiles, returns refs and a real PNG, then 404s on dispose', async () => {
        const openedA = await api.create(pageA());
        const openedB = await api.create(pageA());
        expect(openedA.status).toBe(201);
        expect(openedB.status).toBe(201);
        const tabA = openedA.body.tab.id;
        const tabB = openedB.body.tab.id;
        expect(tabA).not.toBe(tabB);
        expect(openedA.body.tab.actions.map((a) => a.ref)).toEqual(expect.arrayContaining(['e1', 'e2', 'e3', 'e4']));

        const shot1 = await api.shot(tabA);
        expectPng(shot1);
        const clicked = await api.act(tabA, 'tab.click', { ref: refOf(openedA.body.tab, 'Persist session') });
        expect(clicked.body.tab.text).toContain('session: alive / persisted');
        const shot2 = await api.shot(tabA);
        expectPng(shot2);
        expect(shot2.bytes.equals(shot1.bytes)).toBe(false);

        const navigatedB = await api.act(tabB, 'tab.navigate', { url: `${fixtures.origin}/agent-fixture-b.html` });
        expect(navigatedB.body.tab.text).toContain('session: empty / empty');
        expect(navigatedB.body.tab.text).not.toContain('session: alive / persisted');

        await api.dispose(tabA);
        expect((await api.read(tabA)).status).toBe(404);
        const stillB = await api.read(tabB);
        expect(stillB.status).toBe(200);
        expect(stillB.body.tab.text).toContain('session: empty / empty');
        await api.dispose(tabB);
        expect((await api.shot(tabB)).status).toBe(404);
    }, 90_000);

    it('rehydrates cookies from the local Chrome profile after process restart', async () => {
        const openedA = await api.create(pageA());
        const openedB = await api.create(pageA());
        const tabA = openedA.body.tab.id;
        const tabB = openedB.body.tab.id;
        await api.act(tabA, 'tab.click', { ref: refOf(openedA.body.tab, 'Persist session') });

        await __dropLiveContexts();

        const readA = await api.read(tabA);
        expect(readA.status).toBe(200);
        expect(readA.body.tab.text).toContain('session: alive / persisted');
        expect((await api.read(tabB)).body.tab.text).toContain('session: empty / empty');

        await api.dispose(tabA);
        expect((await api.read(tabA)).status).toBe(404);
        const openedC = await api.create(pageA());
        expect(openedC.body.tab.text).toContain('session: empty / empty');
        await api.dispose(tabB);
        await api.dispose(openedC.body.tab.id);
    }, 90_000);
});

describe('local Chrome/CDP availability', () => {
    it('records whether this machine has a real Chrome (not Playwright Chromium)', () => {
        if (chrome === null) return;
        expect(chrome).not.toMatch(/ms-playwright/);
        expect(fs.existsSync(chrome)).toBe(true);
    });

    it('does not run the live CDP suite under the Playwright adapter', () => {
        if (process.env.OMNI_TAB_RUNTIME === 'playwright') expect(runLiveCdp).toBe(false);
    });
});
