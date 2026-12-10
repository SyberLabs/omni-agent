// GET  /api/agent  → named keyless affordances
// POST /api/agent  → { affordance, input }  (no API key)

import { discoveryBody } from '@/core/agent/affordances';
import { handle } from '@/core/agent/http';
import { invokeAffordance } from '@/core/agent/invoke';
import { str } from '@/core/agent/util';

export const runtime = 'nodejs';

export function GET(request: Request): Promise<Response> {
    return handle(request, () => Promise.resolve({ status: 200, body: discoveryBody() }));
}

export function POST(request: Request): Promise<Response> {
    return handle(request, (body) => {
        const affordance = str(body, 'affordance');
        if (affordance === '') {
            return Promise.resolve({ status: 400, body: { error: 'Missing affordance', keyRequired: false } });
        }
        return invokeAffordance(affordance, body.input ?? body);
    });
}
