// runtime.json: how a CDP tab reaches its page. The on-disk shape predates this union
// (`attached` / `bound` flags), so tabs persisted by older builds still restore.

import fs from 'node:fs';
import { prop, str } from '../util';
import { persistRoot, tabDir, tabFile } from './paths';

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
