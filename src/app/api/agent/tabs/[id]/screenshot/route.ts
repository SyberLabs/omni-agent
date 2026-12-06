// GET /api/agent/tabs/{id}/screenshot  → image/png  (no API key)

import { readTabScreenshot } from '@/core/agent/browserTabs';
import { guardAgentRequest } from '@/core/agent/guard';
import { respond, type TabContext } from '@/core/agent/http';
import { AgentTabError, errorMessage } from '@/core/agent/util';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: TabContext): Promise<Response> {
    const blocked = guardAgentRequest(request);
    if (blocked) return respond(blocked);
    const { id } = await context.params;
    try {
        const bytes = await readTabScreenshot(id);
        const headers = { 'content-type': 'image/png', 'cache-control': 'no-store', 'content-length': String(bytes.length) };
        return new Response(new Uint8Array(bytes), { status: 200, headers });
    } catch (error) {
        const status = error instanceof AgentTabError ? error.status : 500;
        return respond({ status, body: { error: errorMessage(error, 'Screenshot failed'), keyRequired: false } });
    }
}
