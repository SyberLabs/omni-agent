// Shared route plumbing: guard, parse the JSON body, answer with a HandlerResult.

import { NextResponse } from 'next/server';
import { guardAgentRequest } from './guard';
import type { HandlerResult } from './types';
import { errorMessage, record, type Input } from './util';

export type TabContext = { params: Promise<{ id: string }> };

export const respond = (result: HandlerResult): Response => NextResponse.json(result.body, { status: result.status });

async function readBody(request: Request): Promise<Input> {
    const text = await request.text();
    if (text.trim() === '') return {};
    try {
        return record(JSON.parse(text));
    } catch {
        throw new Error('Invalid JSON body');
    }
}

export async function handle(request: Request, run: (body: Input) => Promise<HandlerResult>): Promise<Response> {
    const blocked = guardAgentRequest(request);
    if (blocked) return respond(blocked);
    try {
        return respond(await run(await readBody(request)));
    } catch (error) {
        return respond({ status: 400, body: { error: errorMessage(error, 'Invalid request'), keyRequired: false } });
    }
}
