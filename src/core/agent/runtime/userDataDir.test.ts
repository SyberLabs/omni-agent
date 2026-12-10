// Default Chrome user-data-dir resolution per OS. No Playwright, no live CDP.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { importsOf } from '@/test/agent';
import { resetSeams, seams } from './types';
import { defaultUserDataDir, resolveExistingDefaultUserDataDir, type UserDataDirLookup } from './chrome';

afterEach(() => {
    resetSeams();
});

const MAC = { platform: 'darwin', home: '/Users/sam', env: {} } as const;
const LINUX = { platform: 'linux', home: '/home/sam', env: {} } as const;
const LINUX_CHROME = { platform: 'linux', env: {} } as const;

const CASES: Array<[UserDataDirLookup, string]> = [
    [MAC, '/Users/sam/Library/Application Support/Google Chrome'],
    [LINUX, '/home/sam/.config/google-chrome'],
    [{ ...LINUX, env: { XDG_CONFIG_HOME: '/home/sam/.xdg' } }, '/home/sam/.xdg/google-chrome']
];

// The mock-CDP and unit suites in this directory never fake the browser with Playwright.
it.each(['targets.test.ts', 'chromeProcesses.test.ts', 'ensure.test.ts', 'userDataDir.test.ts'])('%s does not import Playwright', (file) => {
    expect(importsOf(new URL(file, import.meta.url).href)).not.toMatch(/playwright/i);
});

describe('default Chrome user-data-dir', () => {
    it('returns the macOS / Linux Google Chrome profile path, honouring XDG_CONFIG_HOME', () => {
        for (const [lookup, expected] of CASES) expect(defaultUserDataDir(lookup)).toBe(expected);
    });

    it('returns no default profile when home is missing (CI / no user-data-dir)', () => {
        expect(defaultUserDataDir({ ...LINUX_CHROME, home: '' })).toBeNull();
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
        expect(resolveExistingDefaultUserDataDir({ env: {} })).toBeNull();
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
