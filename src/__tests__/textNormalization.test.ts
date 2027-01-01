import { describe, expect, test } from 'vitest';

import { processHtml } from './helpers/pasteConversion';
import { inertPasteOptions } from './helpers/pasteOptions';

describe('text normalization toggle', () => {
    test('does not normalize smart quotes when normalizeQuotes is false', async () => {
        const input = '<p>&#8220;Smart&#8221; and &#8216;quotes&#8217;</p>';
        const { body } = await processHtml(input, inertPasteOptions({ normalizeQuotes: false }));
        const html = body.innerHTML;

        // Curly quotes should remain when normalization is disabled
        expect(html).toContain('\u201CSmart\u201D');
        expect(html).toContain('\u2018quotes\u2019');

        // And they should NOT be converted to straight quotes
        expect(html).not.toContain('"Smart"');
        expect(html).not.toContain("'quotes'");
    });

    test('normalizes smart quotes when normalizeQuotes is true', async () => {
        const input = '<p>&#8220;Smart&#8221; and &#8216;quotes&#8217;</p>';
        const { body } = await processHtml(input, inertPasteOptions({ normalizeQuotes: true }));
        const html = body.innerHTML;

        // Curly quotes should be converted to straight quotes
        expect(html).toContain('"Smart"');
        expect(html).toContain("'quotes'");
        expect(/[\u201C\u201D\u2018\u2019]/.test(html)).toBe(false);
    });

    test('preserves literal entity text alongside real NBSP and smart quotes', async () => {
        const input = '<p>Use&nbsp;&amp;nbsp; or &amp;#8220; entities &#8220;here&#8221;</p>';
        const { body } = await processHtml(input, inertPasteOptions({ normalizeQuotes: true }));
        expect(body.textContent).toBe('Use &nbsp; or &#8220; entities "here"');
    });
});

describe('character normalization', () => {
    test.each([
        {
            name: 'normalizes non-breaking spaces to regular spaces',
            input: '<p>Hello\u00A0world&nbsp;test</p>',
            expected: 'Hello world test',
        },
        {
            name: 'normalizes thin/narrow spaces to regular spaces',
            input: '<p>Thin\u2009space\u200Ahair\u202Fnarrow\u2004three\u2005four\u2006six\u2007figure\u2008punct</p>',
            expected: 'Thin space hair narrow three four six figure punct',
        },
        {
            name: 'removes zero-width space and BOM characters',
            input: '<p>Zero\u200Bwidth\uFEFF\u2060word</p>',
            expected: 'Zerowidthword',
        },
        {
            name: 'preserves zero-width joiners in emoji sequences during normalization',
            input: '<p>\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u00A0\u{1F469}\u200D\u{1F4BB}</p>',
            expected: '\u{1F468}\u200D\u{1F469}\u200D\u{1F467} \u{1F469}\u200D\u{1F4BB}',
        },
        {
            name: 'preserves zero-width non-joiners in Persian text during normalization',
            input: '<p>\u200B\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645</p>',
            expected: '\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645',
        },
        {
            name: 'removes directional control characters',
            input: '<p>Text\u2066with\u202Acontrols\u202C\u200Eand\u200Fmore\u061C</p>',
            expected: 'Textwithcontrolsandmore',
        },
        {
            name: 'handles mixed character normalization',
            input: '<p>Mixed\u00A0nbsp\u2009thin\u200Bzero\u2066dir</p>',
            expected: 'Mixed nbsp thinzerodir',
        },
    ])('$name', async ({ input, expected }) => {
        const { body } = await processHtml(input, inertPasteOptions());
        expect(body.textContent).toBe(expected);
    });
});
