// Dispatcher: one handler per frozen affordance. No keys, no providers.

import { actTab, bindTab, disposeTab, listTabs, openTab, readTab } from './browserTabs';
import { isAffordanceId, type FrozenAffordanceId } from './contract';
import { attachRuntime } from './runtime/attach';
import { ensureRuntime } from './runtime/ensure';
import { listAttachedPages } from './runtime/targets';
import type { HandlerResult, PageAct, Target } from './types';
import { AgentTabError, errorMessage, parseHttpUrl, record, str, type Input } from './util';

/** `tab` handlers act on one tab: they need a tab id, and a 404 means that tab is gone. */
type Handler =
    | { tab: false; run: (input: Input) => Promise<HandlerResult> }
    | { tab: true; run: (tabId: string, input: Input) => Promise<HandlerResult> };

const ok = (body: Record<string, unknown>, status = 200): HandlerResult => ({
    status,
    body: { ...body, keyRequired: false }
});

function fail(error: unknown): HandlerResult {
    const status = error instanceof AgentTabError ? error.status : 500;
    return { status, body: { error: errorMessage(error, 'Tab action failed'), keyRequired: false } };
}

function required(input: Input, key: string, message: string): string {
    const value = str(input, key).trim();
    if (value === '') throw new AgentTabError(400, message);
    return value;
}

function targetOf(input: Input, message: string): Target {
    const selector = str(input, 'selector').trim();
    if (selector !== '') return { kind: 'selector', selector };
    return { kind: 'ref', ref: required(input, 'ref', message) };
}

function parseAct(actId: string, input: Input): PageAct {
    switch (actId) {
        case 'tab.navigate': {
            const url = required(input, 'url', 'tab.navigate requires input.url');
            return { kind: 'navigate', url: parseHttpUrl(url, 'URL').toString() };
        }
        case 'tab.click':
            return { kind: 'click', target: targetOf(input, 'tab.click requires input.ref or input.selector') };
        case 'tab.type': {
            const message = 'tab.type requires input.text and input.ref or input.selector';
            if (typeof input.text !== 'string') throw new AgentTabError(400, message);
            return { kind: 'type', target: targetOf(input, message), text: input.text };
        }
        case '':
            throw new AgentTabError(400, 'tabs.act requires affordance');
        default:
            throw new AgentTabError(400, `Unknown page act: ${actId}`);
    }
}

const pageAct = (actId: string): Extract<Handler, { tab: true }> => ({
    tab: true,
    run: async (tabId, input) => ok({ tab: await actTab(tabId, parseAct(actId, input)), mutated: ['tab.page', 'tab.storage'] })
});

const HANDLERS: Record<FrozenAffordanceId, Handler> = {
    'runtime.ensure': { tab: false, run: async () => ok({ ...(await ensureRuntime()) }) },
    'runtime.attach': {
        tab: false,
        run: async (input) => {
            await attachRuntime(input);
            return ok({ attached: true, tabRuntime: 'cdp', disposeCloses: 'omni-target' });
        }
    },
    'runtime.targets': { tab: false, run: async () => ok({ targets: await listAttachedPages() }) },
    'tabs.list': { tab: false, run: async () => ok({ tabs: await listTabs() }) },
    'tabs.create': {
        tab: false,
        run: async (input) => {
            const url = parseHttpUrl(required(input, 'url', 'tabs.create requires url'), 'URL');
            return ok({ tab: await openTab(url.toString()) }, 201);
        }
    },
    'tabs.bind': {
        tab: false,
        run: async (input) => {
            const targetId = (str(input, 'targetId') || str(input, 'id')).trim();
            if (targetId === '') throw new AgentTabError(400, 'tabs.bind requires targetId');
            return ok({ tab: await bindTab(targetId) }, 201);
        }
    },
    'tabs.read': { tab: true, run: async (tabId) => ok({ tab: await readTab(tabId) }) },
    'tabs.act': {
        tab: true,
        run: (tabId, input) => pageAct(str(input, 'affordance')).run(tabId, record(input.input))
    },
    'tabs.dispose': { tab: true, run: async (tabId) => ok({ disposed: await disposeTab(tabId) }) },
    'tab.navigate': pageAct('tab.navigate'),
    'tab.click': pageAct('tab.click'),
    'tab.type': pageAct('tab.type'),
    'tab.screenshot': {
        tab: true,
        run: async (tabId) => {
            const tab = await readTab(tabId);
            return ok({ tab, screenshot: { url: tab.screenshot, contentType: 'image/png' } });
        }
    }
};

async function dispatch(id: FrozenAffordanceId, input: Input, tabId: string): Promise<HandlerResult> {
    const handler = HANDLERS[id];
    if (!handler.tab) return handler.run(input);
    if (tabId === '') throw new AgentTabError(400, `${id} requires tabId`);
    return handler.run(tabId, input);
}

/** A 404 from a tab handler always means that tab is gone, whatever layer raised it. */
const tabGone = (handler: Handler, error: unknown): boolean =>
    handler.tab && error instanceof AgentTabError && error.status === 404;

export async function invokeAffordance(affordanceId: string, rawInput: unknown = {}, pathTabId = ''): Promise<HandlerResult> {
    if (!isAffordanceId(affordanceId)) return fail(new AgentTabError(400, `Unknown affordance: ${affordanceId}`));
    const input = record(rawInput);
    const tabId = pathTabId || str(input, 'tabId') || str(input, 'id');
    try {
        return await dispatch(affordanceId, input, tabId);
    } catch (error) {
        return fail(tabGone(HANDLERS[affordanceId], error) ? new AgentTabError(404, `Tab not found: ${tabId}`) : error);
    }
}
