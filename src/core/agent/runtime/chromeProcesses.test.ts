// Everyday Chrome process matching. No Playwright, no live CDP.

import { afterEach, describe, expect, it } from 'vitest';
import { importsOf, rejection } from '@/test/agent';
import { clearProcessAttachHttp } from './attach';
import { hasEverydayChrome, isEverydayChromeProcess, listOsProcesses, parsePsPidArgs } from './chromeProcesses';
import { ensureRuntime } from './ensure';
import { resetSeams, seams } from './seams';
import type { ChromeProcess } from './types';

afterEach(() => {
    resetSeams();
    delete process.env.OMNI_CDP_URL;
    clearProcessAttachHttp();
});

const proc = (pid: number, name: string, command: string): ChromeProcess => ({ pid, name, command });
const WIN_CHROME = '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"';

/** Counts how often ensure looks for a Chrome binary; it finds none. */
function countLocates(): () => number {
    let calls = 0;
    seams.findChrome = () => {
        calls += 1;
        return null;
    };
    return () => calls;
}

describe('everyday Chrome process matching', () => {
    it('this file does not import Playwright', () => {
        expect(importsOf(import.meta.url)).not.toMatch(/playwright/i);
    });

    it('matches Windows chrome.exe / msedge.exe and Linux / macOS browser binaries', () => {
        const everyday = [
            proc(11, 'chrome.exe', WIN_CHROME),
            proc(12, 'msedge.exe', '"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"'),
            proc(13, 'chrome', '/opt/google/chrome/chrome'),
            proc(14, 'chromium', '/usr/bin/chromium --enable-crashpad'),
            proc(15, 'Google Chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
        ];
        for (const item of everyday) expect(isEverydayChromeProcess(item), item.command).toBe(true);
    });

    it('ignores helpers, Playwright browsers, and the ensure debug profile', () => {
        const ignored = [
            proc(21, 'chrome', '/opt/google/chrome/chrome --type=renderer'),
            proc(22, 'chrome', '/home/runner/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome --headless'),
            proc(24, 'cursor', '/usr/share/cursor/cursor --type=zygote'),
            proc(25, 'chrome', '/home/runner/app/node_modules/playwright-core/.local-browsers/chromium-1200/chrome-linux64/chrome'),
            proc(26, 'msedgewebview2.exe', 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\msedgewebview2.exe')
        ];
        for (const item of ignored) expect(isEverydayChromeProcess(item), item.command).toBe(false);
        const debugProfile = '/tmp/omni-chrome-debug-vitest-1';
        const debug = proc(23, 'chrome', `/usr/bin/google-chrome --user-data-dir=${debugProfile}`);
        expect(isEverydayChromeProcess(debug, { debugProfile })).toBe(false);
        expect(isEverydayChromeProcess(proc(27, 'google-chrome-s', '/usr/bin/google-chrome-stable'))).toBe(true);
    });

    it('lists OS processes without throwing (Linux CI / Windows)', () => {
        const listed = listOsProcesses();
        expect(Array.isArray(listed)).toBe(true);
        expect(listed.every((item) => Number.isInteger(item.pid) && item.pid > 0)).toBe(true);
        expect(hasEverydayChrome()).toBe(listed.some((item) => isEverydayChromeProcess(item)));
    });

    it('treats a fixture chrome.exe list as everyday Chrome and fails ensure closed', async () => {
        seams.listProcesses = () => [proc(4400, 'chrome.exe', WIN_CHROME)];
        const locates = countLocates();
        await rejection(ensureRuntime(), 409);
        expect(locates()).toBe(0);
        expect(hasEverydayChrome()).toBe(true);
    });

    it('reaches the missing-binary 503 when the process list is empty', async () => {
        seams.listProcesses = () => [];
        seams.findChrome = () => null;
        await rejection(ensureRuntime(), 503);
        expect(hasEverydayChrome()).toBe(false);
    });

    it('fails closed when the process list cannot be read', async () => {
        seams.listProcesses = () => {
            throw new Error('process list unavailable');
        };
        const locates = countLocates();
        await rejection(ensureRuntime(), 409);
        expect(locates()).toBe(0);
        expect(hasEverydayChrome()).toBe(true);
    });

    it('parses Linux ps listings', () => {
        expect(parsePsPidArgs('  101 /opt/google/chrome/chrome\n  102 /usr/bin/chromium --type=gpu-process')).toEqual([
            { pid: 101, name: 'chrome', command: '/opt/google/chrome/chrome' },
            { pid: 102, name: 'chromium', command: '/usr/bin/chromium --type=gpu-process' }
        ]);
    });
});
