import { describe, expect, it } from 'vitest';
import { rejection } from '@/test/agent';
import { resolveAttachHttp } from './attach';
import type { Input } from '../util';

const attachError = (input: Input): Promise<string> => rejection(Promise.resolve().then(() => resolveAttachHttp(input)), 400);

describe('resolveAttachHttp', () => {
    it('accepts cdpUrl or localhost port', () => {
        expect(resolveAttachHttp({ cdpUrl: 'http://127.0.0.1:9222/' })).toBe('http://127.0.0.1:9222');
        expect(resolveAttachHttp({ port: 9222 })).toBe('http://127.0.0.1:9222');
        expect(resolveAttachHttp({ port: '9333' })).toBe('http://127.0.0.1:9333');
    });

    it('rejects missing or invalid input', async () => {
        await attachError({});
        await attachError({ cdpUrl: 'not-a-url' });
        await attachError({ port: 0 });
    });
});
