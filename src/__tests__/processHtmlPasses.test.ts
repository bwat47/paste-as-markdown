import { afterEach, describe, expect, test, vi } from 'vitest';

import { PROCESSING_PASSES } from '../html/passes/registry';
import * as passRunner from '../html/passes/runner';
import { HtmlProcessingError } from '../html/processHtml';
import logger from '../logger';
import * as resourceConverter from '../resources/resourceConverter';
import { processHtml } from './helpers/pasteConversion';
import { inertPasteOptions } from './helpers/pasteOptions';

const inertOptions = inertPasteOptions();
const imageOptions = inertPasteOptions({ includeImages: true, convertImagesToResources: true });

afterEach(() => {
    vi.restoreAllMocks();
});

describe('processHtml pass orchestration', () => {
    test('preserves orphaned table cells before parsing and sanitizes their contents', async () => {
        const { body, resources } = await processHtml(
            '<tr><td onclick="alert(1)">Cell<script>alert(1)</script></td></tr>',
            inertOptions
        );

        expect(body.querySelector('table td')?.textContent).toBe('Cell');
        expect(body.querySelector('[onclick], script')).toBeNull();
        expect(resources.resourcesCreated).toBe(0);
    });

    test.each([
        { phase: 'pre-sanitize', failingPasses: PROCESSING_PASSES.preSanitize },
        { phase: 'post-sanitize', failingPasses: PROCESSING_PASSES.postSanitize },
    ])('turns a $phase pass error into a fatal HTML processing error', async ({ phase, failingPasses }) => {
        const cause = new Error(`${phase} failed`);
        const passError = new passRunner.PassExecutionError(`${phase} test pass`, cause);
        vi.spyOn(passRunner, 'runPasses').mockImplementation((passes) => {
            if (passes === failingPasses) throw passError;
        });

        const processing = processHtml('<p>Content</p>', inertOptions);
        await expect(processing).rejects.toBeInstanceOf(HtmlProcessingError);
        await expect(processing).rejects.toMatchObject({
            message: 'HTML cleanup failed; unable to continue processing safely.',
            cause: passError,
        });
    });

    test('classifies an unclassified error as unexpected rather than a sanitization failure', async () => {
        const cause = new Error('Escaped a stage that should classify its own failures');
        vi.spyOn(passRunner, 'runPasses').mockImplementation(() => {
            throw cause;
        });

        const processing = processHtml('<p>Content</p>', inertOptions);
        await expect(processing).rejects.toBeInstanceOf(HtmlProcessingError);
        await expect(processing).rejects.toMatchObject({
            message: 'HTML processing failed unexpectedly; unable to continue processing safely.',
            cause,
        });
    });

    test('keeps the converted DOM when a post-image pass fails', async () => {
        // Resources are already created at this point, so aborting would orphan them without
        // making the output any more correct: the remaining transforms are cosmetic.
        const passError = new passRunner.PassExecutionError('post-image test pass', new Error('post-image failed'));
        vi.spyOn(resourceConverter, 'convertImagesToResources').mockImplementation((body) => {
            const image = body.querySelector('img');
            image?.setAttribute('src', ':/resource-id');
            image?.setAttribute('data-pam-converted', 'true');
            return Promise.resolve({ resourcesCreated: 1, failed: 0 });
        });
        vi.spyOn(passRunner, 'runPasses').mockImplementation((passes) => {
            if (passes === PROCESSING_PASSES.postImage) throw passError;
        });
        const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);

        const result = await processHtml('<img src="https://example.com/image.png">', imageOptions);

        expect(result.resources).toEqual({
            resourcesCreated: 1,
            failed: 0,
        });
        expect(result.body.querySelector('img')?.getAttribute('src')).toBe(':/resource-id');
        expect(warnSpy).toHaveBeenCalledWith('Post-image pass failed; continuing with converted images', passError);
    });

    test('treats an unexpected image conversion exception as fatal', async () => {
        const cause = new Error('Resource API unavailable');
        vi.spyOn(resourceConverter, 'convertImagesToResources').mockRejectedValue(cause);

        const processing = processHtml('<img src="data:image/png;base64,AAAA">', imageOptions);
        await expect(processing).rejects.toBeInstanceOf(HtmlProcessingError);
        await expect(processing).rejects.toMatchObject({
            message: 'Image conversion failed unexpectedly; unable to continue processing safely.',
            cause,
        });
    });
});
