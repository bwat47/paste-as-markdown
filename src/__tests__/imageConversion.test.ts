import { beforeEach, describe, expect, test, vi, type Mock } from 'vitest';

import { png, PNG_DATA_URL } from './helpers/imageBytes';
import { installJoplinResourceMocks } from './helpers/joplinMock';
import { processHtml } from './helpers/pasteConversion';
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

    test('keeps the external link when the anchor holds several images', async () => {
        const img = `<img src="${PNG_DATA_URL}" alt="shot">`;
        const result = await processHtml(`<a href="https://example.com/gallery">${img}${img}</a>`, options);

        expect(result.body.querySelectorAll('a img')).toHaveLength(2);
    });

    const picture =
        '<picture><source type="image/webp" srcset="https://example.com/w_1456.webp 1456w">' +
        `<img src="${PNG_DATA_URL}" alt="shot"></picture>`;
    test.each([
        ['directly after the picture', `${picture}Read more`],
        ['nested beside the image', `<div><img src="${PNG_DATA_URL}" alt="shot"><span>Read more</span></div>`],
    ])('keeps the external link when a caption appears %s', async (_, content) => {
        const result = await processHtml(`<a href="https://example.com/original.png">${content}</a>`, options);

        expect(result.resources.resourcesCreated).toBe(1);
        const anchor = result.body.querySelector('a');
        expect(anchor).not.toBeNull();
        expect(anchor?.textContent).toContain('Read more');
        expect(anchor?.querySelector('img')?.getAttribute('src')).toBe(':/res-ok');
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
