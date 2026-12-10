// POST /api/agent/tabs/{id}/act  { affordance, input }  (no API key)
// `input` may be omitted: the act fields then sit beside `affordance`.

import { handle, type TabContext } from '@/core/agent/http';
import { invokeAffordance } from '@/core/agent/invoke';

export const runtime = 'nodejs';

export async function POST(request: Request, context: TabContext): Promise<Response> {
    const { id } = await context.params;
    return handle(request, (body) => invokeAffordance('tabs.act', { ...body, input: body.input ?? body }, id));
}
