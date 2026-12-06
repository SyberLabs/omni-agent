// Local tabs. Each tab is a live browser page with its own cookies and storage; its last
// snapshot and screenshot live under .omni/tabs/<id> so it survives a process restart.

import fs from 'node:fs';
import { AGENT_TAB_SNAPSHOT_SCHEMA, validateAgainstSchema } from './contract';
import { actionsFromRaw, EXTRACT_ACTIONS_SOURCE, linksFromActions, PAGE_TEXT_SOURCE } from './extract';
import { __stopEnsuredChrome } from './runtime/ensure';
import { persistRoot, profileRoot, tabDir, tabFile } from './runtime/paths';
import { getTabRuntime } from './runtime/resolve';
import { tabForTarget } from './runtime/state';
import type { LiveSession } from './runtime/types';
import type { Actionable, AgentTab, PageAct, Target } from './types';
import { AgentTabError, errorMessage, prop, removeDir, str } from './util';

type LiveTab = { session: LiveSession; createdAt: number; updatedAt: number };

const live = new Map<string, LiveTab>();

const isSnapshot = (value: unknown): value is AgentTab =>
    validateAgainstSchema(AGENT_TAB_SNAPSHOT_SCHEMA, value).length === 0 &&
    Array.isArray(prop(value, 'links')) &&
    typeof prop(value, 'createdAt') === 'number' &&
    typeof prop(value, 'updatedAt') === 'number';

function readSnapshot(id: string): AgentTab | null {
    try {
        const meta: unknown = JSON.parse(fs.readFileSync(tabFile(id, 'meta.json'), 'utf8'));
        const snapshot = prop(meta, 'snapshot');
        return str(meta, 'id') === id && isSnapshot(snapshot) ? snapshot : null;
    } catch {
        return null;
    }
}

function writeSnapshot(tab: AgentTab): void {
    const meta = { id: tab.id, url: tab.url, createdAt: tab.createdAt, snapshot: tab };
    fs.writeFileSync(tabFile(tab.id, 'meta.json'), JSON.stringify(meta));
}

async function extractActions(session: LiveSession): Promise<Actionable[]> {
    return actionsFromRaw(await session.evaluate(EXTRACT_ACTIONS_SOURCE));
}

const selectorOf = (actions: Actionable[], ref: string): string =>
    actions.find((action) => action.ref === ref)?.selector ?? '';

async function selectorFor(session: LiveSession, id: string, target: Target): Promise<string> {
    if (target.kind === 'selector') return target.selector;
    const tagged = `[data-omni-ref="${target.ref}"]`;
    const count = await session.evaluate(`document.querySelectorAll(${JSON.stringify(tagged)}).length`);
    if (typeof count === 'number' && count > 0) return tagged;
    const known =
        selectorOf(readSnapshot(id)?.actions ?? [], target.ref) ||
        selectorOf(await extractActions(session), target.ref);
    if (known !== '') return known;
    throw new AgentTabError(400, `Unknown action ref: ${target.ref}`);
}

/** Snapshot the page, save it and a PNG to disk, and return it. */
async function capture(id: string, entry: LiveTab): Promise<AgentTab> {
    const page = await entry.session.evaluate(PAGE_TEXT_SOURCE);
    const actions = await extractActions(entry.session);
    const updatedAt = Date.now();
    const tab: AgentTab = {
        id,
        title: str(page, 'title'),
        url: str(page, 'url'),
        text: str(page, 'text').slice(0, 4000),
        links: linksFromActions(actions),
        actions,
        screenshot: `/api/agent/tabs/${id}/screenshot?t=${updatedAt}`,
        createdAt: entry.createdAt,
        updatedAt
    };
    fs.mkdirSync(tabDir(id), { recursive: true });
    fs.writeFileSync(tabFile(id, 'shot.png'), await entry.session.screenshotPng());
    entry.updatedAt = updatedAt;
    await entry.session.persist();
    writeSnapshot(tab);
    return tab;
}

