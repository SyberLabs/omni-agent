// Is an everyday Google Chrome running that is not ours? runtime.ensure then fails closed
// instead of launching a second Chrome on the same profile. Never kills Chrome. Linux reads
// /proc, macOS runs ps; anywhere the list cannot be read (Windows) counts as "running".

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { seams } from './seams';
import type { ChromeProcess } from './types';

export type EverydayChromeOptions = { excludePids?: number[]; debugProfile?: string };

const BROWSER_NAMES = new Set(['chrome', 'google-chrome', 'google-chrome-stable', 'google-chrome-beta', 'google-chrome-unstable', 'google-chrome-dev']);

const basename = (file: string): string => file.split('/').pop() ?? '';

const firstToken = (command: string): string => command.trim().split(/\s+/, 1)[0] ?? '';

function isBrowserName(raw: string): boolean {
    const name = basename(raw).trim().toLowerCase();
    return BROWSER_NAMES.has(name) || name === 'google chrome';
}

const isPlaywright = (hay: string): boolean =>
    /ms-playwright|playwright-core|(^|\/)playwright($|\/|-)/.test(hay.toLowerCase());

const isHelper = (proc: ChromeProcess): boolean =>
    /(^|\s)--type=/.test(proc.command) || /helper|crashpad|headless[_-]?shell/i.test(proc.name);

const usesProfile = (command: string, profile: string | undefined): boolean =>
    profile !== undefined && profile !== '' && command.includes(profile);

export function isEverydayChromeProcess(proc: ChromeProcess, options: EverydayChromeOptions = {}): boolean {
    if (options.excludePids?.includes(proc.pid) === true) return false;
    if (isPlaywright(`${proc.name} ${proc.command}`) || isHelper(proc)) return false;
    if (usesProfile(proc.command, options.debugProfile)) return false;
    return isBrowserName(proc.name) || isBrowserName(firstToken(proc.command));
}

const row = (pid: number, name: string, command: string): ChromeProcess[] =>
    name !== '' && Number.isInteger(pid) && pid > 0 ? [{ pid, name, command }] : [];

export function parsePsPidArgs(text: string): ChromeProcess[] {
    return text.split(/\r?\n/).flatMap((line) => {
        const match = /^\s*(\d+)\s+(.*)$/.exec(line);
        const command = match?.[2]?.trim() ?? '';
        return row(Number(match?.[1]), basename(firstToken(command)), command);
    });
}

const run = (command: string): string =>
    execSync(command, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 4000 });

function listProc(): ChromeProcess[] | null {
    let entries: string[];
    try {
        entries = fs.readdirSync('/proc').filter((entry) => /^\d+$/.test(entry));
    } catch {
        return null;
    }
    return entries.flatMap((pid) => {
        try {
            const name = fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
            const command = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ').trim();
            return row(Number(pid), name, command || name);
        } catch {
            return [];
        }
    });
}

function listPs(): ChromeProcess[] {
    for (const command of ['ps -axo pid=,args=', 'ps -eo pid=,args=']) {
        try {
            return parsePsPidArgs(run(command));
        } catch {
            // try the other flag spelling
        }
    }
    throw new Error('Cannot list Chrome processes');
}

export function listOsProcesses(): ChromeProcess[] {
    if (seams.listProcesses) return seams.listProcesses();
    return (process.platform === 'linux' ? listProc() : null) ?? listPs();
}

export function hasEverydayChrome(options: EverydayChromeOptions = {}): boolean {
    if (seams.everydayChrome !== undefined) return seams.everydayChrome;
    try {
        return listOsProcesses().some((proc) => isEverydayChromeProcess(proc, options));
    } catch {
        return true; // fail closed: if we cannot tell, do not launch a second Chrome
    }
}
