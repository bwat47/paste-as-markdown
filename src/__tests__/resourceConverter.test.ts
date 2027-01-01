import * as path from 'path';
import { afterEach, assert, beforeEach, describe, expect, test, vi } from 'vitest';

import { convertImagesToResources } from '../resources/resourceConverter';
import { apng, jpeg, png, PNG_DATA_URL, pngExceeding, tiff, toDataUrl } from './helpers/imageBytes';
import { installJoplinResourceMocks, type ResourceMocks } from './helpers/joplinMock';

const TEST_MAX_IMAGE_BYTES = 64;
const TEST_DOWNLOAD_TIMEOUT_MS = 50;
const TEST_CHUNK_BYTES = 5;
// Local time, so the expected fallback stem does not depend on the test machine's time zone
const PASTED_AT = new Date(2026, 9, 3, 14, 30, 25);
const FALLBACK_STEM = 'pasted-2026-10-03-143025';

// Helper to build a DOM body from HTML string
function makeBody(html: string): HTMLElement {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    return doc.body;
}

/** Remote response advertising `contentLength` and streaming `bytes` (a small PNG by default) as a single chunk. */
function mockRemoteResponse(contentLength: number, contentType = 'image/png', bytes: Uint8Array = png()) {
    const headers = { 'Content-Type': contentType, 'Content-Length': String(contentLength) };
    return vi.fn(() => Promise.resolve(new Response(Uint8Array.from(bytes), { headers })));
}

/** Stream reader `read` spy yielding `bytes` in `TEST_CHUNK_BYTES` chunks. */
function chunkedRead(bytes: Uint8Array) {
    let offset = 0;
    return vi.fn(() => {
        if (offset >= bytes.length) return Promise.resolve({ done: true });
        const value = bytes.subarray(offset, offset + TEST_CHUNK_BYTES);
        offset += value.length;
        return Promise.resolve({ done: false, value });
    });
}

/** Remote response streaming `bytes` in small chunks, splitting signatures to exercise detection after merging. */
function mockChunkedResponse(contentType: string | null, bytes: Uint8Array, read = chunkedRead(bytes)) {
    return vi.fn(() =>
        Promise.resolve({
            ok: true,
            headers: {
                get: (h: string) => (h.toLowerCase() === 'content-type' ? contentType : null),
            },
            body: { getReader: () => ({ read }) },
        })
    );
}

/** Promise that never resolves and rejects only when `signal` aborts. */
function rejectOnAbort(signal: AbortSignal | undefined): Promise<never> {
    return new Promise((_resolve, reject) => {
        if (signal?.aborted) {
            reject(new Error('abort'));
            return;
        }
        signal?.addEventListener('abort', () => reject(new Error('abort')));
    });
}

const SVG_BYTES = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
const WEBP_BYTES = Buffer.from('RIFF\x14\x00\x00\x00WEBPVP8 ');
const AVIF_BYTES = Buffer.from('\x00\x00\x00\x14ftypavif\x00\x00\x00\x00mif1');

let joplinMocks: ResourceMocks;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(PASTED_AT);
    joplinMocks = installJoplinResourceMocks();
    vi.stubGlobal('fetch', undefined);
});

afterEach(() => {
    vi.useRealTimers();
});

