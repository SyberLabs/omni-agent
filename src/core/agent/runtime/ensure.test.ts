// runtime.ensure: reuse an already-debuggable Chrome or fail clean. Mock CDP HTTP only;
// does not fake with Playwright.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { api, expectClean, expectNoLeak, importsOf, mockCdp, OPEN_PAGE, rejection, type Server } from '@/test/agent';
import { __resetAgentTabs } from '../browserTabs';
import { clearProcessAttachHttp } from './attach';
import { __ensuredChrome, __stopEnsuredChrome, debugChromeProfile, ensureRuntime } from './ensure';
import { resetSeams, seams } from './seams';

const LEAKY = /cdpUrl|9222|BrowserContext|user-data-dir|\.omni|profile/i;
const EXPECTED_TARGETS = [{ id: OPEN_PAGE.id, title: OPEN_PAGE.title, url: OPEN_PAGE.url }];

afterEach(async () => {
    delete process.env.OMNI_CDP_URL;
    resetSeams();
    await __stopEnsuredChrome();
    await __resetAgentTabs();
});

/** Nothing attached, no OMNI_CDP_URL, and this Chrome binary (or none). */
function fresh(chrome: string | null, everydayChrome: boolean): void {
    clearProcessAttachHttp();
    delete process.env.OMNI_CDP_URL;
    seams.everydayChrome = everydayChrome;
    seams.findChrome = () => chrome;
}

/** A fake launch that records Chrome's args and answers on `mock`. */
function fakeLaunch(mock: Server): () => string[] {
    let captured: string[] = [];
    seams.launch = (args, profile) => {
        captured = args;
        return Promise.resolve({ httpBase: mock.origin, profile, pid: 4242, alive: () => true, stop: () => Promise.resolve() });
    };
    return () => captured;
}

const userDataDirOf = (args: string[]): string | undefined =>
    args.find((arg) => arg.startsWith('--user-data-dir='))?.slice('--user-data-dir='.length);

async function expectTargets(): Promise<void> {
    const targets = await api.invoke('runtime.targets');
    expect(targets.status).toBe(200);
    expect(targets.body.targets).toEqual(EXPECTED_TARGETS);
    expectNoLeak(targets.body);
}

async function expectLaunched(): Promise<void> {
    const ensured = await api.invoke('runtime.ensure');
    expect(ensured.status).toBe(200);
    expect(ensured.body).toMatchObject({ attached: true, launched: true, tabRuntime: 'cdp', disposeCloses: 'omni-target', keyRequired: false });
    for (const key of ['userDataDir', 'profileDir', 'debugPort']) expect(ensured.body[key]).toBeUndefined();
    expectNoLeak(ensured.body);
}

