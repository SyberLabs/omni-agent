// Default Chrome user-data-dir resolution per OS. No Playwright, no live CDP.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { importsOf } from '@/test/agent';
import { resetSeams, seams } from './seams';
import { defaultUserDataDirCandidates, resolveExistingDefaultUserDataDir, type UserDataDirLookup } from './userDataDir';

afterEach(() => {
    resetSeams();
});

const WIN = { platform: 'win32', home: 'C:\\Users\\sam' } as const;
const WIN_LOCAL = { ...WIN, env: { LOCALAPPDATA: 'C:\\Users\\sam\\AppData\\Local' } };
const MAC = { platform: 'darwin', home: '/Users/sam', env: {} } as const;
const LINUX = { platform: 'linux', home: '/home/sam', env: {} } as const;
const LINUX_CHROME = { platform: 'linux', env: {}, chromeBinary: '/usr/bin/google-chrome' } as const;

const CASES: Array<[UserDataDirLookup, string[]]> = [
    [{ ...WIN_LOCAL, chromeBinary: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' }, ['C:\\Users\\sam\\AppData\\Local\\Google\\Chrome\\User Data']],
    [{ ...WIN_LOCAL, chromeBinary: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' }, ['C:\\Users\\sam\\AppData\\Local\\Microsoft\\Edge\\User Data']],
    [{ ...MAC, chromeBinary: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' }, ['/Users/sam/Library/Application Support/Google Chrome']],
    [{ ...MAC, chromeBinary: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge' }, ['/Users/sam/Library/Application Support/Microsoft Edge']],
    [{ ...LINUX, chromeBinary: '/usr/bin/google-chrome' }, ['/home/sam/.config/google-chrome']],
    [{ ...LINUX, env: { XDG_CONFIG_HOME: '/home/sam/.xdg' }, chromeBinary: '/usr/bin/chromium' }, ['/home/sam/.xdg/chromium']],
    [{ ...LINUX, chromeBinary: '/usr/bin/microsoft-edge' }, ['/home/sam/.config/microsoft-edge']]
];

describe('default Chrome user-data-dir', () => {
    it('this file does not import Playwright', () => {
        expect(importsOf(import.meta.url)).not.toMatch(/playwright/i);
    });

    it('returns Windows / macOS / Linux real profile paths for Chrome, Chromium, and Edge', () => {
        for (const [lookup, expected] of CASES) expect(defaultUserDataDirCandidates(lookup)).toEqual(expected);
    });

    it('falls back to LOCALAPPDATA / XDG / home when env is thin, and lists chrome then chromium then edge', () => {
        expect(defaultUserDataDirCandidates({ ...WIN, env: {}, chromeBinary: null })).toEqual([
            'C:\\Users\\sam\\AppData\\Local\\Google\\Chrome\\User Data',
            'C:\\Users\\sam\\AppData\\Local\\Chromium\\User Data',
            'C:\\Users\\sam\\AppData\\Local\\Microsoft\\Edge\\User Data'
        ]);
        expect(defaultUserDataDirCandidates({ ...LINUX, chromeBinary: null })).toEqual([
            '/home/sam/.config/google-chrome',
            '/home/sam/.config/chromium',
            '/home/sam/.config/microsoft-edge'
        ]);
    });

    it('returns no default profile when home is missing (CI / no user-data-dir)', () => {
        expect(defaultUserDataDirCandidates({ ...LINUX_CHROME, home: '' })).toEqual([]);
        expect(resolveExistingDefaultUserDataDir({ ...LINUX_CHROME, home: '' })).toBeNull();
    });

    it('picks the first candidate that exists on disk', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-default-profile-'));
        // The lookup simulates platform 'linux', so it joins with '/' whatever the host is.
        fs.mkdirSync(path.join(root, 'google-chrome'));
        try {
            expect(resolveExistingDefaultUserDataDir({ ...LINUX_CHROME, home: root, env: { XDG_CONFIG_HOME: root } })).toBe(`${root}/google-chrome`);
            const missing = { home: path.join(root, 'no-such-home'), env: { XDG_CONFIG_HOME: path.join(root, 'no-such-xdg') } };
            expect(resolveExistingDefaultUserDataDir({ ...LINUX_CHROME, ...missing })).toBeNull();
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    it('implicit test lookup never opens the machine default profile', () => {
        expect(resolveExistingDefaultUserDataDir()).toBeNull();
        expect(resolveExistingDefaultUserDataDir({ chromeBinary: '/usr/bin/google-chrome' })).toBeNull();
    });

    it('test hook can force an existing default dir or force no default profile', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-hook-default-'));
        try {
            seams.defaultUserDataDir = dir;
            expect(resolveExistingDefaultUserDataDir()).toBe(dir);
            seams.defaultUserDataDir = false;
            expect(resolveExistingDefaultUserDataDir()).toBeNull();
            seams.defaultUserDataDir = path.join(dir, 'missing');
            expect(resolveExistingDefaultUserDataDir()).toBeNull();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
