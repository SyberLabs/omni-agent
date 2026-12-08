// Disk layout (tab files under .omni/tabs/<id>, Chrome profiles under .omni/profiles/<id>; Vitest
// uses a per-worker temp directory) and runtime.json: how a CDP tab reaches its page. The on-disk
// shape predates the Mode union (`attached` / `bound` flags), so tabs persisted by older builds still restore.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { prop, str } from '../util';

export function inTest(env: Record<string, string | undefined> = process.env): boolean {
    return env.VITEST === 'true' || env.NODE_ENV === 'test';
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

export type Mode =
    | { kind: 'launched'; debugPort: number }
    | { kind: 'attached'; attachHttp: string; targetId: string; browserContextId: string }
    | { kind: 'bound'; attachHttp: string; targetId: string };

function modeOf(raw: unknown): Mode | null {
    const attachHttp = str(raw, 'attachHttp');
    const targetId = str(raw, 'targetId');
    if (prop(raw, 'bound') === true) return { kind: 'bound', attachHttp, targetId };
    if (prop(raw, 'attached') === true) {
        return { kind: 'attached', attachHttp, targetId, browserContextId: str(raw, 'browserContextId') };
    }
    const debugPort = prop(raw, 'debugPort');
    return typeof debugPort === 'number' ? { kind: 'launched', debugPort } : null;
}

export function readMode(id: string): Mode | null {
    try {
        return modeOf(JSON.parse(fs.readFileSync(tabFile(id, 'runtime.json'), 'utf8')));
    } catch {
        return null;
    }
}

export function writeMode(id: string, mode: Mode): void {
    const { kind, ...fields } = mode;
    const disk = { kind: 'cdp', attached: kind !== 'launched', bound: kind === 'bound', ...fields };
    fs.mkdirSync(tabDir(id), { recursive: true });
    fs.writeFileSync(tabFile(id, 'runtime.json'), JSON.stringify(disk));
}

/** The tab already bound or attached to Chrome page `targetId`, if any. */
export function tabForTarget(targetId: string): string | null {
    const root = persistRoot();
    if (!fs.existsSync(root)) return null;
    return fs.readdirSync(root).find((id) => prop(readMode(id), 'targetId') === targetId) ?? null;
}
