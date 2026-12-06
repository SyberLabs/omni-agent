import type { ChromeProcess, EnsuredChrome, LaunchProfile, TabRuntime } from './types';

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
    delete seams.findChrome;
    delete seams.everydayChrome;
    delete seams.listProcesses;
    delete seams.launch;
    delete seams.defaultUserDataDir;
    delete seams.runtime;
}
