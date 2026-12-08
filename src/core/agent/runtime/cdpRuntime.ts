// Product runtime: local Chrome over CDP. A tab is a page in a disposable Chrome profile
// it launched, a new page in an attached Chrome (runtime.ensure / runtime.attach /
// OMNI_CDP_URL), or a user page it was bound to (tabs.bind).

import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { AgentTabError, prop, removeDir, sleep, str } from '../util';
import { attachedHttp, findAttachedPage } from './attach';
import { CdpClient } from './cdpClient';
import { browserSocket, chromeArgs, clearLocks, exited, freePort, launchChrome, listPages, requireChrome, stopChrome } from './chrome';
import { profileDir, readMode, writeMode, type Mode } from './state';
import type { LiveSession, TabRuntime } from './types';

const CLICK = (selector: string): string =>
    `(() => { const el = document.querySelector(${JSON.stringify(selector)});` +
    ` if (!el) return 'missing';` +
    ` const goes = el.tagName === 'A' || (el.tagName === 'BUTTON' && (el.getAttribute('type') || 'submit') === 'submit');` +
    ` el.click(); return goes ? 'nav' : 'stay'; })()`;

const FILL = (selector: string, text: string): string =>
    `(() => { const el = document.querySelector(${JSON.stringify(selector)});` +
    ` if (!el) return false; el.focus();` +
    ` if ('value' in el) el.value = ${JSON.stringify(text)};` +
    ` el.dispatchEvent(new Event('input', { bubbles: true }));` +
    ` el.dispatchEvent(new Event('change', { bubbles: true }));` +
    ` return true; })()`;

/** Chrome processes this runtime launched, one disposable profile per tab. */
const procs = new Map<string, ChildProcess>();

async function evaluate(cdp: CdpClient, expression: string): Promise<unknown> {
    const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    const failure = prop(result, 'exceptionDetails');
    if (failure !== undefined) {
        const description = str(prop(failure, 'exception'), 'description');
        throw new AgentTabError(400, description || str(failure, 'text') || 'Page evaluation failed');
    }
    return prop(prop(result, 'result'), 'value');
}

function cdpSession(cdp: CdpClient): LiveSession {
    return {
        evaluate: (expression) => evaluate(cdp, expression),
        async clickSelector(selector) {
            const loaded = cdp.once('Page.loadEventFired', 8_000).catch(() => undefined);
            const result = await evaluate(cdp, CLICK(selector));
            if (result === 'missing') throw new AgentTabError(400, `No element for selector: ${selector}`);
            if (result === 'nav') await loaded;
            await sleep(result === 'nav' ? 250 : 80);
        },
        async fillSelector(selector, text) {
            const found = await evaluate(cdp, FILL(selector, text));
            if (found !== true) throw new AgentTabError(400, `No element for selector: ${selector}`);
        },
        async goto(url) {
            const loaded = cdp.once('Page.loadEventFired', 20_000).catch(() => undefined);
            await cdp.send('Page.navigate', { url });
            await loaded;
            await sleep(50);
        },
        async screenshotPng() {
            const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
            return Buffer.from(str(shot, 'data'), 'base64');
        },
        // Chrome keeps cookies in the tab's profile itself.
        persist: () => Promise.resolve(),
        close() {
            cdp.close();
            return Promise.resolve();
        }
    };
}

/** Run `work` on a browser-level CDP connection to `httpBase`, then close it. */
async function withBrowser<T>(httpBase: string, timeoutMs: number, work: (browser: CdpClient) => Promise<T>): Promise<T> {
    const browser = await CdpClient.connect(await browserSocket(httpBase, timeoutMs));
    try {
        return await work(browser);
    } finally {
        browser.close();
    }
}

async function connect(ws: string): Promise<CdpClient> {
    const cdp = await CdpClient.connect(ws);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    return cdp;
}

async function connectPort(port: number): Promise<CdpClient> {
    const page = (await listPages(`http://127.0.0.1:${port}`, 15_000)).find((item) => item.ws !== '');
    if (!page) throw new AgentTabError(502, 'Chrome CDP has no page target');
    return connect(page.ws);
}

async function answers(port: number): Promise<boolean> {
    return browserSocket(`http://127.0.0.1:${port}`, 800).then(
        () => true,
        () => false
    );
}

