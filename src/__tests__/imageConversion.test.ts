import { beforeEach, describe, expect, test, vi, type Mock } from 'vitest';

import { processHtml } from '../html/processHtml';
import { pasteOptions } from './helpers/pasteOptions';

// 1x1 transparent PNG
const ONE_BY_ONE_PNG_BASE64 =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==';

function buildHtml(images: string[]): string {
    return images.map((src) => `<img src="${src}" data-junk="x" alt="" width="10">`).join('');
}

type JoplinMock = {
    plugins: { dataDir: Mock };
    require: Mock;
    data: { post: Mock };
};
declare const global: typeof globalThis & { joplin: JoplinMock };

describe('image resource conversion', () => {
    const options = pasteOptions({ convertImagesToResources: true });
    let dataPostMock: Mock;
    let fsExtraMock: { writeFileSync: Mock; existsSync: Mock; unlink: Mock };

    beforeEach(() => {
        dataPostMock = vi.fn();
        fsExtraMock = {
            writeFileSync: vi.fn(),
            existsSync: vi.fn().mockReturnValue(true),
            unlink: vi.fn((...args: unknown[]) => {
                const cb = args[1] as ((err?: Error | null) => void) | undefined;
                cb?.(null);
            }),
        };
        (global as unknown as Record<string, unknown>).joplin = {
            plugins: {
                dataDir: vi.fn(() => Promise.resolve('/tmp')),
            },
            require: vi.fn((mod: string) => {
                if (mod === 'fs-extra') return fsExtraMock;
                throw new Error('module not mocked: ' + mod);
            }),
            data: {
                post: dataPostMock,
            },
        };
    });

    test('converts a single base64 image to a resource and sanitizes attributes', async () => {
        dataPostMock.mockImplementation(() => Promise.resolve({ id: 'res1' }));
        const html = buildHtml([ONE_BY_ONE_PNG_BASE64]);
        const result = await processHtml(html, options);

        expect(result.resources.resourcesCreated).toBe(1);
        expect(result.resources.attempted).toBe(1);
        expect(result.resources.failed).toBe(0);
        expect(dataPostMock).toHaveBeenCalledTimes(1);
        // Resulting markup should have resource src and only whitelisted attributes
        const body = result.body;
        const outputHtml = body.innerHTML;
        expect(outputHtml).toContain('src=":/res1"');
        expect(outputHtml).not.toContain('data-junk');
    });

    test('unwraps an external image link after converting its image to a resource', async () => {
        dataPostMock.mockResolvedValue({ id: 'res1' });
        const html = `<a href="https://example.com/original.png"><img src="${ONE_BY_ONE_PNG_BASE64}" alt=""></a>`;
        const result = await processHtml(html, options);

        expect(result.resources.resourcesCreated).toBe(1);
        expect(result.body.querySelector('a')).toBeNull();
        const image = result.body.querySelector('img');
        expect(image?.getAttribute('src')).toBe(':/res1');
        expect(image?.hasAttribute('data-pam-converted')).toBe(false);
    });

    // Substack-style markup: the anchor wraps a <picture> whose <source> siblings describe the same
    // image. Exercised through the full pipeline because the wrapper <div> is already flattened by
    // the anchor normalization pass before the unwrap pass sees it.
    test('unwraps an external link around a converted picture image', async () => {
        dataPostMock.mockResolvedValue({ id: 'res1' });
        const html =
            `<figure><a class="image-link" href="https://example.com/original.png" target="_blank">` +
            `<div class="image-inset"><picture>` +
            `<source type="image/webp" srcset="https://example.com/w_1456.webp 1456w">` +
            `<img src="${ONE_BY_ONE_PNG_BASE64}" width="1456" height="816" alt="shot">` +
            `</picture></div></a></figure>`;
        const result = await processHtml(html, options);

        expect(result.resources.resourcesCreated).toBe(1);
        expect(result.body.querySelector('a')).toBeNull();
        expect(result.body.querySelector('picture')).toBeNull();
        const image = result.body.querySelector('img');
        expect(image?.getAttribute('src')).toBe(':/res1');
        expect(image?.getAttribute('alt')).toBe('shot');
        expect(image?.parentElement?.tagName.toLowerCase()).toBe('figure');
    });

    // The sanitizer strips the <svg> but leaves its empty wrapper beside the image.
    test.each([
        ['beside the image', (img: string, icon: string) => `${img}${icon}`],
        ['nested with the image', (img: string, icon: string) => `<span>${img}${icon}</span>`],
    ])('unwraps an external link with an empty icon wrapper %s', async (_, buildContent) => {
        dataPostMock.mockResolvedValue({ id: 'res1' });
        const content = buildContent(
            `<img src="${ONE_BY_ONE_PNG_BASE64}" alt="shot">`,
            '<span class="zoom"><svg></svg></span>'
        );
        const result = await processHtml(`<a href="https://example.com/original.png">${content}</a>`, options);

        expect(result.body.querySelector('a')).toBeNull();
        expect(result.body.querySelector('img')?.getAttribute('src')).toBe(':/res1');
    });

    test('keeps the external link when the anchor holds several images', async () => {
        dataPostMock.mockResolvedValue({ id: 'res1' });
        const img = `<img src="${ONE_BY_ONE_PNG_BASE64}" alt="shot">`;
        const result = await processHtml(`<a href="https://example.com/gallery">${img}${img}</a>`, options);

        expect(result.body.querySelectorAll('a img')).toHaveLength(2);
    });

    test('keeps the external link when the anchor holds content beyond the picture', async () => {
        dataPostMock.mockResolvedValue({ id: 'res1' });
        const html =
            `<a href="https://example.com/original.png"><picture>` +
            `<source type="image/webp" srcset="https://example.com/w_1456.webp 1456w">` +
            `<img src="${ONE_BY_ONE_PNG_BASE64}" alt="shot">` +
            `</picture>Read more</a>`;
        const result = await processHtml(html, options);

        expect(result.resources.resourcesCreated).toBe(1);
        const anchor = result.body.querySelector('a');
        expect(anchor).not.toBeNull();
        expect(anchor?.textContent).toContain('Read more');
        expect(anchor?.querySelector('img')?.getAttribute('src')).toBe(':/res1');
    });

    test('partial failure still converts earlier image and reports counts', async () => {
        dataPostMock
            .mockImplementationOnce(() => Promise.resolve({ id: 'resA' }))
            .mockImplementationOnce(() => Promise.reject(new Error('simulate failure')));
        const html = buildHtml([ONE_BY_ONE_PNG_BASE64, ONE_BY_ONE_PNG_BASE64]);
        const result = await processHtml(html, options);

        expect(result.resources.resourcesCreated).toBe(1);
        expect(result.resources.attempted).toBe(2);
        expect(result.resources.failed).toBe(1);
        expect(dataPostMock).toHaveBeenCalledTimes(2);
        // One image should reference resource; second should remain as original data URL (or possibly sanitized original)
        const body = result.body;
        expect(body.innerHTML).toContain('src=":/resA"');
    });
});
