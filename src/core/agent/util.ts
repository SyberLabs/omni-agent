import fs from 'node:fs';

export class AgentTabError extends Error {
    constructor(
        readonly status: number,
        message: string
    ) {
        super(message);
    }
}

export type Input = Record<string, unknown>;

export const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms));

export const errorMessage = (error: unknown, fallback: string): string =>
    error instanceof Error ? error.message : fallback;

/** A field of untyped JSON, or `undefined`. */
export function prop(value: unknown, key: string): unknown {
    return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

/** A string field of untyped JSON, or `''`. */
export function str(value: unknown, key: string): string {
    const field = prop(value, key);
    return typeof field === 'string' ? field : '';
}

/** A JSON object, or `{}` for anything else. */
export function record(value: unknown): Input {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value));
}

/** An http(s) URL, or a 400 naming `label`. */
export function parseHttpUrl(raw: string, label: string): URL {
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        throw new AgentTabError(400, `Invalid ${label}`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new AgentTabError(400, `${label} must be http(s)`);
    }
    return url;
}

/** Remove a directory, retrying while a just-killed Chrome still holds files. */
export async function removeDir(dir: string): Promise<void> {
    for (let attempt = 0; attempt < 10; attempt++) {
        try {
            fs.rmSync(dir, { recursive: true, force: true });
            return;
        } catch {
            await sleep(80);
        }
    }
}
