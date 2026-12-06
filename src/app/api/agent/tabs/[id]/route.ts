// GET    /api/agent/tabs/{id}  → tabs.read
// DELETE /api/agent/tabs/{id}  → tabs.dispose  (no API key)

import { handle, type TabContext } from '@/core/agent/http';
import { invokeAffordance } from '@/core/agent/invoke';

export const runtime = 'nodejs';

export async function GET(request: Request, context: TabContext): Promise<Response> {
    const { id } = await context.params;
    return handle(request, () => invokeAffordance('tabs.read', {}, id));
}

export async function DELETE(request: Request, context: TabContext): Promise<Response> {
    const { id } = await context.params;
    return handle(request, () => invokeAffordance('tabs.dispose', {}, id));
}
