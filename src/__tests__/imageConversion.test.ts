import { beforeEach, describe, expect, test, vi, type Mock } from 'vitest';

import { png, PNG_DATA_URL } from './helpers/imageBytes';
import { installJoplinResourceMocks } from './helpers/joplinMock';
import { convertHtmlToMarkdown, processHtml } from './helpers/pasteConversion';
import { pasteOptions } from './helpers/pasteOptions';

function buildHtml(images: string[]): string {
    return images.map((src) => `<img src="${src}" data-junk="x" alt="" width="10">`).join('');
}

describe('image resource conversion', () => {
    const options = pasteOptions({ convertImagesToResources: true });
    let dataPostMock: Mock;

    beforeEach(() => {
        dataPostMock = installJoplinResourceMocks().dataPost;
    });

    test('converts a single base64 image to a resource and sanitizes attributes', async () => {
        const html = buildHtml([PNG_DATA_URL]);
        const result = await processHtml(html, options);

        expect(result.resources.resourcesCreated).toBe(1);
        expect(result.resources.failed).toBe(0);
        expect(dataPostMock).toHaveBeenCalledTimes(1);
        // Resulting markup should have resource src and only whitelisted attributes
        const body = result.body;
        const outputHtml = body.innerHTML;
        expect(outputHtml).toContain('src=":/res-ok"');
        expect(outputHtml).not.toContain('data-junk');
    });

    test('downloads a remote image and replaces its URL with a resource ID', async () => {
        const response = new Response(Uint8Array.from(png()), { headers: { 'Content-Type': 'image/png' } });
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));

        const { body, resources } = await processHtml('<img src="https://example.com/image.png">', options);

        expect(resources).toEqual({ resourcesCreated: 1, failed: 0 });
        expect(dataPostMock).toHaveBeenCalledOnce();
        expect(body.querySelector('img')?.getAttribute('src')).toBe(':/res-ok');
    });

    test('unwraps an external image link after converting its image to a resource', async () => {
        const html = `<a href="https://example.com/original.png"><img src="${PNG_DATA_URL}" alt=""></a>`;
        const result = await processHtml(html, options);

        expect(result.resources.resourcesCreated).toBe(1);
        expect(result.body.querySelector('a')).toBeNull();
        const image = result.body.querySelector('img');
        expect(image?.getAttribute('src')).toBe(':/res-ok');
        expect(image?.hasAttribute('data-pam-converted')).toBe(false);
    });

    // Substack-style markup: the anchor wraps a <picture> whose <source> siblings describe the same
    // image. Exercised through the full pipeline because the wrapper <div> is already flattened by
    // the anchor normalization pass before the unwrap pass sees it.
    test('unwraps an external link around a converted picture image', async () => {
        const html =
            `<figure><a class="image-link" href="https://example.com/original.png" target="_blank">` +
            `<div class="image-inset"><picture>` +
            `<source type="image/webp" srcset="https://example.com/w_1456.webp 1456w">` +
            `<img src="${PNG_DATA_URL}" width="1456" height="816" alt="shot">` +
            `</picture></div></a></figure>`;
        const result = await processHtml(html, options);

        expect(result.resources.resourcesCreated).toBe(1);
        expect(result.body.querySelector('a')).toBeNull();
        expect(result.body.querySelector('picture')).toBeNull();
        const image = result.body.querySelector('img');
        expect(image?.getAttribute('src')).toBe(':/res-ok');
        expect(image?.getAttribute('alt')).toBe('shot');
        expect(image?.parentElement?.tagName.toLowerCase()).toBe('figure');
    });

    // The sanitizer strips the <svg> but leaves its empty wrapper beside the image.
    test.each([
        ['beside the image', (img: string, icon: string) => `${img}${icon}`],
        ['nested with the image', (img: string, icon: string) => `<span>${img}${icon}</span>`],
    ])('unwraps an external link with an empty icon wrapper %s', async (_, buildContent) => {
        const content = buildContent(`<img src="${PNG_DATA_URL}" alt="shot">`, '<span class="zoom"><svg></svg></span>');
        const result = await processHtml(`<a href="https://example.com/original.png">${content}</a>`, options);

        expect(result.body.querySelector('a')).toBeNull();
        expect(result.body.querySelector('img')?.getAttribute('src')).toBe(':/res-ok');
    });

    test.each(['/original.png', '//example.com/original.png', '#lightbox', 'mailto:someone@example.com'])(
        'unwraps a converted image linked to %s',
        async (href) => {
            const result = await processHtml(`<a href="${href}"><img src="${PNG_DATA_URL}" alt="shot"></a>`, options);

            expect(result.body.querySelector('a')).toBeNull();
            expect(result.body.querySelector('img')?.getAttribute('src')).toBe(':/res-ok');
        }
    );

    test('puts every converted image from a shared link on its own line, in order', async () => {
        const first = `<img src="${PNG_DATA_URL}" alt="first">`;
        const second = `<img src="${PNG_DATA_URL}" alt="second">`;
        const { markdown } = await convertHtmlToMarkdown(
            `<a href="https://example.com/gallery">${first}${second}</a>`,
            options
        );

        expect(markdown).toBe('![first](:/res-ok)\n\n![second](:/res-ok)');
    });

    const picture =
        '<picture><source type="image/webp" srcset="https://example.com/w_1456.webp 1456w">' +
        `<img src="${PNG_DATA_URL}" alt="shot"></picture>`;
    test.each([
        ['directly after the picture', `${picture}Read more`],
        ['nested beside the image', `<div><img src="${PNG_DATA_URL}" alt="shot"><span>Read more</span></div>`],
        ['in a figcaption', `<figure>${picture}<figcaption>Read more</figcaption></figure>`],
        ['before the image', `Read more ${picture}`],
    ])('moves the image to its own line before the link when its text appears %s', async (_, content) => {
        const { markdown } = await convertHtmlToMarkdown(
            `<a href="https://example.com/original.png">${content}</a>`,
            options
        );

        expect(markdown).toBe('![shot](:/res-ok)\n\n[Read more](https://example.com/original.png)');
    });

    const captionedLink = `<a href="https://example.com/"><img src="${PNG_DATA_URL}" alt="shot">Caption</a>`;
    test.each([
        [
            'surrounding text',
            `<p>Before ${captionedLink} after</p>`,
            'Before\n\n![shot](:/res-ok)\n\n[Caption](https://example.com/) after',
        ],
        [
            'inline formatting',
            `<p><strong><em>${captionedLink}</em></strong></p>`,
            '![shot](:/res-ok)\n\n***[Caption](https://example.com/)***',
        ],
        [
            'a span around preceding text',
            `<p><span>Before ${captionedLink}</span></p>`,
            'Before\n\n![shot](:/res-ok)\n\n[Caption](https://example.com/)',
        ],
        [
            'an underline around preceding text',
            `<p><u>Before ${captionedLink}</u></p>`,
            'Before\n\n![shot](:/res-ok)\n\n[Caption](https://example.com/)',
        ],
        [
            // Turndown would trim the paragraph break if the image stayed inside the span.
            'a span ending in whitespace',
            `<p>Before <span>${captionedLink} </span>after</p>`,
            'Before\n\n![shot](:/res-ok)\n\n[Caption](https://example.com/) after',
        ],
        [
            'formatting inside a span',
            `<p><span>Before <strong>${captionedLink}</strong></span></p>`,
            'Before\n\n![shot](:/res-ok)\n\n**[Caption](https://example.com/)**',
        ],
        [
            'a span inside formatting',
            `<p><strong><span>${captionedLink}</span></strong></p>`,
            '![shot](:/res-ok)\n\n**[Caption](https://example.com/)**',
        ],
        [
            // Without a blank line, the link would become part of the HTML block the <img> starts.
            'a sized image',
            captionedLink.replace('<img', '<img width="10"'),
            '<img src=":/res-ok" alt="shot" width="10">\n\n[Caption](https://example.com/)',
        ],
    ])('isolates an image moved out of a link with %s', async (_, html, expected) => {
        const { markdown } = await convertHtmlToMarkdown(html, options);

        expect(markdown).toBe(expected);
    });

    test('keeps an image that was the only link content inline', async () => {
        const link = `<a href="https://example.com/"><img src="${PNG_DATA_URL}" alt="icon"></a>`;
        const { markdown } = await convertHtmlToMarkdown(`<p>Before ${link} after</p>`, options);

        expect(markdown).toBe('Before ![icon](:/res-ok) after');
    });

    test('keeps an image that failed to convert linked when its sibling is moved out', async () => {
        const failing = '<img src="data:image/png;base64,AAAA" alt="bad">';
        const { markdown, resources } = await convertHtmlToMarkdown(
            `<a href="https://example.com/gallery"><img src="${PNG_DATA_URL}" alt="shot">${failing}</a>`,
            options
        );

        expect(resources).toEqual({ resourcesCreated: 1, failed: 1 });
        expect(markdown).toBe('![shot](:/res-ok)\n\n[![bad](data:image/png;base64,AAAA)](https://example.com/gallery)');
    });

    test('partial failure still converts earlier image and reports counts', async () => {
        dataPostMock
            .mockImplementationOnce(() => Promise.resolve({ id: 'resA' }))
            .mockImplementationOnce(() => Promise.reject(new Error('simulate failure')));
        const html = buildHtml([PNG_DATA_URL, PNG_DATA_URL]);
        const result = await processHtml(html, options);

        expect(result.resources.resourcesCreated).toBe(1);
        expect(result.resources.failed).toBe(1);
        expect(dataPostMock).toHaveBeenCalledTimes(2);
        // One image should reference resource; second should remain as original data URL (or possibly sanitized original)
        const body = result.body;
        expect(body.innerHTML).toContain('src=":/resA"');
    });
});
