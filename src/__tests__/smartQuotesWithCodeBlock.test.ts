import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';

import { processHtml } from '../html/processHtml';
import { inertPasteOptions } from './helpers/pasteOptions';

describe('smart quote normalization around code', () => {
    test('normalizes quotes exposed when heading formatting is stripped', async () => {
        const { body } = await processHtml(
            '<h2>Using <code>“foo”</code></h2>',
            inertPasteOptions({ normalizeQuotes: true })
        );
        expect(body.querySelector('h2')?.textContent).toBe('Using "foo"');
    });

    test('normalizes curly quotes in top paragraph even when selection includes a big code block', async () => {
        const input = readFileSync(join(__dirname, 'clipboard_export.html'), 'utf8');
        const { body } = await processHtml(input, inertPasteOptions({ normalizeQuotes: true }));
        const html = body.innerHTML;

        // Expect the “Copy as HTML / Plain Text” phrase to be normalized to straight quotes.
        // We look for any occurrence of the phrase with straight quotes in the sanitized output.
        expect(html).toContain('"Copy as HTML / Plain Text"');

        // And ensure curly quotes no longer appear in that phrase.
        expect(/“Copy as HTML \/ Plain Text”/.test(html)).toBe(false);
    });
});
