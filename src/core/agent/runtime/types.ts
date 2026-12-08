// A tab is a local lightweight browser state.
// Product: Chrome/CDP. Playwright is a test/CI adapter only.

export type TabRuntimeKind = 'cdp' | 'playwright';

export type LiveSession = {
    evaluate(expression: string): Promise<unknown>;
    clickSelector(selector: string): Promise<void>;
    fillSelector(selector: string, text: string): Promise<void>;
    goto(url: string): Promise<void>;
    screenshotPng(): Promise<Buffer>;
    persist(): Promise<void>;
    close(): Promise<void>;
};

export type TabRuntime = {
    kind: TabRuntimeKind;
    /** Open or restore tab `id`, then load `url` (unless it is a bound user page). */
    open(id: string, url: string): Promise<LiveSession>;
    /** Adopt an already-open Chrome page (CDP after runtime.ensure or runtime.attach). */
    bind(id: string, targetId: string): Promise<LiveSession>;
    destroy(id: string): Promise<void>;
    dropLive(id: string): Promise<void>;
};

export type ChromeProcess = { pid: number; name: string; command: string };

export type LaunchProfile = { dir: string; kind: 'default' | 'debug' };

/** A Chrome that runtime.ensure launched. It outlives every tab. */
export type EnsuredChrome = {
    httpBase: string;
    profile: LaunchProfile;
    pid: number | undefined;
    alive: () => boolean;
    stop: () => Promise<void>;
};

/** Test-only overrides. Production code never sets these. */
export const seams: {
    findChrome?: () => string | null;
    everydayChrome?: boolean;
    listProcesses?: () => ChromeProcess[];
    launch?: (args: string[], profile: LaunchProfile) => Promise<EnsuredChrome>;
    defaultUserDataDir?: string | false;
    runtime?: TabRuntime;
} = {};

export function resetSeams(): void {
    for (const key of Object.keys(seams) as Array<keyof typeof seams>) delete seams[key];
}