describe('resourceConverter edge cases', () => {
    const OCTET_STREAM = 'Application/Octet-Stream; charset=binary';
    test.each([
        { label: 'octet-stream WebP', contentType: OCTET_STREAM, bytes: WEBP_BYTES, ext: 'webp' },
        {
            label: 'binary/octet-stream WebP',
            contentType: 'binary/octet-stream',
            bytes: WEBP_BYTES,
            ext: 'webp',
        },
        {
            label: 'octet-stream AVIF',
            contentType: OCTET_STREAM,
            bytes: AVIF_BYTES,
            ext: 'avif',
        },
        { label: 'untyped WebP', contentType: null, bytes: WEBP_BYTES, ext: 'webp' },
    ])('validates $label download by signature', async ({ contentType, bytes, ext }) => {
        vi.stubGlobal('fetch', mockChunkedResponse(contentType, bytes));
        const body = makeBody('<img src="https://example.com/image.jpg" alt="">');
        const result = await convertImagesToResources(body);
        expect(result).toEqual({ resourcesCreated: 1, failed: 0 });
        expect(joplinMocks.dataPost).toHaveBeenCalledWith(
            ['resources'],
            null,
            { title: `image.${ext}`, mime: `image/${ext}` },
            [{ path: expect.stringMatching(new RegExp(`\\.${ext}$`)) }]
        );
        expect(joplinMocks.writeFileSync.mock.calls[0]?.[1]).toEqual(Uint8Array.from(bytes));
        expect(body.querySelector('img')?.getAttribute('src')).toBe(':/res-ok');
    });

    test.each([
        { label: 'octet-stream HTML', contentType: OCTET_STREAM, content: '<html>not an image</html>' },
        { label: 'octet-stream SVG', contentType: OCTET_STREAM, content: '<svg></svg>' },
        { label: 'empty octet-stream', contentType: OCTET_STREAM, content: '' },
        { label: 'untyped HTML', contentType: null, content: '<html>not an image</html>' },
    ])('rejects $label download by signature', async ({ contentType, content }) => {
        vi.stubGlobal('fetch', mockChunkedResponse(contentType, Buffer.from(content)));
        const body = makeBody('<img src="https://example.com/image.jpg" alt="">');
        const result = await convertImagesToResources(body);
        expect(result).toEqual({ resourcesCreated: 0, failed: 1 });
        expect(joplinMocks.writeFileSync).not.toHaveBeenCalled();
        expect(joplinMocks.dataPost).not.toHaveBeenCalled();
        expect(body.querySelector('img')?.getAttribute('src')).toBe('https://example.com/image.jpg');
    });

    test.each([null, {}, { id: 123 }])(
        'rejects an invalid resource response %j and cleans up the temp file',
        async (response) => {
            joplinMocks.dataPost.mockResolvedValue(response);
            const body = makeBody('<img src="' + PNG_DATA_URL + '">');
            const result = await convertImagesToResources(body);
            expect(result).toEqual({ resourcesCreated: 0, failed: 1 });
            expect(body.querySelector('img')?.getAttribute('src')).toBe(PNG_DATA_URL);
            expect(joplinMocks.unlink).toHaveBeenCalledOnce();
        }
    );

    test('fs-extra unavailable -> graceful skip', async () => {
        installJoplinResourceMocks({ fsAvailable: false });
        const body = makeBody(`<img src="${PNG_DATA_URL}" alt="">`);
        const result = await convertImagesToResources(body);
        expect(result).toEqual({ resourcesCreated: 0, failed: 0 });
        // src unchanged
        expect(body.querySelector('img')!.getAttribute('src')).toBe(PNG_DATA_URL);
    });

    // Malformed encodings of GIF bytes ("R0lGODlh" = "GIF89a", "R0lGODlhIQ==" = "GIF89a!"). Buffer's lenient
    // decoder would still yield a valid GIF from each, so only base64 validation can reject them.
    test.each([
        { label: 'invalid character', b64: 'R0lGOD@lhIQ=' },
        { label: 'data length % 4 == 1', b64: 'R0lGODlhA' },
        { label: 'padding in the middle', b64: 'R0lGODlhIQ==QQ==' },
        { label: 'padding on a non-multiple-of-4 length', b64: 'R0lGODlhIQ=' },
        { label: 'excess padding', b64: 'R0lGODlh==' },
        { label: 'padding after a dangling data character', b64: 'R0lGODlhA==' },
    ])('malformed base64 ($label) causes failure', async ({ b64 }) => {
        const body = makeBody(`<img src="data:image/gif;base64,${b64}">`);
        const result = await convertImagesToResources(body);
        expect(result).toEqual({ resourcesCreated: 0, failed: 1 });
        expect(joplinMocks.writeFileSync).not.toHaveBeenCalled();
    });

    test('oversize base64 image is rejected', async () => {
        // A valid PNG over the limit, so only the size check can reject it
        const body = makeBody(`<img src="${toDataUrl('image/png', pngExceeding(TEST_MAX_IMAGE_BYTES))}">`);
        const result = await convertImagesToResources(body, { maxImageBytes: TEST_MAX_IMAGE_BYTES });
        expect(result).toEqual({ resourcesCreated: 0, failed: 1 });
        expect(joplinMocks.dataPost).not.toHaveBeenCalled();
    });

    test('valid unpadded base64 is accepted', async () => {
        const gif = Buffer.from('GIF89a!');
        const unpadded = gif.toString('base64').replace(/=/g, '');
        const body = makeBody(`<img src="data:image/gif;base64,${unpadded}">`);
        const result = await convertImagesToResources(body);
        expect(result.failed).toBe(0);
        const writeCall = joplinMocks.writeFileSync.mock.calls[0];
        assert.isDefined(writeCall);
        const written = writeCall[1];
        expect(Array.from(written)).toEqual(Array.from(gif));
    });

    test.each([
        { label: 'unsupported type (TIFF)', src: toDataUrl('image/tiff', tiff()) },
        { label: 'non-image content declared as PNG', src: toDataUrl('image/png', Buffer.from('not an image')) },
        { label: 'declared SVG with non-SVG content', src: toDataUrl('image/svg+xml', png()) },
    ])('data URL with $label is rejected and left inline', async ({ src }) => {
        const body = makeBody(`<img src="${src}">`);
        const result = await convertImagesToResources(body);
        expect(result).toEqual({ resourcesCreated: 0, failed: 1 });
        expect(joplinMocks.writeFileSync).not.toHaveBeenCalled();
        expect(body.querySelector('img')?.getAttribute('src')).toBe(src);
    });

    test('data URL is stored with its detected type, not the declared one', async () => {
        const result = await convertImagesToResources(makeBody(`<img src="${toDataUrl('image/png', jpeg())}">`));
        expect(result).toEqual({ resourcesCreated: 1, failed: 0 });
        expect(joplinMocks.dataPost).toHaveBeenCalledWith(
            ['resources'],
            null,
            { title: `${FALLBACK_STEM}.jpg`, mime: 'image/jpeg' },
            [{ path: expect.stringMatching(/\.jpg$/) }]
        );
    });

    test('fallback titles are unique within a paste and skip URL-named and rejected images', async () => {
        vi.stubGlobal('fetch', mockRemoteResponse(SVG_BYTES.length, 'image/svg+xml', SVG_BYTES));
        const body = makeBody(
            `<img src="${PNG_DATA_URL}">` +
                `<img src="${toDataUrl('image/png', tiff())}">` +
                '<img src="https://example.com/diagram.svg">' +
                `<img src="${toDataUrl('image/jpeg', jpeg())}">`
        );
        const result = await convertImagesToResources(body);
        expect(result).toEqual({ resourcesCreated: 3, failed: 1 });
        const titles = joplinMocks.dataPost.mock.calls.map((call) => (call[2] as { title: string }).title);
        expect(titles).toEqual([`${FALLBACK_STEM}.png`, 'diagram.svg', `${FALLBACK_STEM}-2.jpg`]);
    });

    test('a failed resource creation does not use up its fallback title', async () => {
        joplinMocks.dataPost.mockRejectedValueOnce(new Error('Joplin API error'));
        const body = makeBody(`<img src="${PNG_DATA_URL}"><img src="${toDataUrl('image/jpeg', jpeg())}">`);
        const result = await convertImagesToResources(body);
        expect(result).toEqual({ resourcesCreated: 1, failed: 1 });
        const titles = joplinMocks.dataPost.mock.calls.map((call) => (call[2] as { title: string }).title);
        expect(titles).toEqual([`${FALLBACK_STEM}.png`, `${FALLBACK_STEM}.jpg`]);
    });

    test('small base64 image writes exactly its decoded bytes', async () => {
        // Small Buffers are views into a shared pool; writing the backing ArrayBuffer would leak extra bytes
        const b64 = PNG_DATA_URL.split(',')[1];
        assert.isDefined(b64);
        const expected = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const body = makeBody(`<img src="${PNG_DATA_URL}">`);
        await convertImagesToResources(body);
        const writeCall = joplinMocks.writeFileSync.mock.calls[0];
        assert.isDefined(writeCall);
        const written = writeCall[1];
        expect(written.byteLength).toBe(expected.byteLength);
        expect(Array.from(written)).toEqual(Array.from(expected));
    });

    test('rejects a text/html response even when the body is a valid PNG', async () => {
        const bytes = png();
        vi.stubGlobal('fetch', mockRemoteResponse(bytes.length, 'text/html', bytes));
        const body = makeBody('<img src="https://example.com/file.txt">');
        const result = await convertImagesToResources(body);
        expect(result).toEqual({ resourcesCreated: 0, failed: 1 });
        expect(joplinMocks.dataPost).not.toHaveBeenCalled();
    });

    test.each(['image/png', 'application/octet-stream'])('streaming oversize %s aborts mid-stream', async (mime) => {
        // A valid PNG well over the limit, without content-length, so only the streaming check can reject it
        const bytes = pngExceeding(TEST_MAX_IMAGE_BYTES * 3);
        const read = chunkedRead(bytes);
        vi.stubGlobal('fetch', mockChunkedResponse(mime, bytes, read));
        const body = makeBody('<img src="https://example.com/large.png">');
        const result = await convertImagesToResources(body, { maxImageBytes: TEST_MAX_IMAGE_BYTES });
        expect(result).toEqual({ resourcesCreated: 0, failed: 1 });
        expect(joplinMocks.writeFileSync).not.toHaveBeenCalled();
        // Reading stops at the first chunk that crosses the limit
        expect(read).toHaveBeenCalledTimes(Math.ceil((TEST_MAX_IMAGE_BYTES + 1) / TEST_CHUNK_BYTES));
    });

    test('image/avif response without a URL extension gets an avif filename', async () => {
        vi.stubGlobal('fetch', mockRemoteResponse(AVIF_BYTES.length, 'image/avif', AVIF_BYTES));
        const result = await convertImagesToResources(makeBody('<img src="https://example.com/photo">'));
        expect(result).toEqual({ resourcesCreated: 1, failed: 0 });
        expect(joplinMocks.dataPost).toHaveBeenCalledWith(
            ['resources'],
            null,
            { title: `${FALLBACK_STEM}.avif`, mime: 'image/avif' },
            [{ path: expect.stringMatching(/\.avif$/) }]
        );
    });

    test.each([
        {
            label: 'contradicting URL extension',
            contentType: 'image/webp',
            bytes: WEBP_BYTES,
            src: 'photo.jpg',
            title: 'photo.webp',
            mime: 'image/webp',
        },
        {
            label: 'contradicting signature',
            contentType: 'image/png',
            bytes: jpeg(),
            src: 'photo.png',
            title: 'photo.jpg',
            mime: 'image/jpeg',
        },
    ])('declared type with $label is stored as $title', async ({ contentType, bytes, src, title, mime }) => {
        vi.stubGlobal('fetch', mockRemoteResponse(bytes.length, contentType, bytes));
        const result = await convertImagesToResources(makeBody(`<img src="https://example.com/${src}">`));
        expect(result).toEqual({ resourcesCreated: 1, failed: 0 });
        const ext = path.extname(title);
        expect(joplinMocks.dataPost).toHaveBeenCalledWith(['resources'], null, { title, mime }, [
            { path: expect.stringMatching(new RegExp(`\\${ext}$`)) },
        ]);
    });

    test.each([
        { label: 'unsupported image type (TIFF)', contentType: 'image/tiff', bytes: tiff() },
        { label: 'HTML error page declared as PNG', contentType: 'image/png', bytes: Buffer.from('<html></html>') },
        { label: 'non-SVG content declared as SVG', contentType: 'image/svg+xml', bytes: png() },
    ])('declared $label is rejected', async ({ contentType, bytes }) => {
        vi.stubGlobal('fetch', mockRemoteResponse(bytes.length, contentType, bytes));
        const body = makeBody('<img src="https://example.com/scan.tif">');
        const result = await convertImagesToResources(body);
        expect(result).toEqual({ resourcesCreated: 0, failed: 1 });
        expect(joplinMocks.writeFileSync).not.toHaveBeenCalled();
        expect(body.querySelector('img')?.getAttribute('src')).toBe('https://example.com/scan.tif');
    });

    // SVG has no binary signature, so octet-stream SVG is rejected above; declared SVG is kept.
    test.each([
        { label: 'declared image/svg+xml download', src: 'https://example.com/diagram.svg', title: 'diagram.svg' },
        { label: 'SVG data URL', src: toDataUrl('image/svg+xml', SVG_BYTES), title: `${FALLBACK_STEM}.svg` },
    ])('$label is stored as SVG', async ({ src, title }) => {
        vi.stubGlobal('fetch', mockRemoteResponse(SVG_BYTES.length, 'image/svg+xml', SVG_BYTES));
        const result = await convertImagesToResources(makeBody(`<img src="${src}">`));
        expect(result).toEqual({ resourcesCreated: 1, failed: 0 });
        expect(joplinMocks.dataPost).toHaveBeenCalledWith(['resources'], null, { title, mime: 'image/svg+xml' }, [
            { path: expect.stringMatching(/\.svg$/) },
        ]);
    });

    test.each([
        {
            label: 'octet-stream download',
            contentType: 'application/octet-stream',
            src: 'https://example.com/anim.apng',
        },
        { label: 'declared image/apng download', contentType: 'image/apng', src: 'https://example.com/anim.apng' },
        {
            label: 'declared image/apng without a URL extension',
            contentType: 'image/apng',
            src: 'https://example.com/anim',
        },
    ])('APNG $label is stored as PNG', async ({ contentType, src }) => {
        vi.stubGlobal('fetch', mockChunkedResponse(contentType, apng()));
        const result = await convertImagesToResources(makeBody(`<img src="${src}">`));
        expect(result).toEqual({ resourcesCreated: 1, failed: 0 });
        const title = src.endsWith('.apng') ? 'anim.png' : `${FALLBACK_STEM}.png`;
        expect(joplinMocks.dataPost).toHaveBeenCalledWith(['resources'], null, { title, mime: 'image/png' }, [
            { path: expect.stringMatching(/\.png$/) },
        ]);
    });

    test('APNG data URL is stored as PNG', async () => {
        const dataUrl = toDataUrl('image/apng', apng());
        const result = await convertImagesToResources(makeBody(`<img src="${dataUrl}">`));
        expect(result).toEqual({ resourcesCreated: 1, failed: 0 });
        expect(joplinMocks.dataPost).toHaveBeenCalledWith(
            ['resources'],
            null,
            { title: `${FALLBACK_STEM}.png`, mime: 'image/png' },
            [{ path: expect.stringMatching(/\.png$/) }]
        );
    });

    // The content-length guard compares with a strict `>`, so exactly-at-cap must pass.
    test.each([
        { label: 'at the cap is accepted', contentLength: TEST_MAX_IMAGE_BYTES, failed: 0, resourcesCreated: 1 },
        {
            label: 'one byte over the cap is rejected',
            contentLength: TEST_MAX_IMAGE_BYTES + 1,
            failed: 1,
            resourcesCreated: 0,
        },
    ])('remote image whose content-length sits $label', async ({ contentLength, failed, resourcesCreated }) => {
        vi.stubGlobal('fetch', mockRemoteResponse(contentLength));
        const body = makeBody('<img src="https://example.com/sized.png">');
        const result = await convertImagesToResources(body, { maxImageBytes: TEST_MAX_IMAGE_BYTES });
        expect(result.failed).toBe(failed);
        expect(result.resourcesCreated).toBe(resourcesCreated);
        expect(joplinMocks.dataPost).toHaveBeenCalledTimes(resourcesCreated);
    });

    test('network timeout abort increments failed count', async () => {
        // Use fake timers to trigger the configured AbortController timeout quickly
        vi.useFakeTimers();
        const fetchMock = vi.fn((...args: unknown[]) =>
            rejectOnAbort((args[1] as { signal?: AbortSignal } | undefined)?.signal)
        );
        vi.stubGlobal('fetch', fetchMock);
        const body = makeBody('<img src="https://example.com/slow.png">');
        const conversionPromise = convertImagesToResources(body, { downloadTimeoutMs: TEST_DOWNLOAD_TIMEOUT_MS });
        // Fast-forward time to trigger the download timeout inside downloadExternalImage
        vi.advanceTimersByTime(TEST_DOWNLOAD_TIMEOUT_MS);
        const result = await conversionPromise;
        expect(result).toEqual({ resourcesCreated: 0, failed: 1 });
    });

    test.each(['image/png', 'application/octet-stream'])('timeout aborts a stalled %s body stream', async (mime) => {
        vi.useFakeTimers();
        const fetchMock = vi.fn((...args: unknown[]) => {
            const signal = (args[1] as { signal?: AbortSignal } | undefined)?.signal;
            return Promise.resolve({
                ok: true,
                headers: { get: (h: string) => (h.toLowerCase() === 'content-type' ? mime : null) },
                body: {
                    // Never yields data; only the abort signal settles the read.
                    getReader: () => ({ read: () => rejectOnAbort(signal) }),
                },
            });
        });
        vi.stubGlobal('fetch', fetchMock);
        const body = makeBody('<img src="https://example.com/stalled.png">');
        const conversionPromise = convertImagesToResources(body, { downloadTimeoutMs: TEST_DOWNLOAD_TIMEOUT_MS });
        await vi.advanceTimersByTimeAsync(TEST_DOWNLOAD_TIMEOUT_MS);
        const result = await conversionPromise;
        expect(result).toEqual({ resourcesCreated: 0, failed: 1 });
    });

    test('temp file cleanup on success and failure', async () => {
        // Force second post to throw
        joplinMocks.dataPost
            .mockImplementationOnce(() => Promise.resolve({ id: 'res1' }))
            .mockImplementationOnce(() => Promise.reject(new Error('boom')));
        const body = makeBody(`<img src="${PNG_DATA_URL}"><img src="${PNG_DATA_URL}">`);
        const result = await convertImagesToResources(body);
        expect(result).toEqual({ resourcesCreated: 1, failed: 1 });
        const writtenPaths = joplinMocks.writeFileSync.mock.calls.map((call) => call[0]);
        expect(new Set(writtenPaths).size).toBe(2);
        for (const writtenPath of writtenPaths) {
            expect(joplinMocks.unlink).toHaveBeenCalledWith(writtenPath, expect.any(Function));
        }
    });

    test('converts src to resource ID and marks as converted', async () => {
        // Note: Attribute filtering (class, style, data-*) is handled by DOMPurify in processHtml,
        // and alt fallback is handled by normalizeImageAltAttributes in post-sanitize passes.
        // convertImagesToResources only updates src and adds the conversion marker.
        const body = makeBody(`<img src="${PNG_DATA_URL}" alt="test" width="100">`);
        await convertImagesToResources(body);
        const img = body.querySelector('img')!;
        // src updated to resource reference
        expect(img.getAttribute('src')).toMatch(/^:\/res-/);
        // conversion marker added
        expect(img.getAttribute('data-pam-converted')).toBe('true');
        // other attributes preserved (not modified by convertImagesToResources)
        expect(img.getAttribute('alt')).toBe('test');
        expect(img.getAttribute('width')).toBe('100');
    });

    test('existing resource image ignored', async () => {
        const body = makeBody('<img src=":/already" alt="prev">');
        const result = await convertImagesToResources(body);
        expect(result.failed).toBe(0);
        expect(result.resourcesCreated).toBe(0);
    });
});
