// Disk layout: tab files under .omni/tabs/<id>, Chrome profiles under .omni/profiles/<id>.
// Vitest uses a per-worker temp directory instead.

import os from 'node:os';
import path from 'node:path';

export function inTest(): boolean {
    return process.env.VITEST === 'true' || process.env.NODE_ENV === 'test';
}

export function omniDir(override: string | undefined, name: string): string {
    if (override !== undefined && override !== '') return override;
    if (!inTest()) return path.join(process.cwd(), '.omni', name);
    const worker = process.env.VITEST_WORKER_ID ?? String(process.pid);
    return path.join(os.tmpdir(), `omni-agent-${name}-vitest-${worker}`);
}

export const persistRoot = (): string => omniDir(process.env.OMNI_AGENT_TABS_DIR, 'tabs');
export const profileRoot = (): string => omniDir(process.env.OMNI_AGENT_PROFILES_DIR, 'profiles');
export const tabDir = (id: string): string => path.join(persistRoot(), id);
export const profileDir = (id: string): string => path.join(profileRoot(), id);

type TabFile = 'meta.json' | 'shot.png' | 'runtime.json' | 'storage.json';
export const tabFile = (id: string, name: TabFile): string => path.join(tabDir(id), name);
