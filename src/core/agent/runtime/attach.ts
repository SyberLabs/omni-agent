// runtime.attach: point the CDP runtime at an already-open Chrome. Does not use Playwright.

import { AgentTabError, parseHttpUrl, type Input } from '../util';
import { browserSocket, listPages, type PageTarget } from './chrome';

let processAttachHttp: string | null = null;

export const getProcessAttachHttp = (): string | null => processAttachHttp;

export function clearProcessAttachHttp(): void {
    processAttachHttp = null;
}

/** The attached Chrome (runtime.ensure / runtime.attach, else OMNI_CDP_URL), or `''`. */
export function attachedHttp(): string {
    return (processAttachHttp ?? process.env.OMNI_CDP_URL ?? '').replace(/\/$/, '');
}

function fromPort(raw: unknown): string {
    const port = Number(raw);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new AgentTabError(400, 'port must be an integer 1-65535');
    }
    return `http://127.0.0.1:${port}`;
}

export function resolveAttachHttp(input: Input): string {
    const cdpUrl = typeof input.cdpUrl === 'string' ? input.cdpUrl.trim() : '';
    if (cdpUrl !== '') {
        const url = parseHttpUrl(cdpUrl, 'cdpUrl');
        return `${url.protocol}//${url.host}`;
    }
    if (input.port !== undefined && input.port !== null && input.port !== '') return fromPort(input.port);
    throw new AgentTabError(400, 'runtime.attach requires cdpUrl or port');
}

export async function attachRuntime(input: Input): Promise<string> {
    const httpBase = resolveAttachHttp(input);
    await browserSocket(httpBase, 2000);
    processAttachHttp = httpBase;
    return httpBase;
}

// runtime.targets: already-open pages in the attached Chrome, as {id, title, url} only.
export type AttachedPage = { id: string; title: string; url: string };

function requireAttached(affordance: string): string {
    const httpBase = attachedHttp();
    if (httpBase === '') {
        throw new AgentTabError(400, `${affordance} requires runtime.ensure or runtime.attach first`);
    }
    return httpBase;
}

export async function listAttachedPages(): Promise<AttachedPage[]> {
    const pages = await listPages(requireAttached('runtime.targets'), 0);
    return pages.map(({ id, title, url }) => ({ id, title, url }));
}

export async function findAttachedPage(targetId: string): Promise<PageTarget> {
    const pages = await listPages(requireAttached('tabs.bind'), 0);
    const page = pages.find((item) => item.id === targetId);
    if (!page) throw new AgentTabError(404, `Target not found: ${targetId}`);
    return page;
}
