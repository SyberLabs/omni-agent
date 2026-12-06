'use client';

// The human view of the surface: live tabs and named affordances. No API key.

import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import Image from 'next/image';
import type { Actionable, Affordance, AgentTab } from '@/core/agent/types';

type Surface = { affordances: Affordance[]; keyRequired: boolean; tabs: AgentTab[] };
type Act = (tabId: string, affordance: string, input: Record<string, string>) => void;

const FIXTURE = '/agent-fixture.html';
const BUTTON = 'rounded border border-[var(--citadel-border)] hover:border-[var(--citadel-primary)] disabled:opacity-50';
const FIELD = 'bg-[var(--citadel-elevated)] border border-[var(--citadel-border)] rounded-md';
const CARD = 'rounded-lg border border-[var(--citadel-border)] bg-[var(--citadel-surface)]';

/** Call the surface; a non-2xx answer throws its `error`. */
async function call(path: string, init?: RequestInit): Promise<unknown> {
    const res = await fetch(path, init);
    const body: unknown = await res.json();
    if (!res.ok) {
        const error = typeof body === 'object' && body !== null && 'error' in body ? String(body.error) : '';
        throw new Error(error || `${path} failed`);
    }
    return body;
}

const post = (path: string, body: unknown): Promise<unknown> =>
    call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

async function loadSurface(): Promise<Surface> {
    const [discovery, listed] = await Promise.all([call('/api/agent'), call('/api/agent/tabs')]);
    const field = (value: unknown, key: string): unknown =>
        typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
    const affordances: unknown = field(discovery, 'affordances');
    const tabs: unknown = field(listed, 'tabs');
    return {
        affordances: Array.isArray(affordances) ? affordances : [],
        keyRequired: field(discovery, 'keyRequired') !== false,
        tabs: Array.isArray(tabs) ? tabs : []
    };
}

function Header({ keyless }: { keyless: boolean }): ReactElement {
    return (
        <header className="border-b border-[var(--citadel-border)] px-6 py-4 flex items-start justify-between gap-6">
            <div>
                <p className="text-[10px] uppercase tracking-[0.2em] text-[var(--text-muted)]">OmniOS · product</p>
                <h1 className="text-xl font-semibold mt-1">Keyless agent surface</h1>
                <p className="text-sm text-[var(--text-secondary)] mt-2 max-w-2xl">
                    This is the product: local tabs, action refs, and a PNG screenshot. An agent or a human
                    can create, read, act, and dispose. No API key.
                </p>
                <p className="text-xs text-[var(--truth-green)] mt-2">
                    Contract:{' '}
                    <a href="/api/agent" className="underline hover:text-[var(--text-primary)]">
                        GET /api/agent
                    </a>
                    {keyless ? ' · keyRequired: false' : ''}.
                </p>
            </div>
        </header>
    );
}

function AffordanceList({ affordances }: { affordances: Affordance[] }): ReactElement {
    return (
        <section>
            <h2 className="text-sm font-medium mb-3">Affordances</h2>
            <ul className="space-y-2">
                {affordances.map((affordance) => (
                    <li key={affordance.id} className={`${CARD} px-3 py-2`}>
                        <div className="flex items-baseline justify-between gap-3">
                            <code className="text-xs text-[var(--citadel-secondary)]">{affordance.id}</code>
                            <span className="text-[10px] uppercase tracking-wide text-[var(--text-muted)]">
                                {affordance.method} {affordance.path}
                            </span>
                        </div>
                        <p className="text-sm text-[var(--text-secondary)] mt-1">{affordance.description}</p>
                        <p className="text-[11px] text-[var(--text-muted)] mt-1">
                            mutates: {affordance.mutates.length > 0 ? affordance.mutates.join(', ') : 'none'}
                        </p>
                    </li>
                ))}
            </ul>
        </section>
    );
}

function ActionRow({ tabId, action, busy, act }: { tabId: string; action: Actionable; busy: boolean; act: Act }): ReactElement {
    const [text, setText] = useState('');
    const typing = action.actions.includes('type');
    return (
        <li className="flex flex-wrap items-center gap-2 text-[11px] bg-[var(--citadel-elevated)] rounded-md px-2 py-1.5">
            <code className="text-[var(--citadel-secondary)]">{action.ref}</code>
            <span className="text-[var(--text-muted)]">{action.role}</span>
            <span className="text-[var(--text-primary)] truncate">{action.name}</span>
            {typing && (
                <input
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="text"
                    className="ml-auto w-28 bg-[var(--citadel-void)] border border-[var(--citadel-border)] rounded px-1 py-0.5"
                />
            )}
            <button
                type="button"
                disabled={busy}
                onClick={() => act(tabId, typing ? 'tab.type' : 'tab.click', typing ? { ref: action.ref, text } : { ref: action.ref })}
                className={`${typing ? '' : 'ml-auto '}px-2 py-0.5 ${BUTTON}`}
            >
                {typing ? 'Type' : 'Click'}
            </button>
        </li>
    );
}