describe('runtime.ensure', () => {
    it('this file does not import Playwright', () => {
        expect(importsOf(import.meta.url)).not.toMatch(/playwright/i);
    });

    it('fails clean with 503 when no Chrome exists and nothing is already debuggable', async () => {
        fresh(null, false);
        // A user debug Chrome on 9222 is the reuse path, not the missing-binary path.
        const alreadyDebug = await fetch('http://127.0.0.1:9222/json/version').then((res) => res.ok, () => false);
        if (alreadyDebug) return;

        const message = await rejection(ensureRuntime(), 503);
        expect(message).toMatch(/No local Chrome\/Chromium\/Edge found/i);
        expect(message).not.toMatch(/already open|not debuggable/i);
        expect(message).not.toMatch(/cdpUrl|port must/i);
        expectClean(await api.invoke('runtime.ensure'), 503, /No local Chrome\/Chromium\/Edge found/i);
    });

    it('fails closed with 409 when everyday Chrome is open and nothing is attachable', async () => {
        fresh(null, true);
        let locateCalls = 0;
        seams.findChrome = () => {
            locateCalls += 1;
            return null;
        };
        const message = await rejection(ensureRuntime(), 409);
        for (const pattern of [/already open/i, /not debuggable/i, /quit|restart/i, /retry/i]) expect(message).toMatch(pattern);
        expect(message).not.toMatch(LEAKY);
        expect(locateCalls).toBe(0);

        const listed = await api.invoke('runtime.ensure');
        expectClean(listed, 409, /already open/i);
        expect(listed.body.error).toMatch(/not debuggable/i);
        expect(listed.body.error).not.toMatch(LEAKY);
        expect(listed.body.attached).toBeUndefined();
        expect(listed.body.launched).toBeUndefined();
    });

    it('attaches to an already-debuggable Chrome without launching a second one', async () => {
        const mock = await mockCdp([OPEN_PAGE]);
        seams.everydayChrome = true;
        seams.findChrome = () => {
            throw new Error('findChrome must not run when a debug Chrome is already up');
        };
        process.env.OMNI_CDP_URL = mock.origin;
        try {
            const result = await ensureRuntime();
            expect(result).toEqual({ attached: true, launched: false, tabRuntime: 'cdp', disposeCloses: 'omni-target' });
            expectNoLeak(result);
            await expectTargets();
        } finally {
            await mock.close();
        }
    });

    it('does not launch the default profile when everyday Chrome is already open', async () => {
        const defaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-locked-default-'));
        const lock = path.join(defaultDir, 'SingletonLock');
        fs.writeFileSync(lock, 'locked');
        let launched = 0;
        fresh('/usr/bin/google-chrome', true);
        seams.defaultUserDataDir = defaultDir;
        seams.launch = () => {
            launched += 1;
            return Promise.reject(new Error('must not launch while everyday Chrome is open'));
        };
        const message = await rejection(ensureRuntime(), 409);
        expect(message).toMatch(/already open/i);
        expect(message).toMatch(/not debuggable/i);
        expect(launched).toBe(0);
        expect(__ensuredChrome()).toBeNull();
        expect(fs.existsSync(lock)).toBe(true);
        fs.rmSync(defaultDir, { recursive: true, force: true });
    });

    it('launches the existing default profile — not .omni/chrome-debug — when Chrome is quit', async () => {
        const mock = await mockCdp([OPEN_PAGE]);
        const defaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-default-ud-'));
        const lock = path.join(defaultDir, 'SingletonLock');
        fs.writeFileSync(lock, 'stale');
        fresh('/usr/bin/google-chrome', false);
        seams.defaultUserDataDir = defaultDir;
        const captured = fakeLaunch(mock);
        try {
            await expectLaunched();
            const used = userDataDirOf(captured());
            expect(used).toBe(defaultDir);
            expect(used).not.toMatch(/chrome-debug|\.omni/);
            expect(captured().some((arg) => arg.includes('chrome-debug'))).toBe(false);
            expect(captured()).toContainEqual(expect.stringMatching(/^--remote-debugging-port=/));
            expect(__ensuredChrome()?.profile).toEqual({ dir: defaultDir, kind: 'default' });
            expect(fs.existsSync(lock)).toBe(true);
            await expectTargets();
            await __stopEnsuredChrome();
            expect(fs.existsSync(defaultDir)).toBe(true);
        } finally {
            await mock.close();
            fs.rmSync(defaultDir, { recursive: true, force: true });
        }
    });

    it('falls back to .omni/chrome-debug only when no default profile exists', async () => {
        const mock = await mockCdp([OPEN_PAGE]);
        fresh('/usr/bin/google-chrome', false);
        seams.defaultUserDataDir = false;
        const captured = fakeLaunch(mock);
        try {
            await expectLaunched();
            const used = userDataDirOf(captured());
            expect(used).toBe(debugChromeProfile());
            expect(used).toMatch(/chrome-debug/);
            expect(__ensuredChrome()?.profile).toEqual({ dir: debugChromeProfile(), kind: 'debug' });
        } finally {
            await mock.close();
        }
    });
});
