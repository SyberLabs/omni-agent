// TEST / CI ADAPTER ONLY (OMNI_TAB_RUNTIME=playwright). Not the product path.

import fs from 'node:fs';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { AgentTabError, sleep } from '../util';
import { tabDir, tabFile } from './state';
import type { LiveSession, TabRuntime } from './types';

let browser: Promise<Browser> | null = null;

function playwrightSession(id: string, context: BrowserContext, page: Page): LiveSession {
    return {
        evaluate: (expression) => page.evaluate(expression),
        async clickSelector(selector) {
            await page.locator(selector).click({ timeout: 10_000 });
            await sleep(50);
        },
        async fillSelector(selector, text) {
            await page.locator(selector).fill(text, { timeout: 10_000 });
        },
        async goto(url) {
            await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20_000 });
        },
        screenshotPng: () => page.screenshot({ type: 'png' }),
        async persist() {
            fs.mkdirSync(tabDir(id), { recursive: true });
            await context.storageState({ path: tabFile(id, 'storage.json') });
        },
        async close() {
            await context.close().catch(() => undefined);
        }
    };
}

async function open(id: string, url: string): Promise<LiveSession> {
    browser ??= chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const stored = tabFile(id, 'storage.json');
    const context = await (await browser).newContext(fs.existsSync(stored) ? { storageState: stored } : {});
    try {
        const session = playwrightSession(id, context, await context.newPage());
        if (url !== '') await session.goto(url);
        return session;
    } catch (error) {
        // The caller never sees this session, so close its context here.
        await context.close().catch(() => undefined);
        throw error;
    }
}

export function createPlaywrightRuntime(): TabRuntime {
    return {
        kind: 'playwright',
        open,
        bind: () => Promise.reject(new AgentTabError(400, 'tabs.bind requires runtime.ensure or runtime.attach first')),
        dropLive: () => Promise.resolve(),
        destroy: () => Promise.resolve()
    };
}