async function closeLive(id: string): Promise<void> {
    const entry = live.get(id);
    live.delete(id);
    await entry?.session.close().catch(() => undefined);
}

/** The live page for `id`, reopened from disk when this process has none or a stale one. */
async function ensureLive(id: string): Promise<LiveTab> {
    const saved = readSnapshot(id);
    if (saved === null) {
        await closeLive(id);
        throw new AgentTabError(404, `Tab not found: ${id}`);
    }
    const existing = live.get(id);
    if (existing && existing.updatedAt >= saved.updatedAt) return existing;
    await closeLive(id);
    const entry = { session: await getTabRuntime().open(id, saved.url), createdAt: saved.createdAt, updatedAt: saved.updatedAt };
    live.set(id, entry);
    return entry;
}

/** Start a new tab; on failure drop whatever was created. */
async function start(open: (id: string) => Promise<LiveSession>): Promise<AgentTab> {
    const id = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
    try {
        const createdAt = Date.now();
        const entry = { session: await open(id), createdAt, updatedAt: createdAt };
        live.set(id, entry);
        return await capture(id, entry);
    } catch (error) {
        await disposeTab(id).catch(() => undefined);
        if (error instanceof AgentTabError) throw error;
        throw new AgentTabError(502, errorMessage(error, 'Failed to open page'));
    }
}

export function openTab(url: string): Promise<AgentTab> {
    return start((id) => getTabRuntime().open(id, url));
}

export function bindTab(targetId: string): Promise<AgentTab> {
    const existing = tabForTarget(targetId);
    if (existing !== null) return readTab(existing);
    return start((id) => getTabRuntime().bind(id, targetId));
}

export async function readTab(id: string): Promise<AgentTab> {
    return capture(id, await ensureLive(id));
}

export async function readTabScreenshot(id: string): Promise<Buffer> {
    await readTab(id);
    return fs.readFileSync(tabFile(id, 'shot.png'));
}

export async function actTab(id: string, act: PageAct): Promise<AgentTab> {
    const entry = await ensureLive(id);
    const { session } = entry;
    switch (act.kind) {
        case 'navigate':
            await session.goto(act.url);
            break;
        case 'click':
            await session.clickSelector(await selectorFor(session, id, act.target));
            break;
        case 'type':
            await session.fillSelector(await selectorFor(session, id, act.target), act.text);
            break;
    }
    return capture(id, entry);
}

export async function listTabs(): Promise<AgentTab[]> {
    const root = persistRoot();
    const ids = fs.existsSync(root) ? fs.readdirSync(root) : [];
    const tabs = ids.flatMap((id) => readSnapshot(id) ?? []);
    return tabs.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function disposeTab(id: string): Promise<string> {
    const existed = live.has(id) || readSnapshot(id) !== null;
    await closeLive(id);
    // Destroy first: CDP still reads runtime.json to find a page after a restart.
    await getTabRuntime().destroy(id);
    fs.rmSync(tabDir(id), { recursive: true, force: true });
    if (!existed) throw new AgentTabError(404, `Tab not found: ${id}`);
    return id;
}

/** Test hook: close live sessions (a process restart). Disk profiles stay. */
export async function __dropLiveContexts(): Promise<void> {
    const runtime = getTabRuntime();
    await Promise.all([...live.keys()].map(async (id) => {
        await closeLive(id);
        await runtime.dropLive(id);
    }));
}

/** Test hook: make the live page older than disk so the next call restores it. */
export function __staleLive(id: string): void {
    const entry = live.get(id);
    if (entry) entry.updatedAt = 0;
}

/** Test hook: drop live sessions and wipe persisted tabs and profiles. */
export async function __resetAgentTabs(): Promise<void> {
    await __dropLiveContexts();
    await __stopEnsuredChrome();
    await removeDir(persistRoot());
    await removeDir(profileRoot());
}
