import type { ReactElement } from 'react';
import { LOOP_BUTTON_ID, LOOP_BUTTON_NAME, LOOP_IDLE, LOOP_READY, LOOP_STATE_ID } from '@/core/agent/surfaceLoop';
import SurfaceClient from './SurfaceClient';

export const dynamic = 'force-dynamic';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function SurfacePage({ searchParams }: Props): Promise<ReactElement> {
    const { loop } = await searchParams;
    const ready = (Array.isArray(loop) ? loop[0] : loop) === 'ready';
    const control =
        `<p id="${LOOP_STATE_ID}">${ready ? LOOP_READY : LOOP_IDLE}</p>` +
        `<button id="${LOOP_BUTTON_ID}" type="button" onclick="window.location='/surface?loop=ready'">${LOOP_BUTTON_NAME}</button>`;
    return (
        <>
            <div
                className="border-b border-[var(--citadel-border)] px-6 py-2 text-xs text-[var(--text-secondary)] flex items-center gap-3"
                dangerouslySetInnerHTML={{ __html: control }}
            />
            <SurfaceClient />
        </>
    );
}
