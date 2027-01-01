import { describe, expect, test } from 'vitest';

import { normalizeAnchors } from '../html/post/anchors';
import { processHtml } from './helpers/pasteConversion';
import { inertPasteOptions } from './helpers/pasteOptions';

function normalizeAnchorHtml(html: string): HTMLAnchorElement {
    const document = new DOMParser().parseFromString(html, 'text/html');
    normalizeAnchors(document.body);

    const anchor = document.body.querySelector<HTMLAnchorElement>('a');
    expect(anchor).not.toBeNull();
    return anchor!;
}

describe('empty anchor cleanup', () => {
    // The suite asserts image anchors survive cleanup, so images are the one pass it opts into.
    const options = inertPasteOptions({ includeImages: true });

    test('removes anchors that only contain decorative svg content', async () => {
        const input = `
            <p>
                <a href="https://example.com" aria-label="Icon only">
                    <svg viewBox="0 0 10 10"><path d="M0 0h10v10H0z"/></svg>
                </a>
            </p>
        `;
        const { body } = await processHtml(input, options);
        expect(body.querySelector('a[href="https://example.com"]')).toBeNull();
    });

    test('preserves image anchors when images are included', async () => {
        const input = '<p><a href="https://example.com"><img src="https://example.com/test.png" alt="Example"></a></p>';
        const { body } = await processHtml(input, options);
        const anchor = body.querySelector('a[href="https://example.com"]');
        expect(anchor).not.toBeNull();
        expect(anchor!.querySelector('img')).not.toBeNull();
    });

    test.each([true, false])('keeps link text beside an image (includeImages: %s)', async (includeImages) => {
        const input =
            '<a href="https://example.com"><img src="https://example.com/test.png" alt="Example"><span>Article title</span></a>';
        const { body } = await processHtml(input, inertPasteOptions({ includeImages }));
        const anchor = body.querySelector('a[href="https://example.com"]');
        expect(anchor?.textContent).toBe('Article title');
        expect(anchor?.querySelectorAll('img')).toHaveLength(includeImages ? 1 : 0);
    });

    test('removes heading permalink anchors with visible glyphs', async () => {
        const input = `
            <h2 id="rate-limits">Rate Limits
                <a class="headerlink" href="#rate-limits" title="Permalink to this heading">¶</a>
            </h2>
        `;
        const { body } = await processHtml(input, options);
        const heading = body.querySelector('h2#rate-limits');
        expect(heading).not.toBeNull();
        expect(heading!.textContent).toContain('Rate Limits');
        expect(body.querySelector('a.headerlink')).toBeNull();
    });

    test('removes heading permalink anchors when href contains absolute URL fragment', async () => {
        const input = `
            <h2 id="quota">Quota Limits
                <a class="headerlink" href="https://example.com/docs#quota" title="Permalink to this heading">¶</a>
            </h2>
        `;
        const { body } = await processHtml(input, options);
        const heading = body.querySelector('h2#quota');
        expect(heading).not.toBeNull();
        expect(heading!.textContent).toContain('Quota Limits');
        expect(body.querySelector('a.headerlink')).toBeNull();
    });
});

describe('anchor line-breaking element normalization', () => {
    test('does not duplicate whitespace from a whitespace-only block', () => {
        const anchor = normalizeAnchorHtml(
            '<a href="https://example.com"><span>Before</span><div> </div><span>After</span></a>'
        );

        expect(anchor.innerHTML).toBe('<span>Before</span> <span>After</span>');
        expect(anchor.textContent).toBe('Before After');
    });

    test('adds boundaries around a block whose children have no text', () => {
        const anchor = normalizeAnchorHtml(
            '<a href="https://example.com"><span>Before</span><div><img src="https://example.com/test.png" alt="Example"></div><span>After</span></a>'
        );

        expect(anchor.innerHTML).toBe(
            '<span>Before</span> <img src="https://example.com/test.png" alt="Example"> <span>After</span>'
        );
    });

    test('does not add trailing whitespace when a block is the last child', () => {
        const anchor = normalizeAnchorHtml('<a href="https://example.com"><span>Before</span><div>After</div></a>');

        expect(anchor.innerHTML).toBe('<span>Before</span> After');
        expect(anchor.textContent).toBe('Before After');
    });
});
