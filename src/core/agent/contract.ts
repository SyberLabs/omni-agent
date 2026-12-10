// Frozen /api/agent product contract.
// Callers depend on affordances + snapshot shape, not CDP or Playwright.

import type { JsonSchema } from './types';
import { prop } from './util';

export const AGENT_CONTRACT_VERSION = 1 as const;

export const FROZEN_AFFORDANCE_IDS = [
    'runtime.ensure', 'runtime.attach', 'runtime.targets',
    'tabs.list', 'tabs.create', 'tabs.bind', 'tabs.read', 'tabs.act', 'tabs.dispose',
    'tab.navigate', 'tab.click', 'tab.type', 'tab.screenshot'
] as const;

export type FrozenAffordanceId = (typeof FROZEN_AFFORDANCE_IDS)[number];

export const SNAPSHOT_REQUIRED_FIELDS = ['id', 'title', 'url', 'text', 'actions', 'screenshot'] as const;

export const TAB_RUNTIME_KINDS = ['cdp', 'playwright'] as const;

export const FORBIDDEN_CALLER_KEYS = [
    'browserContext', 'BrowserContext', 'storageState', 'debugPort', 'webSocketDebuggerUrl',
    'userDataDir', 'profileDir', 'profilePath', 'cdpUrl', 'wsUrl'
] as const;

/** An object schema; a string field is shorthand for `{ type }`. */
function object(required: readonly string[], fields: Record<string, string | JsonSchema>): JsonSchema {
    const entries = Object.entries(fields).map(([key, field]) => [key, typeof field === 'string' ? { type: field } : field]);
    return { type: 'object', required: [...required], properties: Object.fromEntries(entries) };
}

const actionSchema = object(['ref', 'role', 'name', 'actions'], {
    ref: 'string', role: 'string', name: 'string', actions: 'array', href: 'string', value: 'string', selector: 'string'
});

export const AGENT_TARGET_SCHEMA = object(['id', 'title', 'url'], { id: 'string', title: 'string', url: 'string' });

export const AGENT_TAB_SNAPSHOT_SCHEMA = object(SNAPSHOT_REQUIRED_FIELDS, {
    id: 'string', title: 'string', url: 'string', text: 'string',
    actions: { type: 'array', items: actionSchema },
    screenshot: 'string', links: 'array', createdAt: 'number', updatedAt: 'number'
});

const affordanceSchema = object(['id', 'description', 'method', 'path', 'inputSchema', 'mutates', 'keyRequired'], {
    id: 'string', description: 'string', method: 'string', path: 'string', inputSchema: 'object', mutates: 'array', keyRequired: 'boolean'
});

export const AGENT_DISCOVERY_SCHEMA = object(['name', 'keyRequired', 'description', 'invoke', 'affordances', 'contract'], {
    name: 'string', keyRequired: 'boolean', description: 'string', invoke: 'object',
    tabRuntime: { type: 'string', enum: [...TAB_RUNTIME_KINDS] },
    affordances: { type: 'array', items: affordanceSchema },
    contract: object(['version', 'snapshotRequired', 'tabRuntime'], { version: 'number', snapshotRequired: 'array', tabRuntime: 'object' })
});

export const CONTRACT_META = {
    version: AGENT_CONTRACT_VERSION,
    snapshotRequired: SNAPSHOT_REQUIRED_FIELDS,
    tabRuntime: { discoveryOnly: true, enum: TAB_RUNTIME_KINDS }
} as const;

export const isAffordanceId = (id: string): id is FrozenAffordanceId =>
    FROZEN_AFFORDANCE_IDS.some((known) => known === id);

function typeOf(value: unknown): string {
    if (Array.isArray(value)) return 'array';
    return value === null ? 'null' : typeof value;
}

function enumErrors(schema: JsonSchema, value: unknown, at: string): string[] {
    if (!schema.enum || (typeof value === 'string' && schema.enum.includes(value))) return [];
    return [`${at}: expected one of ${schema.enum.join('|')}`];
}

function fieldErrors(schema: JsonSchema, value: unknown, at: string): string[] {
    const missing = (schema.required ?? []).filter((key) => prop(value, key) === undefined);
    const present = Object.entries(schema.properties ?? {}).filter(([key]) => prop(value, key) !== undefined);
    return [
        ...missing.map((key) => `${at}: missing ${key}`),
        ...present.flatMap(([key, child]) => validateAgainstSchema(child, prop(value, key), `${at}.${key}`))
    ];
}

function itemErrors(schema: JsonSchema, value: unknown, at: string): string[] {
    const items = schema.items;
    if (!items || !Array.isArray(value)) return [];
    return value.flatMap((item: unknown, index) => validateAgainstSchema(items, item, `${at}[${index}]`));
}

/** Errors for `value` against the small JSON-schema subset the contract uses. */
export function validateAgainstSchema(schema: JsonSchema, value: unknown, at = '$'): string[] {
    const actual = typeOf(value);
    if (actual !== schema.type) return [`${at}: expected ${schema.type}, got ${actual}`];
    return [...enumErrors(schema, value, at), ...fieldErrors(schema, value, at), ...itemErrors(schema, value, at)];
}
