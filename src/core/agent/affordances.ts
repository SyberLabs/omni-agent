// Keyless affordances: named actions over live disposable browser tabs.
// No API-key product. No Ollama/Anthropic/Gemini/NewsAPI.

import { CONTRACT_META, FROZEN_AFFORDANCE_IDS, type FrozenAffordanceId } from './contract';
import { resolveTabRuntimeKind } from './runtime/resolve';
import type { Affordance, JsonSchema } from './types';

export const AGENT_PRODUCT = {
    name: 'OmniOS agent surface',
    keyRequired: false,
    description:
        'Local lightweight tabs: runtime.ensure opens a debuggable Chrome (reuses one if already ' +
        'up; fails closed if everyday Chrome is open and not debuggable; if Chrome is quit, opens ' +
        'your Chrome / your profile), then list pages (runtime.targets), bind one (tabs.bind), or ' +
        'launch a disposable profile (.omni/profiles/<tabId>). Each tab is a live local ' +
        'browser state, not a note or a transcript. Playwright is a test/CI adapter ' +
        '(OMNI_TAB_RUNTIME=playwright). No API key is required.',
    invoke: {
        method: 'POST',
        path: '/api/agent',
        body: { affordance: '<id>', input: {} }
    }
} as const;

type Spec = Pick<Affordance, 'description' | 'method' | 'path' | 'mutates'> & {
    input?: Record<string, JsonSchema>;
    required?: string[];
};

const AGENT = '/api/agent';
const TABS = '/api/agent/tabs';
const TAB = '/api/agent/tabs/{id}';
const ACT = `${TAB}/act`;
const PAGE = ['tab.page', 'tab.storage'];
const tabId: JsonSchema = { type: 'string' };
const url: JsonSchema = { type: 'string', description: 'http(s) URL to load' };
const ref: JsonSchema = { type: 'string', description: 'Stable ref from tabs.read actions[]' };
const selector: JsonSchema = { type: 'string', description: 'CSS selector fallback' };

