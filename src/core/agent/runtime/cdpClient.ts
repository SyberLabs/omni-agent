// Thin CDP WebSocket client. No Playwright.

import { prop, str } from '../util';

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };

export class CdpClient {
    private seq = 0;
    private readonly pending = new Map<number, Pending>();
    private readonly waiters = new Map<string, Array<() => void>>();

    private constructor(private readonly ws: WebSocket) {
        ws.addEventListener('message', (event) => this.onMessage(String(event.data)));
        ws.addEventListener('close', () => {
            for (const item of this.pending.values()) {
                clearTimeout(item.timer);
                item.reject(new Error('CDP socket closed'));
            }
            this.pending.clear();
        });
    }

    static async connect(url: string): Promise<CdpClient> {
        if (typeof WebSocket === 'undefined') throw new Error('The Chrome/CDP runtime needs a global WebSocket');
        const ws = new WebSocket(url);
        await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('CDP connect timeout')), 15_000);
            ws.addEventListener('open', () => {
                clearTimeout(timer);
                resolve();
            });
            ws.addEventListener('error', () => {
                clearTimeout(timer);
                reject(new Error(`CDP connect failed: ${url}`));
            });
        });
        return new CdpClient(ws);
    }

    send(method: string, params?: Record<string, unknown>): Promise<unknown> {
        const id = ++this.seq;
        this.ws.send(JSON.stringify({ id, method, params }));
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`CDP timeout: ${method}`));
            }, 20_000);
            this.pending.set(id, { resolve, reject, timer });
        });
    }

    /** Resolves on the next `method` event, or rejects after `timeoutMs`. */
    once(method: string, timeoutMs: number): Promise<void> {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`CDP event timeout: ${method}`)), timeoutMs);
            const wake = (): void => {
                clearTimeout(timer);
                resolve();
            };
            this.waiters.set(method, [...(this.waiters.get(method) ?? []), wake]);
        });
    }

    close(): void {
        this.ws.close();
    }

    private onMessage(raw: string): void {
        let msg: unknown;
        try {
            msg = JSON.parse(raw);
        } catch {
            return;
        }
        if (!this.settle(msg)) this.wake(str(msg, 'method'));
    }

    /** Resolve the pending `send` this message answers; false if it answers none. */
    private settle(msg: unknown): boolean {
        const id = prop(msg, 'id');
        const pending = typeof id === 'number' ? this.pending.get(id) : undefined;
        if (!pending || typeof id !== 'number') return false;
        this.pending.delete(id);
        clearTimeout(pending.timer);
        const error = prop(msg, 'error');
        if (error === undefined) pending.resolve(prop(msg, 'result'));
        else pending.reject(new Error(str(error, 'message') || 'CDP error'));
        return true;
    }

    private wake(method: string): void {
        const waiters = this.waiters.get(method) ?? [];
        this.waiters.delete(method);
        for (const wake of waiters) wake();
    }
}