async function launch(id: string): Promise<CdpClient> {
    const chrome = requireChrome();
    const profile = profileDir(id);
    fs.mkdirSync(profile, { recursive: true });
    clearLocks(profile);
    const port = await freePort();
    const args = chromeArgs({ profile, port, disposable: true });
    procs.set(id, await launchChrome(chrome, args, `http://127.0.0.1:${port}`));
    writeMode(id, { kind: 'launched', debugPort: port });
    return connectPort(port);
}

/** A new page in its own BrowserContext inside the attached Chrome. */
async function newTarget(id: string, attachHttp: string): Promise<CdpClient> {
    const { targetId, browserContextId } = await withBrowser(attachHttp, 15_000, async (browser) => {
        const contextId = str(await browser.send('Target.createBrowserContext'), 'browserContextId');
        const target = str(await browser.send('Target.createTarget', { url: 'about:blank', browserContextId: contextId }), 'targetId');
        await browser.send('Target.attachToTarget', { targetId: target, flatten: true });
        return { targetId: target, browserContextId: contextId };
    });
    const page = (await listPages(attachHttp, 15_000)).find((item) => item.id === targetId && item.ws !== '');
    if (!page) throw new AgentTabError(502, 'Attached Chrome has no page websocket');
    writeMode(id, { kind: 'attached', attachHttp, targetId, browserContextId });
    return connect(page.ws);
}

/** Reconnect an attached or bound tab to its page; an attached page that is gone is recreated. */
async function reattach(id: string, mode: Exclude<Mode, { kind: 'launched' }>): Promise<CdpClient> {
    const pages = await listPages(mode.attachHttp, 15_000);
    const page = pages.find((item) => item.id === mode.targetId && item.ws !== '');
    if (page) return connect(page.ws);
    if (mode.kind === 'bound') throw new AgentTabError(404, `Bound page is gone: ${mode.targetId}`);
    return newTarget(id, mode.attachHttp);
}

async function connectTab(id: string, mode: Mode | null): Promise<CdpClient> {
    if (mode !== null && mode.kind !== 'launched') return reattach(id, mode);
    if (mode !== null && (await answers(mode.debugPort))) return connectPort(mode.debugPort);
    const attachHttp = attachedHttp();
    return attachHttp === '' ? launch(id) : newTarget(id, attachHttp);
}

async function closeTarget(mode: Extract<Mode, { kind: 'attached' }>): Promise<void> {
    await withBrowser(mode.attachHttp, 800, async (browser) => {
        await browser.send('Target.closeTarget', { targetId: mode.targetId }).catch(() => undefined);
        await browser.send('Target.disposeBrowserContext', { browserContextId: mode.browserContextId }).catch(() => undefined);
    }).catch(() => undefined); // the user's Chrome is already gone
}

/** Close a disposable Chrome we launched, letting it flush cookies to its profile first. */
async function closeLaunched(port: number, proc: ChildProcess | undefined): Promise<void> {
    await withBrowser(`http://127.0.0.1:${port}`, 800, (browser) => browser.send('Browser.close')).catch(() => undefined);
    if (!proc) return sleep(600);
    await exited(proc, 2500);
    await stopChrome(proc, 800);
}

/** Bound: unbind only. Attached: close our page and context. Launched: close our Chrome. */
async function release(id: string): Promise<void> {
    const mode = readMode(id);
    const proc = procs.get(id);
    procs.delete(id);
    switch (mode?.kind) {
        case 'bound':
            return;
        case 'attached':
            return closeTarget(mode);
        case 'launched':
            return closeLaunched(mode.debugPort, proc);
        case undefined:
            if (proc) await stopChrome(proc, 800);
    }
}

export function createCdpRuntime(): TabRuntime {
    return {
        kind: 'cdp',
        async open(id, url) {
            const mode = readMode(id);
            const session = cdpSession(await connectTab(id, mode));
            // A bound page stays where the user left it.
            if (url !== '' && mode?.kind !== 'bound') await session.goto(url);
            return session;
        },
        async bind(id, targetId) {
            const page = await findAttachedPage(targetId);
            if (page.ws === '') throw new AgentTabError(502, 'Attached page has no DevTools websocket');
            const session = cdpSession(await connect(page.ws));
            writeMode(id, { kind: 'bound', attachHttp: attachedHttp(), targetId: page.id });
            return session;
        },
        async dropLive(id) {
            if (procs.has(id)) await release(id);
        },
        async destroy(id) {
            await release(id);
            await removeDir(profileDir(id));
        }
    };
}