const SPECS: Record<FrozenAffordanceId, Spec> = {
    'runtime.ensure': {
        description:
            'Make a debuggable Chrome available and attach. Empty input. Reuses an already-open ' +
            'debug Chrome if one is up. If everyday Chrome/Chromium/Edge is already open and is ' +
            'not debuggable, this fails closed — it will not launch a second Chrome. If Chrome is ' +
            'quit, launches your Chrome (your profile) with remote debugging. Falls back to a ' +
            'dedicated .omni/chrome-debug profile only when there is no default profile (CI / no ' +
            'home). After this call, runtime.targets / tabs.bind / tabs.create work without a ' +
            'separate runtime.attach. tabs.dispose never quits that Chrome — an ensure-launched ' +
            'process stays up after the last tab. Optional companion: npm run chrome:debug.',
        method: 'POST', path: AGENT, mutates: ['runtime']
    },
    'runtime.attach': {
        description:
            'Point OmniOS at a specific already-open Chrome DevTools endpoint ' +
            '({cdpUrl} or {port}). The common path is runtime.ensure (empty input) — it finds or ' +
            'launches a debug Chrome so you do not have to remember --remote-debugging-port. ' +
            'After attach, runtime.targets lists pages and tabs.bind adopts one.',
        method: 'POST', path: AGENT, mutates: ['runtime'],
        input: {
            cdpUrl: { type: 'string', description: 'Chrome DevTools HTTP endpoint, e.g. http://127.0.0.1:9222' },
            port: { type: 'number', description: 'localhost remote-debugging-port (alternative to cdpUrl)' }
        }
    },
    'runtime.targets': {
        description:
            'List already-open pages in the attached Chrome as {id, title, url}. ' +
            'Requires runtime.ensure or runtime.attach first. Does not include CDP ports, ' +
            'profile paths, or BrowserContext.',
        method: 'POST', path: AGENT, mutates: []
    },
    'tabs.list': {
        description:
            'List live local browser tabs (last title, URL, excerpt).',
        method: 'GET', path: TABS, mutates: []
    },
    'tabs.create': {
        description:
            'Open a URL in a new isolated browser tab (own cookies/storage). ' +
            'After runtime.ensure or runtime.attach, the page is created in that Chrome; otherwise ' +
            'OmniOS launches a disposable profile. Response is a full page snapshot.',
        method: 'POST', path: TABS, mutates: ['tabs'], required: ['url'], input: { url }
    },
    'tabs.bind': {
        description:
            'Make an already-open Chrome page an OmniOS tab (snapshot + refs + screenshot + act-by-ref). ' +
            'Input targetId is the id from runtime.targets. Requires runtime.ensure or runtime.attach. ' +
            'tabs.dispose on a bound tab unbinds and does not close the user page.',
        method: 'POST', path: AGENT, mutates: ['tabs'], required: ['targetId'],
        input: { targetId: { type: 'string', description: 'Page id from runtime.targets' } }
    },
    'tabs.read': {
        description:
            'Read the live page: title, URL, visible text, action refs, and screenshot URL.',
        method: 'GET', path: TAB, mutates: [], required: ['tabId'],
        input: { tabId: { type: 'string', description: 'Tab id (or path {id})' } }
    },
    'tabs.act': {
        description:
            'Apply a named page act (navigate, click, type). Response is a fresh snapshot.',
        method: 'POST', path: ACT, mutates: ['tab.page'], required: ['affordance'],
        input: {
            tabId,
            affordance: { type: 'string', enum: ['tab.navigate', 'tab.click', 'tab.type'], description: 'Page act to apply' },
            input: { type: 'object', description: 'Act-specific fields' }
        }
    },
    'tabs.dispose': {
        description:
            'Close the OmniOS tab and drop its cookies/storage. Later read/act fail. ' +
            'On a bound page (tabs.bind), this unbinds only — the user page stays open. ' +
            'On an OmniOS-created page (tabs.create), this closes that page/target. ' +
            'It never quits the user Chrome process, including a Chrome that runtime.ensure launched.',
        method: 'DELETE', path: TAB, mutates: ['tabs'], required: ['tabId'], input: { tabId }
    },
    'tab.navigate': {
        description:
            'Navigate the tab to a URL. Response is a fresh snapshot of the new page.',
        method: 'POST', path: ACT, mutates: PAGE, required: ['url'], input: { tabId, url }
    },
    'tab.click': {
        description:
            'Click by snapshot ref (selector fallback). Response is a fresh snapshot.',
        method: 'POST', path: ACT, mutates: PAGE, input: { tabId, ref, selector }
    },
    'tab.type': {
        description:
            'Type by snapshot ref (selector fallback). Response is a fresh snapshot.',
        method: 'POST', path: ACT, mutates: PAGE, required: ['text'],
        input: { tabId, ref, selector, text: { type: 'string', description: 'Text to fill' } }
    },
    'tab.screenshot': {
        description:
            'Capture a PNG of the live tab. Fetch the durable URL as image/png. ' +
            'Create/read/act also include tab.screenshot.',
        method: 'GET', path: `${TAB}/screenshot`, mutates: [], required: ['tabId'], input: { tabId }
    }
};

export const AGENT_AFFORDANCES: Affordance[] = FROZEN_AFFORDANCE_IDS.map((id) => {
    const { input, required, ...spec } = SPECS[id];
    const inputSchema: JsonSchema = { type: 'object', additionalProperties: false };
    if (required) inputSchema.required = required;
    if (input) inputSchema.properties = input;
    return { id, ...spec, inputSchema, keyRequired: false };
});

export function discoveryBody(): Record<string, unknown> {
    return {
        ...AGENT_PRODUCT,
        tabRuntime: resolveTabRuntimeKind(),
        contract: CONTRACT_META,
        affordances: AGENT_AFFORDANCES
    };
}
