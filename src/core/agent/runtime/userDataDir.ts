// The everyday Google Chrome user-data-dir (macOS or Linux), for runtime.ensure when Chrome
// is quit. Vitest never opens the machine's real profile unless a test opts in.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inTest } from './paths';
import { seams } from './seams';

type Env = Record<string, string | undefined>;
export type UserDataDirLookup = { platform?: NodeJS.Platform; env?: Env; home?: string };

function homeDir(env: Env): string {
    try {
        return os.homedir();
    } catch {
        return env.HOME ?? '';
    }
}

const linuxConfig = (home: string, xdg = ''): string => (xdg === '' ? path.join(home, '.config') : xdg);

export function defaultUserDataDir(opts: UserDataDirLookup = {}): string | null {
    const env = opts.env ?? process.env;
    const home = opts.home ?? homeDir(env);
    if (home === '') return null;
    if ((opts.platform ?? process.platform) === 'darwin') return path.join(home, 'Library', 'Application Support', 'Google Chrome');
    return path.join(linuxConfig(home, env.XDG_CONFIG_HOME), 'google-chrome');
}

function candidateFor(opts: UserDataDirLookup): string | null {
    const forced = seams.defaultUserDataDir;
    if (forced !== undefined) return forced === false ? null : forced;
    // An implicit lookup under Vitest never opens the machine's real profile.
    if (inTest() && opts.platform === undefined && opts.home === undefined) return null;
    return defaultUserDataDir(opts);
}

export function resolveExistingDefaultUserDataDir(opts: UserDataDirLookup = {}): string | null {
    const dir = candidateFor(opts);
    return dir !== null && fs.existsSync(dir) ? dir : null;
}
