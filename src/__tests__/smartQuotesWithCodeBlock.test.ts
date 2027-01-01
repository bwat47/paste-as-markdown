import { describe, expect, test } from 'vitest';

import { processHtml } from './helpers/pasteConversion';
import { inertPasteOptions } from './helpers/pasteOptions';

describe('smart quote normalization around code', () => {
    test('normalizes quotes exposed when heading formatting is stripped', async () => {
        const { body } = await processHtml(
            '<h2>Using <code>“foo”</code></h2>',
            inertPasteOptions({ normalizeQuotes: true })
        );
        expect(body.querySelector('h2')?.textContent).toBe('Using "foo"');
    });

    // Regression: ChatGPT nests <code> inside wrapper <div>s within <pre>. UI cleanup used to remove those
    // wrappers along with the code, and the resulting error left the whole paste unnormalized.
    test('keeps code nested in wrapper divs and still normalizes surrounding quotes', async () => {
        const { body } = await processHtml(
            '<p>A “quoted” phrase</p><pre><div><button>Copy</button></div><div><code>const s = “x”;</code></div></pre>',
            inertPasteOptions({ normalizeQuotes: true })
        );
        expect(body.innerHTML).toBe('<p>A "quoted" phrase</p><pre><code>const s = “x”;</code></pre>');
    });
});
