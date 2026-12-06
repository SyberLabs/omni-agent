// GET  /api/agent/tabs  → tabs.list
// POST /api/agent/tabs  → tabs.create  (no API key)

import { handle } from '@/core/agent/http';
import { invokeAffordance } from '@/core/agent/invoke';

export const runtime = 'nodejs';

export function GET(request: Request): Promise<Response> {
    return handle(request, () => invokeAffordance('tabs.list'));
}

export function POST(request: Request): Promise<Response> {
    return handle(request, (body) => invokeAffordance('tabs.create', body));
}
