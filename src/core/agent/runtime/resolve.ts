// Product default is local Chrome/CDP. Playwright is an explicit test/CI adapter.

import { getProcessAttachHttp } from './attach';
import { createCdpRuntime } from './cdpRuntime';
import { findChrome } from './chrome';
import { createPlaywrightRuntime } from './playwrightRuntime';
import { seams } from './seams';
import type { TabRuntime, TabRuntimeKind } from './types';

type Env = Record<string, string | undefined>;

export type ResolveOpts = {
    env?: Env;
    inTest?: boolean;
    hasChrome?: boolean;
    hasCdpUrl?: boolean;
};

const isTest = (env: Env): boolean => env.VITEST === 'true' || env.NODE_ENV === 'test';

/** An explicit OMNI_TAB_RUNTIME, or CDP once runtime.attach / runtime.ensure ran. */
function forced(env: Env): TabRuntimeKind | null {
    const explicit = env.OMNI_TAB_RUNTIME;
    if (explicit === 'playwright' || explicit === 'cdp') return explicit;
    return getProcessAttachHttp() === null ? null : 'cdp';
}

const reachable = (opts: ResolveOpts, env: Env): boolean =>
    (opts.hasCdpUrl ?? (env.OMNI_CDP_URL ?? '') !== '') || (opts.hasChrome ?? findChrome() !== null);

function fallback(opts: ResolveOpts, env: Env): TabRuntimeKind {
    if (opts.inTest ?? isTest(env)) return 'playwright';
    if (reachable(opts, env)) return 'cdp';
    return env.CI === 'true' ? 'playwright' : 'cdp';
}

export function resolveTabRuntimeKind(opts: ResolveOpts = {}): TabRuntimeKind {
    const env = opts.env ?? process.env;
    return forced(env) ?? fallback(opts, env);
}

let cached: TabRuntime | null = null;

/** Forget the resolved runtime once attach/ensure state is cleared. */
export function clearTabRuntimeCache(): void {
    cached = null;
}

export function getTabRuntime(): TabRuntime {
    if (seams.runtime) return seams.runtime;
    if (getProcessAttachHttp() !== null && cached?.kind !== 'cdp') cached = createCdpRuntime();
    cached ??= resolveTabRuntimeKind() === 'playwright' ? createPlaywrightRuntime() : createCdpRuntime();
    return cached;
}