function TabCard({ tab, busy, act, dispose }: { tab: AgentTab; busy: boolean; act: Act; dispose: (id: string) => void }): ReactElement {
    const [url, setUrl] = useState(tab.url);
    return (
        <li className={`${CARD} p-3`}>
            <div className="flex items-start justify-between gap-3">
                <div>
                    <p className="text-sm font-medium">{tab.title || '(untitled page)'}</p>
                    <code className="text-[10px] text-[var(--text-muted)]">{tab.id}</code>
                    <p className="text-xs text-[var(--citadel-secondary)] mt-1 break-all">{tab.url}</p>
                </div>
                <button type="button" disabled={busy} onClick={() => dispose(tab.id)} className="text-[11px] text-[var(--truth-red)] hover:underline disabled:opacity-50">
                    Dispose
                </button>
            </div>
            <Image src={tab.screenshot} alt={tab.title || 'Tab screenshot'} width={1280} height={720} unoptimized className={`mt-2 w-full h-auto ${FIELD}`} />
            <pre className={`mt-2 whitespace-pre-wrap text-xs text-[var(--text-secondary)] px-2 py-2 max-h-40 overflow-auto ${FIELD}`}>
                {tab.text || '(no visible text)'}
            </pre>
            <ul className="mt-2 space-y-1">
                {tab.actions.map((action) => (
                    <ActionRow key={action.ref} tabId={tab.id} action={action} busy={busy} act={act} />
                ))}
            </ul>
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Navigate to URL" className={`mt-2 w-full px-2 py-1.5 text-sm ${FIELD}`} />
            <button type="button" disabled={busy || url === ''} onClick={() => act(tab.id, 'tab.navigate', { url })} className={`mt-2 px-2 py-1 text-[11px] ${BUTTON}`}>
                Navigate
            </button>
        </li>
    );
}

function OpenForm({ busy, open }: { busy: boolean; open: (url: string) => void }): ReactElement {
    const [url, setUrl] = useState(FIXTURE);
    const submit = (event: FormEvent): void => {
        event.preventDefault();
        const target = url.trim();
        open(target.startsWith('/') ? `${window.location.origin}${target}` : target);
    };
    return (
        <form onSubmit={submit} className="flex flex-col gap-2 mb-4">
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://… or /agent-fixture.html" className={`px-3 py-2 text-sm ${FIELD}`} />
            <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={busy || url.trim() === ''} className="px-3 py-1.5 text-xs rounded-md bg-[var(--citadel-primary)] text-white disabled:opacity-50">
                    Open URL
                </button>
                <button type="button" disabled={busy} onClick={() => setUrl(FIXTURE)} className="px-3 py-1.5 text-xs rounded-md border border-[var(--citadel-border)]">
                    Use local fixture
                </button>
            </div>
        </form>
    );
}

export default function SurfaceClient(): ReactElement {
    const [surface, setSurface] = useState<Surface>({ affordances: [], keyRequired: true, tabs: [] });
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const failed = (err: unknown): void => setError(err instanceof Error ? err.message : 'Request failed');

    useEffect(() => {
        loadSurface().then(setSurface, failed);
    }, []);

    const run = (task: () => Promise<unknown>): void => {
        setBusy(true);
        setError(null);
        task()
            .then(loadSurface)
            .then(setSurface, failed)
            .finally(() => setBusy(false));
    };
    const act: Act = (tabId, affordance, input) => run(() => post(`/api/agent/tabs/${tabId}/act`, { affordance, input }));
    const dispose = (tabId: string): void => run(() => call(`/api/agent/tabs/${tabId}`, { method: 'DELETE' }));

    return (
        <div className="min-h-screen bg-[var(--citadel-void)] text-[var(--text-primary)]">
            <Header keyless={!surface.keyRequired} />
            {error !== null && (
                <div className="mx-6 mt-4 text-sm text-[var(--truth-red)] border border-[var(--truth-red)]/40 rounded-md px-3 py-2">{error}</div>
            )}
            <main className="grid gap-8 lg:grid-cols-2 px-6 py-6">
                <AffordanceList affordances={surface.affordances} />
                <section>
                    <h2 className="text-sm font-medium mb-3">Live tabs</h2>
                    <OpenForm busy={busy} open={(url) => run(() => post('/api/agent/tabs', { url }))} />
                    {surface.tabs.length === 0 ? (
                        <p className="text-sm text-[var(--text-muted)]">No live pages yet. Open a URL or POST /api/agent/tabs.</p>
                    ) : (
                        <ul className="space-y-3">
                            {surface.tabs.map((tab) => (
                                <TabCard key={`${tab.id}:${tab.url}`} tab={tab} busy={busy} act={act} dispose={dispose} />
                            ))}
                        </ul>
                    )}
                </section>
            </main>
        </div>
    );
}
