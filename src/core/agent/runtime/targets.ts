// runtime.targets: already-open pages in the attached Chrome, as {id, title, url} only.

import { AgentTabError } from '../util';
import { attachedHttp } from './attach';
import { listPages, type PageTarget } from './chrome';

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
