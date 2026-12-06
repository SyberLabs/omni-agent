// Find a real Chrome / Chromium / Edge and talk to its DevTools HTTP endpoint.
// Never treat Playwright's downloaded Chromium as the product browser.

import { execSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { AgentTabError, sleep, str } from '../util';
import { seams } from './seams';

const CANDIDATES = [
    process.env.OMNI_CHROME_PATH,
    process.env.CHROME_PATH,
    '/usr/local/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/google-chrome',
    '/opt/google/chrome/chrome',
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
    '/usr/bin/microsoft-edge-stable',
    '/usr/bin/microsoft-edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
];
const ON_PATH = ['google-chrome', 'google-chrome-stable', 'chromium-browser', 'chromium', 'microsoft-edge', 'msedge'];

const usable = (file: string | undefined): file is string =>
    file !== undefined && file !== '' && fs.existsSync(file) && !file.includes('playwright');

function onPath(name: string): string {
    try {
        return execSync(`command -v ${name}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
        return '';
    }
}

export function findChrome(): string | null {
    if (seams.findChrome) return seams.findChrome();
    const listed = CANDIDATES.find(usable);
    if (listed !== undefined) return listed;
    return ON_PATH.map(onPath).find(usable) ?? null;
}

export function requireChrome(): string {
    const chrome = findChrome();
    if (chrome !== null) return chrome;
    throw new AgentTabError(
        503,
        'No local Chrome/Chromium/Edge found. Install Chrome or set OMNI_CHROME_PATH. ' +
            'Playwright is not the product runtime (OMNI_TAB_RUNTIME=playwright is test/CI only).'
    );
}

function headless(): boolean {
    const flag = process.env.OMNI_CHROME_HEADLESS;
    if (flag === '1' || flag === '0') return flag === '1';
    return (process.env.DISPLAY ?? '') === '' && process.platform === 'linux';
}

const QUIET = ['--disable-sync', '--disable-extensions', '--disable-default-apps', '--disable-background-networking'];

/** Flags for a debuggable Chrome. A `disposable` profile also runs quiet and opens about:blank. */
export function chromeArgs(o: { profile: string; port: number; disposable: boolean }): string[] {
    return [
        ...(headless() ? ['--headless=new'] : []),
        `--user-data-dir=${o.profile}`,
        `--remote-debugging-port=${o.port}`,
        '--remote-debugging-address=127.0.0.1',
        '--no-first-run',
        '--no-default-browser-check',
        ...(o.disposable ? QUIET : []),
        '--no-sandbox',
        '--disable-dev-shm-usage',
        ...(o.disposable ? ['about:blank'] : [])
    ];
}

export function clearLocks(profile: string): void {
    for (const name of ['SingletonLock', 'SingletonSocket', 'SingletonCookie', 'DevToolsActivePort']) {
        try {
            fs.rmSync(path.join(profile, name), { force: true });
        } catch {
            // stale lock from a killed Chrome
        }
    }
}

export function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const server = createServer();
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            const port = typeof address === 'object' && address !== null ? address.port : 0;
            server.close(() => resolve(port));
        });
    });
}

/** GET a DevTools JSON endpoint, retrying until `timeoutMs` (at least one try). */
export async function pollJson(url: string, timeoutMs: number): Promise<unknown> {
    const deadline = Date.now() + timeoutMs;
    let last: string;
    do {
        try {
            const res = await fetch(url);
            if (res.ok) return await res.json();
            last = `HTTP ${res.status}`;
        } catch (error) {
            last = error instanceof Error ? error.message : 'fetch failed';
        }
        await sleep(100);
    } while (Date.now() < deadline);
    throw new AgentTabError(502, `Chrome DevTools did not answer at ${url}: ${last}`);
}

/** The browser-level DevTools websocket of the Chrome at `httpBase`. */
export async function browserSocket(httpBase: string, timeoutMs: number): Promise<string> {
    const ws = str(await pollJson(`${httpBase}/json/version`, timeoutMs), 'webSocketDebuggerUrl');
    if (ws === '') throw new AgentTabError(502, `No DevTools endpoint at ${httpBase}`);
    return ws;
}

export type PageTarget = { id: string; title: string; url: string; ws: string };

export async function listPages(httpBase: string, timeoutMs: number): Promise<PageTarget[]> {
    const raw = await pollJson(`${httpBase}/json/list`, timeoutMs);
    if (!Array.isArray(raw)) throw new AgentTabError(502, 'Chrome page list was not an array');
    return raw
        .filter((item) => str(item, 'type') === 'page' && str(item, 'id') !== '')
        .map((item) => ({
            id: str(item, 'id'),
            title: str(item, 'title'),
            url: str(item, 'url'),
            ws: str(item, 'webSocketDebuggerUrl')
        }));
}

/** Spawn Chrome and wait for its DevTools endpoint; kill it if that never answers. */
export async function launchChrome(binary: string, args: string[], httpBase: string): Promise<ChildProcess> {
    const proc = spawn(binary, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (chunk) => {
        stderr = (stderr + String(chunk)).slice(-4000);
    });
    const dead = new Promise<never>((_, reject) => {
        proc.once('exit', (code) => {
            reject(new AgentTabError(502, `Chrome exited (${String(code)}): ${stderr.slice(0, 400)}`));
        });
    });
    try {
        await Promise.race([pollJson(`${httpBase}/json/version`, 15_000), dead]);
    } catch (error) {
        proc.kill('SIGTERM');
        throw error;
    }
    proc.removeAllListeners('exit');
    return proc;
}

export const isRunning = (proc: ChildProcess): boolean => proc.exitCode === null && proc.signalCode === null;

export function exited(proc: ChildProcess, ms: number): Promise<void> {
    if (!isRunning(proc)) return Promise.resolve();
    return Promise.race([new Promise<void>((resolve) => proc.once('exit', () => resolve())), sleep(ms)]);
}

/** SIGTERM, then SIGKILL if Chrome is still up after `graceMs`. */
export async function stopChrome(proc: ChildProcess, graceMs: number): Promise<void> {
    for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
        if (!isRunning(proc)) return;
        proc.kill(signal);
        await exited(proc, graceMs);
    }
}

