// The everyday Chrome/Chromium/Edge user-data-dir on this OS, for runtime.ensure when
// Chrome is quit. Vitest never opens the machine's real profile unless a test opts in.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inTest } from './paths';
import { seams } from './seams';

type BrowserKind = 'chrome' | 'chromium' | 'edge';
type Env = Record<string, string | undefined>;
export type UserDataDirLookup = { platform?: NodeJS.Platform; env?: Env; home?: string; chromeBinary?: string | null };

const KINDS: BrowserKind[] = ['chrome', 'chromium', 'edge'];
const DIRS = {
    win32: { chrome: ['Google', 'Chrome', 'User Data'], chromium: ['Chromium', 'User Data'], edge: ['Microsoft', 'Edge', 'User Data'] },
    darwin: { chrome: ['Google Chrome'], chromium: ['Chromium'], edge: ['Microsoft Edge'] },
    linux: { chrome: ['google-chrome'], chromium: ['chromium'], edge: ['microsoft-edge'] }
} satisfies Record<string, Record<BrowserKind, string[]>>;

const orElse = (value: string | undefined, fallback: string): string =>
    value === undefined || value === '' ? fallback : value;

function classify(binary: string): BrowserKind | null {
    const lower = binary.replace(/\\/g, '/').toLowerCase();
    if (/msedge|microsoft[- ]edge/.test(lower)) return 'edge';
    if (lower.includes('chromium')) return 'chromium';
    return lower.includes('chrome') ? 'chrome' : null;
}

type Os = keyof typeof DIRS;

function baseDir(platform: Os, home: string, env: Env): string {
    if (platform === 'win32') return orElse(env.LOCALAPPDATA, path.win32.join(home, 'AppData', 'Local'));
    if (platform === 'darwin') return path.posix.join(home, 'Library', 'Application Support');
    return orElse(env.XDG_CONFIG_HOME, path.posix.join(home, '.config'));
}

function homeDir(env: Env): string {
    try {
        return os.homedir();
    } catch {
        return env.HOME ?? env.USERPROFILE ?? '';
    }
}

const osOf = (platform: NodeJS.Platform): Os => (platform === 'win32' || platform === 'darwin' ? platform : 'linux');

function kindsFor(binary: string | null | undefined): BrowserKind[] {
    const kind = classify(binary ?? '');
    return kind === null ? KINDS : [kind];
}

export function defaultUserDataDirCandidates(opts: UserDataDirLookup = {}): string[] {
    const env = opts.env ?? process.env;
    const home = opts.home ?? homeDir(env);
    if (home === '') return [];
    const os = osOf(opts.platform ?? process.platform);
    const join = os === 'win32' ? path.win32.join : path.posix.join;
    const base = baseDir(os, home, env);
    return kindsFor(opts.chromeBinary).map((kind) => join(base, ...DIRS[os][kind]));
}

function candidatesFor(opts: UserDataDirLookup): string[] {
    const forced = seams.defaultUserDataDir;
    if (forced !== undefined) return forced === false ? [] : [forced];
    // An implicit lookup under Vitest never opens the machine's real profile.
    if (inTest() && opts.platform === undefined && opts.home === undefined) return [];
    return defaultUserDataDirCandidates(opts);
}

export function resolveExistingDefaultUserDataDir(opts: UserDataDirLookup = {}): string | null {
    return candidatesFor(opts).find((dir) => fs.existsSync(dir)) ?? null;
}
