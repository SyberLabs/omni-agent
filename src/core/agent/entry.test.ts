// Product entry: README + /surface, not create-next-app / Citadel. Does not import Playwright
// or CDP internals.

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/** File text with LF line ends: the README checks slice fixed windows, and CRLF would shift them. */
const read = (rel: string): string => fs.readFileSync(path.join(process.cwd(), rel), 'utf8').split('\r\n').join('\n');

const matchesAll = (text: string, patterns: RegExp[]): void => {
    for (const pattern of patterns) expect(text).toMatch(pattern);
};

describe('product entry is the agent surface', () => {
    it('README leads with the keyless agent surface, not create-next-app', () => {
        const readme = read('README.md');
        const lead = readme.slice(0, 900);
        matchesAll(lead, [/keyless agent surface/i, /\/api\/agent/, /\/surface/, /Chrome|CDP/i, /Playwright/, /test adapter/i]);
        expect(readme.indexOf('/surface')).toBeGreaterThan(-1);
        // This repo is the surface alone; nothing else may claim the lead.
        for (const word of ['create-next-app', 'bootstrapped', 'citadel', 'garden']) expect(lead.toLowerCase()).not.toContain(word);
    });

    it('/surface copy names the product and links discover', () => {
        const page = read('src/app/surface/page.tsx');
        const client = read('src/app/surface/SurfaceClient.tsx');
        matchesAll(client, [/this is the product/i, /no API key/i, /href=["']\/api\/agent["']/, /refs?/, /screenshot/i]);
        expect(page).toContain('LOOP_BUTTON_ID');
        expect(page).toContain('loop');
        expect(page).not.toMatch(/redirect\(['"]\/['"]\)/);
        expect(client).not.toMatch(/redirect\(['"]\/['"]\)/);
    });

    it('README documents runtime.ensure as the first-class how-to', () => {
        const readme = read('README.md');
        matchesAll(readme, [
            /^## Open a debuggable Chrome/m,
            /runtime\.ensure/,
            /npm run chrome:debug/,
            /do not need to remember|--remote-debugging-port for the agent/,
            /runtime\.attach/,
            /cdpUrl|port/,
            /does not quit/i,
            /runtime\.targets/,
            /tabs\.bind/,
            /targetId/,
            /unbind/i,
            /stays up/,
            /will not open a second Chrome/i,
            /if Chrome is quit|opens your Chrome/i,
            /your profile/i,
            /not a blank debug profile/i
        ]);
        expect(readme).not.toMatch(/^## Attach to an already-open Chrome/m);
        expect(readme.indexOf('## Open a debuggable Chrome')).toBeGreaterThan(-1);
        expect(readme.indexOf('Optional attach to an already-running browser')).toBe(-1);
    });

    it('/ leads to the surface, the only product here', () => {
        const home = read('src/app/page.tsx');
        expect(home).toContain('/surface');
        expect(home).not.toContain('CitadelApp');
    });
});
