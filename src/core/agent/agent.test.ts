// Live keyless browser tabs: discover → open a real page → read → act → persist across a
// second request → dispose. No API key.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, expectPng, refOf, serveFixtures, type Server } from '@/test/agent';
import { __dropLiveContexts, __resetAgentTabs, __staleLive } from './browserTabs';

let fixtures: Server;
const page = (name: string): string => `${fixtures.origin}/${name}`;
const A = (): string => page('agent-fixture.html');
const B = (): string => page('agent-fixture-b.html');

beforeAll(async () => {
    fixtures = await serveFixtures();
}, 30_000);

afterAll(async () => {
    await __resetAgentTabs();
    await fixtures.close();
});

beforeEach(async () => {
    await __resetAgentTabs();
});

describe('agent surface — live keyless browser tabs', () => {
    it('discovers named keyless page affordances without any API key', async () => {
        const { status, body } = await api.discover();
        expect(status).toBe(200);
        expect(body.keyRequired).toBe(false);
        expect(body.auth).toBeUndefined();
        expect(body.tabRuntime).toBe('playwright');
        const ids = body.affordances.map((a) => a.id);
        expect(ids).toEqual(expect.arrayContaining([
            'runtime.ensure', 'runtime.attach', 'runtime.targets', 'tabs.list', 'tabs.create', 'tabs.bind',
            'tabs.read', 'tabs.act', 'tabs.dispose', 'tab.navigate', 'tab.click', 'tab.type', 'tab.screenshot'
        ]));
        expect(ids).not.toContain('tab.write_note');
        expect(ids).not.toContain('tab.set_url');
        for (const affordance of body.affordances) {
            expect(affordance.keyRequired).toBe(false);
            expect(typeof affordance.description).toBe('string');
            expect(affordance.inputSchema).toBeTruthy();
            expect(Array.isArray(affordance.mutates)).toBe(true);
        }
    });

    it('opens a real page, reads it, acts, persists across a second request, then disposes', async () => {
        const created = await api.create(A());
        expect(created.status).toBe(201);
        const opened = created.body.tab;
        expect(opened.id).toMatch(/^tab_/);
        expect(opened.title).toBe('Agent Fixture A');
        expect(opened.url).toContain('/agent-fixture.html');
        expect(opened.text).toContain('Fixture Alpha');
        expect(opened.text).toContain('Visible source text for agents.');
        expect(opened.links).toEqual(expect.arrayContaining([expect.objectContaining({ text: 'Go to Bravo' })]));
        expect(opened.actions.map((a) => a.ref)).toEqual(expect.arrayContaining(['e1', 'e2', 'e3', 'e4']));
        expect(opened.actions.every((a) => /^e\d+$/.test(a.ref))).toBe(true);
        expect(opened.actions.map((a) => a.name)).not.toContain('Reveal next');
        expect(opened.actions).toEqual(expect.arrayContaining([
            expect.objectContaining({ role: 'link', name: 'Go to Bravo', actions: expect.arrayContaining(['click']) }),
            expect.objectContaining({ role: 'button', name: 'Persist session', actions: expect.arrayContaining(['click']) }),
            expect.objectContaining({ role: 'textbox', name: 'Name', actions: expect.arrayContaining(['type']) }),
            expect.objectContaining({ role: 'button', name: 'Save name', actions: expect.arrayContaining(['click']) })
        ]));
        const id = opened.id;
        const nameRef = refOf(opened, 'Name');

        const clicked = await api.act(id, 'tab.click', { ref: refOf(opened, 'Persist session') });
        expect(clicked.status).toBe(200);
        expect(clicked.body.tab.text).toContain('session: alive / persisted');
        expect(clicked.body.tab.actions).toEqual(expect.arrayContaining([
            expect.objectContaining({ name: 'Persist session', role: 'button' }),
            expect.objectContaining({ name: 'Reveal next', role: 'button' })
        ]));

        const typed = await api.act(id, 'tab.type', { ref: nameRef, text: 'Ada' });
        expect(typed.status).toBe(200);
        expect(typed.body.tab.title).toBe('Agent Fixture A');
        expect(typed.body.tab.url).toContain('/agent-fixture.html');
        expect(typed.body.tab.actions).toEqual(expect.arrayContaining([
            expect.objectContaining({ ref: nameRef, role: 'textbox', name: 'Name', value: 'Ada', actions: expect.arrayContaining(['type']) })
        ]));

        const saved = await api.act(id, 'tab.click', { ref: refOf(opened, 'Save name') });
        expect(saved.body.tab.text).toContain('name: Ada');
        expect(saved.body.tab.actions).toEqual(expect.arrayContaining([
            expect.objectContaining({ role: 'textbox', name: 'Name', value: 'Ada' })
        ]));

        // A second request must restore cookies/storage after the live page was dropped.
        await __dropLiveContexts();
        const persisted = await api.read(id);
        expect(persisted.status).toBe(200);
        expect(persisted.body.tab.title).toBe('Agent Fixture A');
        expect(persisted.body.tab.text).toContain('session: alive / persisted');
        expect(persisted.body.tab.text).toContain('name: Ada');
        expect(persisted.body.tab.actions).toEqual(expect.arrayContaining([
            expect.objectContaining({ name: 'Persist session', role: 'button' })
        ]));

        const navigated = await api.act(id, 'tab.navigate', { url: B() });
        expect(navigated.status).toBe(200);
        expect(navigated.body.tab.title).toBe('Agent Fixture B');
        expect(navigated.body.tab.text).toContain('Fixture Bravo');
        expect(navigated.body.tab.text).toContain('session: alive / persisted');
        expect(navigated.body.tab.text).toContain('name: Ada');
        expect(navigated.body.tab.actions).toEqual(expect.arrayContaining([
            expect.objectContaining({ role: 'link', name: 'Back to Alpha' })
        ]));

        const listed = await api.list();
        expect(listed.status).toBe(200);
        expect(listed.body.tabs).toHaveLength(1);
        expect(listed.body.tabs[0]?.id).toBe(id);
        expect(listed.body.tabs[0]?.title).toBe('Agent Fixture B');

        const disposed = await api.dispose(id);
        expect(disposed.status).toBe(200);
        expect(disposed.body.disposed).toBe(id);
        const gone = await api.read(id);
        expect(gone.status).toBe(404);
        expect(gone.body.keyRequired).toBe(false);
        expect((await api.act(id, 'tab.click', { selector: '#set-session' })).status).toBe(404);
        expect((await api.list()).body.tabs).toEqual([]);
    }, 60_000);

    it('invokes the same live loop through POST /api/agent with no key', async () => {
        const created = await api.invoke('tabs.create', { url: A() });
        expect(created.status).toBe(201);
        expect(created.body.tab.title).toBe('Agent Fixture A');
        const tabId = created.body.tab.id;

        const acted = await api.invoke('tab.click', { tabId, ref: refOf(created.body.tab, 'Persist session') });
        expect(acted.status).toBe(200);
        expect(acted.body.tab.text).toContain('session: alive / persisted');
        expect(acted.body.tab.actions).toEqual(expect.arrayContaining([
            expect.objectContaining({ name: 'Reveal next', role: 'button' })
        ]));

        const read = await api.invoke('tabs.read', { tabId });
        expect(read.status).toBe(200);
        expect(read.body.tab.text).toContain('session: alive / persisted');

        const disposed = await api.invoke('tabs.dispose', { tabId });
        expect(disposed.status).toBe(200);
        expect(disposed.body.disposed).toBe(tabId);
    }, 60_000);

    it('rejects unknown affordances and missing tabs without asking for a key', async () => {
        const unknown = await api.invoke('llm.chat');
        expect(unknown.status).toBe(400);
        expect(unknown.body.error).toMatch(/unknown affordance/i);
        expect(unknown.body.keyRequired).toBe(false);

        const missing = await api.read('tab_missing');
        expect(missing.status).toBe(404);
        expect(missing.body.keyRequired).toBe(false);
    });

    it('returns a full snapshot on create and click so no follow-up read is required', async () => {
        const created = await api.create(A());
        expect(created.status).toBe(201);
        const opened = created.body.tab;
        expect(opened).toEqual(expect.objectContaining({
            id: expect.stringMatching(/^tab_/),
            title: 'Agent Fixture A',
            url: expect.stringContaining('/agent-fixture.html'),
            text: expect.stringContaining('Visible source text for agents.')
        }));
        expect(opened.actions).toEqual(expect.arrayContaining([
            expect.objectContaining({ ref: 'e1', role: 'link', name: 'Go to Bravo' }),
            expect.objectContaining({ ref: 'e2', role: 'button', name: 'Persist session' }),
            expect.objectContaining({ ref: 'e3', role: 'textbox', name: 'Name' }),
            expect.objectContaining({ ref: 'e4', role: 'button', name: 'Save name' })
        ]));
        expect(opened.actions.map((a) => a.name)).not.toContain('Reveal next');

        const persistRef = refOf(opened, 'Persist session');
        const clicked = await api.act(opened.id, 'tab.click', { ref: persistRef });
        expect(clicked.status).toBe(200);
        expect(clicked.body.tab.id).toBe(opened.id);
        expect(clicked.body.tab.title).toBe('Agent Fixture A');
        expect(clicked.body.tab.url).toContain('/agent-fixture.html');
        expect(clicked.body.tab.text).toContain('session: alive / persisted');
        expect(clicked.body.tab.actions).toEqual(expect.arrayContaining([
            expect.objectContaining({ ref: persistRef, name: 'Persist session' }),
            expect.objectContaining({ name: 'Reveal next', role: 'button' })
        ]));
    }, 60_000);

    it('keeps cookies and storage isolated across two tabs on the same origin', async () => {
        const openedA = await api.create(A());
        const openedB = await api.create(A());
        expect(openedA.status).toBe(201);
        expect(openedB.status).toBe(201);
        const tabA = openedA.body.tab.id;
        const tabB = openedB.body.tab.id;
        expect(tabA).not.toBe(tabB);
        expect(openedA.body.tab.text).toContain('session: empty / empty');
        expect(openedB.body.tab.text).toContain('session: empty / empty');

        const persistedA = await api.act(tabA, 'tab.click', { ref: refOf(openedA.body.tab, 'Persist session') });
        expect(persistedA.status).toBe(200);
        expect(persistedA.body.tab.text).toContain('session: alive / persisted');
        expect(persistedA.body.tab.actions).toEqual(expect.arrayContaining([
            expect.objectContaining({ name: 'Reveal next', role: 'button' })
        ]));
        await api.act(tabA, 'tab.type', { ref: refOf(openedA.body.tab, 'Name'), text: 'Ada' });
        const savedA = await api.act(tabA, 'tab.click', { ref: refOf(openedA.body.tab, 'Save name') });
        expect(savedA.body.tab.text).toContain('name: Ada');

        // Reload B while A is still live: a navigate response cannot hide a shared-context leak.
        const navigatedB = await api.act(tabB, 'tab.navigate', { url: B() });
        expect(navigatedB.status).toBe(200);
        expect(navigatedB.body.tab.id).toBe(tabB);
        expect(navigatedB.body.tab.title).toBe('Agent Fixture B');
        expect(navigatedB.body.tab.text).toContain('session: empty / empty');
        expect(navigatedB.body.tab.text).toContain('name: none');
        expect(navigatedB.body.tab.text).not.toContain('session: alive / persisted');
        expect(navigatedB.body.tab.text).not.toContain('name: Ada');

        await __dropLiveContexts();
        const restoredA = await api.read(tabA);
        expect(restoredA.body.tab.text).toContain('session: alive / persisted');
        expect(restoredA.body.tab.text).toContain('name: Ada');
        const restoredB = await api.read(tabB);
        expect(restoredB.body.tab.text).toContain('session: empty / empty');
        expect(restoredB.body.tab.text).toContain('name: none');

        const disposedA = await api.dispose(tabA);
        expect(disposedA.status).toBe(200);
        expect(disposedA.body.disposed).toBe(tabA);
        expect((await api.read(tabA)).status).toBe(404);
        const stillB = await api.read(tabB);
        expect(stillB.status).toBe(200);
        expect(stillB.body.tab.title).toBe('Agent Fixture B');
        expect(stillB.body.tab.text).toContain('session: empty / empty');

        const backOnA = await api.act(tabB, 'tab.navigate', { url: A() });
        const mutatedB = await api.act(tabB, 'tab.click', { ref: refOf(backOnA.body.tab, 'Persist session') });
        expect(mutatedB.body.tab.text).toContain('session: alive / persisted');
        expect((await api.dispose(tabB)).status).toBe(200);
        expect((await api.read(tabA)).status).toBe(404);
        expect((await api.read(tabB)).status).toBe(404);
    }, 90_000);

    it('rehydrates the same tab id after a process restart without dispose', async () => {
        const openedA = await api.create(A());
        const openedB = await api.create(A());
        const tabA = openedA.body.tab.id;
        const tabB = openedB.body.tab.id;
        await api.act(tabA, 'tab.click', { ref: refOf(openedA.body.tab, 'Persist session') });
        await api.act(tabA, 'tab.type', { ref: refOf(openedA.body.tab, 'Name'), text: 'Ada' });
        const savedA = await api.act(tabA, 'tab.click', { ref: refOf(openedA.body.tab, 'Save name') });
        expect(savedA.body.tab.text).toContain('session: alive / persisted');
        expect(savedA.body.tab.text).toContain('name: Ada');

        await __dropLiveContexts();

        const listed = await api.list();
        expect(listed.body.tabs.map((t) => t.id)).toEqual(expect.arrayContaining([tabA, tabB]));
        const readA = await api.read(tabA);
        expect(readA.status).toBe(200);
        expect(readA.body.tab.id).toBe(tabA);
        expect(readA.body.tab.text).toContain('session: alive / persisted');
        expect(readA.body.tab.text).toContain('name: Ada');
        expectPng(await api.shot(tabA));
        const readB = await api.read(tabB);
        expect(readB.status).toBe(200);
        expect(readB.body.tab.text).toContain('session: empty / empty');
        expect(readB.body.tab.text).not.toContain('name: Ada');

        expect((await api.dispose(tabA)).status).toBe(200);
        expect((await api.read(tabA)).status).toBe(404);
        const openedC = await api.create(A());
        expect(openedC.body.tab.id).not.toBe(tabA);
        expect(openedC.body.tab.text).toContain('session: empty / empty');
        expect(openedC.body.tab.text).not.toContain('name: Ada');
        const stillB = await api.read(tabB);
        expect(stillB.status).toBe(200);
        expect(stillB.body.tab.text).toContain('session: empty / empty');
        await api.dispose(tabB);
        await api.dispose(openedC.body.tab.id);
    }, 90_000);

    it('returns a real PNG of the live tab and a new shot after act', async () => {
        const opened = await api.create(A());
        expect(opened.status).toBe(201);
        const tabId = opened.body.tab.id;
        const shotUrl = new RegExp(`^/api/agent/tabs/${tabId}/screenshot`);
        expect(opened.body.tab.screenshot).toMatch(shotUrl);
        const first = await api.shot(tabId);
        expectPng(first);

        const viaAffordance = await api.invoke('tab.screenshot', { tabId });
        expect(viaAffordance.status).toBe(200);
        expect(viaAffordance.body.keyRequired).toBe(false);
        expect(viaAffordance.body.screenshot.url).toMatch(shotUrl);
        expect(viaAffordance.body.screenshot.contentType).toBe('image/png');
        expect(viaAffordance.body.tab.screenshot).toBe(viaAffordance.body.screenshot.url);

        const clicked = await api.act(tabId, 'tab.click', { ref: refOf(opened.body.tab, 'Persist session') });
        expect(clicked.body.tab.text).toContain('session: alive / persisted');
        expect(clicked.body.tab.screenshot).toMatch(shotUrl);
        const second = await api.shot(tabId);
        expectPng(second);
        expect(second.bytes.equals(first.bytes)).toBe(false);

        // Another Next worker holding a stale live page.
        __staleLive(tabId);
        const restored = await api.read(tabId);
        expect(restored.body.tab.text).toContain('session: alive / persisted');
        const third = await api.shot(tabId);
        expectPng(third);
        expect(third.bytes.equals(first.bytes)).toBe(false);

        expect((await api.shot('tab_missing')).status).toBe(404);
        await api.dispose(tabId);
        expect((await api.shot(tabId)).status).toBe(404);
    }, 60_000);

    it('still accepts a CSS selector as a fallback', async () => {
        const created = await api.create(A());
        const clicked = await api.act(created.body.tab.id, 'tab.click', { selector: '#set-session' });
        expect(clicked.status).toBe(200);
        expect(clicked.body.tab.text).toContain('session: alive / persisted');
    }, 60_000);
});
