// runtime.ensure: reuse an already-debuggable Chrome, or launch the user's Chrome (their
// profile) with remote debugging. .omni/chrome-debug is only for machines with no default
// profile. Never opens the default profile while everyday Chrome runs. tabs.dispose never
// quits a Chrome this launched. Does not use Playwright.

import fs from 'node:fs';
import { createServer } from 'node:net';
import { AgentTabError, removeDir } from '../util';
import { attachRuntime, clearProcessAttachHttp, getProcessAttachHttp } from './attach';
import { browserSocket, chromeArgs, clearLocks, freePort, isRunning, launchChrome, requireChrome, stopChrome } from './chrome';
import { hasEverydayChrome } from './chromeProcesses';
import { inTest, omniDir } from './paths';
import { clearTabRuntimeCache } from './resolve';
import { seams } from './seams';
import type { EnsuredChrome, LaunchProfile } from './types';
import { resolveExistingDefaultUserDataDir } from './userDataDir';

export const DEFAULT_DEBUG_PORT = 9222;

export type EnsureResult = { attached: true; launched: boolean; tabRuntime: 'cdp'; disposeCloses: 'omni-target' };

let ensured: EnsuredChrome | null = null;

export const debugChromeProfile = (): string => omniDir(process.env.OMNI_CHROME_DEBUG_PROFILE, 'chrome-debug');

export function resolveEnsureProfile(chrome: string): LaunchProfile {
    const existing = resolveExistingDefaultUserDataDir({ chromeBinary: chrome });
    return existing === null ? { dir: debugChromeProfile(), kind: 'debug' } : { dir: existing, kind: 'default' };
}

/** The well-known debug port, or null in tests (ephemeral ports keep parallel files apart). */
function configuredPort(): number | null {
    const raw = process.env.OMNI_CHROME_DEBUG_PORT ?? '';
    if (inTest() && raw === '') return null;
    const port = raw === '' ? DEFAULT_DEBUG_PORT : Number(raw);
    return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
}

function isPortFree(port: number): Promise<boolean> {
    return new Promise((resolve) => {
        const server = createServer();
        server.once('error', () => resolve(false));
        server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
    });
}

async function findDebuggableChrome(): Promise<string | null> {
    const port = configuredPort();
    const candidates = [getProcessAttachHttp(), ensured?.httpBase, process.env.OMNI_CDP_URL, port === null ? null : `http://127.0.0.1:${port}`];
    const bases = new Set(candidates.flatMap((base) => (typeof base === 'string' && base !== '' ? [base.replace(/\/$/, '')] : [])));
    for (const base of bases) {
        const up = await browserSocket(base, 400).then(() => true, () => false);
        if (up) return base;
    }
    return null;
}

async function launchDebugChrome(chrome: string): Promise<EnsuredChrome> {
    const profile = resolveEnsureProfile(chrome);
    // Only the dedicated debug profile: never clear locks on the user's default profile.
    if (profile.kind === 'debug') {
        fs.mkdirSync(profile.dir, { recursive: true });
        clearLocks(profile.dir);
    }
    const preferred = configuredPort();
    const port = preferred !== null && (await isPortFree(preferred)) ? preferred : await freePort();
    const args = chromeArgs({ profile: profile.dir, port, disposable: profile.kind === 'debug' });
    if (seams.launch) return seams.launch(args, profile);
    const httpBase = `http://127.0.0.1:${port}`;
    const proc = await launchChrome(chrome, args, httpBase);
    return { httpBase, profile, pid: proc.pid, alive: () => isRunning(proc), stop: () => stopChrome(proc, 400) };
}

export async function ensureRuntime(): Promise<EnsureResult> {
    const result = { attached: true, tabRuntime: 'cdp', disposeCloses: 'omni-target' } as const;
    const existing = await findDebuggableChrome();
    if (existing !== null) {
        await attachRuntime({ cdpUrl: existing });
        return { ...result, launched: false };
    }
    const excludePids = ensured?.pid === undefined ? [] : [ensured.pid];
    if (hasEverydayChrome({ excludePids, debugProfile: debugChromeProfile() })) {
        throw new AgentTabError(
            409,
            'Everyday Chrome/Chromium/Edge is already open and is not debuggable. ' +
                'Quit it, or restart it with remote debugging, then retry runtime.ensure. ' +
                'OmniOS will not launch a second Chrome on top of yours.'
        );
    }
    ensured = await launchDebugChrome(requireChrome());
    await attachRuntime({ cdpUrl: ensured.httpBase });
    return { ...result, launched: true };
}

/** Test hook: the Chrome runtime.ensure launched, if any. */
export const __ensuredChrome = (): EnsuredChrome | null => ensured;

/** Test hook: stop that Chrome. Product tabs.dispose never does this. */
export async function __stopEnsuredChrome(): Promise<void> {
    const entry = ensured;
    ensured = null;
    await entry?.stop();
    // Never delete the user's default profile, only the test debug fallback.
    if (inTest() && entry?.profile.kind !== 'default') await removeDir(entry?.profile.dir ?? debugChromeProfile());
    clearProcessAttachHttp();
    clearTabRuntimeCache();
}
