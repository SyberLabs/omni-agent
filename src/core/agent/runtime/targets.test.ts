// HTTP/contract: list existing Chrome pages after attach. Uses a mock CDP HTTP endpoint,
// not Playwright and not a live browser.

import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { api, expectClean, expectNoLeak, importsOf, mockCdp } from '@/test/agent';
import { __resetAgentTabs } from '../browserTabs';
import { AGENT_TARGET_SCHEMA, validateAgainstSchema } from '../contract';
import { tabDir, tabFile } from './paths';
import { createCdpRuntime } from './cdpRuntime';
import { listAttachedPages } from './targets';

afterEach(async () => {
    await __resetAgentTabs();
});

const PAGES = [
    {
        id: 'PAGE-1',
        type: 'page',
        title: 'User tab',
        url: 'https://example.test/open',
        webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/PAGE-1',
        debugPort: 9222,
        userDataDir: '/tmp/chrome-profile',
        BrowserContext: 'ctx-1'
    },
    { id: 'SW-1', type: 'service_worker', title: 'sw', url: 'https://example.test/sw.js', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/SW-1' },
    { id: 'PAGE-2', type: 'page', title: 'Other', url: 'https://example.test/two' }
];

describe('runtime.targets HTTP contract', () => {
    it('this file does not import Playwright', () => {
        expect(importsOf(import.meta.url)).not.toMatch(/playwright/i);
    });

    it('lists page targets as {id, title, url} and strips leak fields', async () => {
        const mock = await mockCdp(PAGES);
        try {
            const attached = await api.invoke('runtime.attach', { cdpUrl: mock.origin });
            expect(attached.status).toBe(200);
            expect(attached.body.attached).toBe(true);

            const listed = await api.invoke('runtime.targets');
            expect(listed.status).toBe(200);
            expect(listed.body.keyRequired).toBe(false);
            expect(listed.body.targets).toEqual([
                { id: 'PAGE-1', title: 'User tab', url: 'https://example.test/open' },
                { id: 'PAGE-2', title: 'Other', url: 'https://example.test/two' }
            ]);
            for (const target of listed.body.targets) {
                expect(validateAgainstSchema(AGENT_TARGET_SCHEMA, target)).toEqual([]);
                expect(Object.keys(target).sort()).toEqual(['id', 'title', 'url']);
            }
            expectNoLeak(listed.body);
            expect((await listAttachedPages()).map((p) => p.id)).toEqual(['PAGE-1', 'PAGE-2']);

            const missing = await api.invoke('tabs.bind', { targetId: 'no-such-page' });
            expectClean(missing, 404, /not found/i);
            expect(missing.body.tab).toBeUndefined();
        } finally {
            await mock.close();
        }
    });

    it('destroy of a bound tab does not contact Chrome to close the user page', async () => {
        let versionHits = 0;
        const probe = await mockCdp([], () => {
            versionHits += 1;
        });
        // The on-disk shape older builds wrote; it must still restore.
        const writeState = (id: string, bound: boolean): void => {
            fs.mkdirSync(tabDir(id), { recursive: true });
            const state = { kind: 'cdp', attached: true, bound, attachHttp: probe.origin, targetId: 'USER-PAGE' };
            fs.writeFileSync(tabFile(id, 'runtime.json'), JSON.stringify(state));
        };
        try {
            writeState('tab_bound_guard', true);
            await createCdpRuntime().destroy('tab_bound_guard');
            expect(versionHits).toBe(0);

            writeState('tab_created_guard', false);
            await createCdpRuntime().destroy('tab_created_guard');
            expect(versionHits).toBeGreaterThan(0);
        } finally {
            await probe.close();
        }
    });
});
