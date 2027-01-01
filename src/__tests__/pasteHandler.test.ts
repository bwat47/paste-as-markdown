import { beforeEach, describe, expect, test, vi, type Mock, type MockedFunction } from 'vitest';

import { ToastType } from 'api/types';
import { INSERT_MARKDOWN_COMMAND } from '../editor/editorCommands';
import { HtmlProcessingError } from '../html/processHtml';
import { convertHtmlToMarkdown } from '../pasteConversion';
import { handlePasteAsMarkdown } from '../pasteHandler';
import { SETTINGS } from '../settings';
import { LIST_INDENTATION, type PasteOptionsPrompt } from '../types';
import { showToast } from '../utils';
import { pasteOptions } from './helpers/pasteOptions';

// Mock dependencies
vi.mock('api');
vi.mock('../pasteConversion');
vi.mock('../utils');

describe('pasteHandler', () => {
    let mockJoplin: {
        clipboard: {
            readHtml: Mock<() => Promise<string | null>>;
            readText: Mock<() => Promise<string>>;
            availableFormats: Mock<() => Promise<string[]>>;
        };
        settings: {
            values: Mock<(keys: string[]) => Promise<Record<string, unknown>>>;
        };
        commands: {
            execute: Mock<(command: string, args: unknown) => Promise<unknown>>;
        };
    };

    let promptForOptions: Mock<PasteOptionsPrompt>;
    let mockConvertHtmlToMarkdown: MockedFunction<typeof convertHtmlToMarkdown>;
    let mockShowToast: MockedFunction<typeof showToast>;

    const insertionSetup = (markdown: string, plainText = ''): void => {
        mockJoplin.clipboard.readHtml.mockResolvedValue('<p>Test</p>');
        mockJoplin.clipboard.readText.mockResolvedValue(plainText);
        mockConvertHtmlToMarkdown.mockResolvedValue({
            markdown,
            resources: { resourcesCreated: 0, resourceIds: [], attempted: 0, failed: 0 },
        });
    };

    beforeEach(async () => {
        vi.clearAllMocks();

        // Mock joplin API
        const joplinModule = await import('api');
        mockJoplin = {
            clipboard: {
                readHtml: vi.fn<() => Promise<string | null>>(),
                readText: vi.fn<() => Promise<string>>(),
                availableFormats: vi.fn<() => Promise<string[]>>().mockResolvedValue([]),
            },
            settings: {
                values: vi.fn<(keys: string[]) => Promise<Record<string, unknown>>>(),
            },
            commands: {
                execute: vi.fn<(command: string, args: unknown) => Promise<unknown>>().mockResolvedValue(true),
            },
        };
        (joplinModule.default as unknown) = mockJoplin;

        promptForOptions = vi.fn<PasteOptionsPrompt>();

        // Mock other dependencies
        mockConvertHtmlToMarkdown = convertHtmlToMarkdown as MockedFunction<typeof convertHtmlToMarkdown>;
        mockShowToast = showToast as MockedFunction<typeof showToast>;

        // Default mock implementations
        mockJoplin.settings.values.mockResolvedValue({
            [SETTINGS.INCLUDE_IMAGES]: true,
            [SETTINGS.CONVERT_IMAGES_TO_RESOURCES]: false,
        });
    });

    describe('HTML conversion scenarios', () => {
        test('successful HTML to markdown conversion', async () => {
            const html = '<p>Hello <strong>world</strong></p>';
            const expectedMarkdown = 'Hello **world**';

            mockJoplin.clipboard.readHtml.mockResolvedValue(html);
            mockConvertHtmlToMarkdown.mockResolvedValue({
                markdown: expectedMarkdown,
                resources: { resourcesCreated: 0, resourceIds: [], attempted: 0, failed: 0 },
            });

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockJoplin.clipboard.readHtml).toHaveBeenCalled();
            expect(mockConvertHtmlToMarkdown).toHaveBeenCalledWith(
                html,
                {
                    includeImages: true,
                    convertImagesToResources: false,
                    normalizeQuotes: true,
                    forceTightLists: false,
                    listIndentation: LIST_INDENTATION.TABS,
                },
                { source: 'generic' }
            );
            expect(mockJoplin.commands.execute).toHaveBeenCalledWith('editor.execCommand', {
                name: INSERT_MARKDOWN_COMMAND,
                args: [expectedMarkdown],
            });
            expect(mockJoplin.commands.execute).toHaveBeenCalledTimes(1);
            expect(mockShowToast).toHaveBeenCalledWith('Pasted as Markdown', ToastType.Success);
            expect(result).toEqual({
                markdown: expectedMarkdown,
                success: true,
                plainTextFallback: false,
            });
        });

        test('passes a detected Google Docs source to the conversion pipeline', async () => {
            const html = '<p>Google Docs content</p>';
            mockJoplin.clipboard.readHtml.mockResolvedValue(html);
            mockJoplin.clipboard.availableFormats.mockResolvedValue([
                'application/x-vnd.google-docs-document-slice-clip+wrapped',
            ]);
            mockConvertHtmlToMarkdown.mockResolvedValue({
                markdown: 'Google Docs content',
                resources: { resourcesCreated: 0, resourceIds: [], attempted: 0, failed: 0 },
            });

            await handlePasteAsMarkdown(promptForOptions);

            expect(mockConvertHtmlToMarkdown).toHaveBeenCalledWith(
                html,
                {
                    includeImages: true,
                    convertImagesToResources: false,
                    normalizeQuotes: true,
                    forceTightLists: false,
                    listIndentation: LIST_INDENTATION.TABS,
                },
                { source: 'google-docs' }
            );
        });

        test('detects Google Docs from the HTML guid marker when the clipboard format is absent', async () => {
            const html = '<b id="docs-internal-guid-abc"><p>Google Docs content</p></b>';
            mockJoplin.clipboard.readHtml.mockResolvedValue(html);
            mockJoplin.clipboard.availableFormats.mockResolvedValue(['text/html', 'text/plain']);
            mockConvertHtmlToMarkdown.mockResolvedValue({
                markdown: 'Google Docs content',
                resources: { resourcesCreated: 0, resourceIds: [], attempted: 0, failed: 0 },
            });

            await handlePasteAsMarkdown(promptForOptions);

            expect(mockConvertHtmlToMarkdown).toHaveBeenCalledWith(html, expect.anything(), { source: 'google-docs' });
        });

        test('falls back to HTML detection when clipboard formats cannot be read', async () => {
            const html = '<b id="docs-internal-guid-abc"><p>Google Docs content</p></b>';
            mockJoplin.clipboard.readHtml.mockResolvedValue(html);
            mockJoplin.clipboard.availableFormats.mockRejectedValue(new Error('Formats unavailable'));
            mockConvertHtmlToMarkdown.mockResolvedValue({
                markdown: 'Google Docs content',
                resources: { resourcesCreated: 0, resourceIds: [], attempted: 0, failed: 0 },
            });

            await handlePasteAsMarkdown(promptForOptions);

            expect(mockConvertHtmlToMarkdown).toHaveBeenCalledWith(html, expect.anything(), { source: 'google-docs' });
        });

        test('HTML conversion with images excluded', async () => {
            const html = '<p>Text</p><img src="test.png" alt="Test">';
            const expectedMarkdown = 'Text';

            mockJoplin.settings.values.mockResolvedValue({ [SETTINGS.INCLUDE_IMAGES]: false });

            mockJoplin.clipboard.readHtml.mockResolvedValue(html);
            mockConvertHtmlToMarkdown.mockResolvedValue({
                markdown: expectedMarkdown,
                resources: { resourcesCreated: 0, resourceIds: [], attempted: 0, failed: 0 },
            });

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockConvertHtmlToMarkdown).toHaveBeenCalledWith(
                html,
                {
                    includeImages: false,
                    convertImagesToResources: false,
                    normalizeQuotes: true,
                    forceTightLists: false,
                    listIndentation: LIST_INDENTATION.TABS,
                },
                { source: 'generic' }
            );
            expect(mockShowToast).toHaveBeenCalledWith('Pasted as Markdown (images excluded)', ToastType.Success);
            expect(result).toEqual({
                markdown: expectedMarkdown,
                success: true,
                plainTextFallback: false,
            });
        });

        test('HTML conversion with resource creation', async () => {
            const html = '<p>Text</p><img src="data:image/png;base64,iVBORw0..." alt="Image">';
            const expectedMarkdown = 'Text\n\n![Image](:resource-id)';

            mockJoplin.settings.values.mockResolvedValue({ [SETTINGS.CONVERT_IMAGES_TO_RESOURCES]: true });

            mockJoplin.clipboard.readHtml.mockResolvedValue(html);
            mockConvertHtmlToMarkdown.mockResolvedValue({
                markdown: expectedMarkdown,
                resources: {
                    resourcesCreated: 1,
                    resourceIds: ['resource-id'],
                    attempted: 1,
                    failed: 0,
                },
            });

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockConvertHtmlToMarkdown).toHaveBeenCalledWith(
                html,
                {
                    includeImages: true,
                    convertImagesToResources: true,
                    normalizeQuotes: true,
                    forceTightLists: false,
                    listIndentation: LIST_INDENTATION.TABS,
                },
                { source: 'generic' }
            );
            expect(mockShowToast).toHaveBeenCalledWith(
                'Pasted as Markdown (1 image resource created)',
                ToastType.Success
            );
            expect(result).toEqual({
                markdown: expectedMarkdown,
                success: true,
                plainTextFallback: false,
            });
        });

        test('HTML conversion with partial resource creation failure', async () => {
            const html = '<p>Text</p><img src="image1.png"><img src="image2.png">';
            const expectedMarkdown = 'Text\n\n![](image1.png)\n![](image2.png)';

            mockJoplin.settings.values.mockResolvedValue({ [SETTINGS.CONVERT_IMAGES_TO_RESOURCES]: true });

            mockJoplin.clipboard.readHtml.mockResolvedValue(html);
            mockConvertHtmlToMarkdown.mockResolvedValue({
                markdown: expectedMarkdown,
                resources: {
                    resourcesCreated: 1,
                    resourceIds: ['resource-id'],
                    attempted: 2,
                    failed: 1,
                },
            });

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockShowToast).toHaveBeenCalledWith(
                'Pasted as Markdown (converted 1 of 2 images)',
                ToastType.Success
            );
            expect(result).toEqual({
                markdown: expectedMarkdown,
                success: true,
                plainTextFallback: false,
            });
        });

        test('HTML conversion with multiple resource creation', async () => {
            const html = '<p>Text</p><img src="image1.png"><img src="image2.png">';
            const expectedMarkdown = 'Text\n\n![](image1.png)\n![](image2.png)';

            mockJoplin.settings.values.mockResolvedValue({ [SETTINGS.CONVERT_IMAGES_TO_RESOURCES]: true });

            mockJoplin.clipboard.readHtml.mockResolvedValue(html);
            mockConvertHtmlToMarkdown.mockResolvedValue({
                markdown: expectedMarkdown,
                resources: {
                    resourcesCreated: 2,
                    resourceIds: ['resource-id-1', 'resource-id-2'],
                    attempted: 2,
                    failed: 0,
                },
            });

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockShowToast).toHaveBeenCalledWith(
                'Pasted as Markdown (2 image resources created)',
                ToastType.Success
            );
            expect(result).toEqual({
                markdown: expectedMarkdown,
                success: true,
                plainTextFallback: false,
            });
        });

        test('does not insert or fall back when conversion produces empty output with images excluded', async () => {
            mockJoplin.settings.values.mockResolvedValue({ [SETTINGS.INCLUDE_IMAGES]: false });
            mockJoplin.clipboard.readHtml.mockResolvedValue('<img src="https://example.com/photo.png" alt="Photo">');
            mockJoplin.clipboard.readText.mockResolvedValue('https://example.com/photo.png');
            mockConvertHtmlToMarkdown.mockResolvedValue({
                markdown: '',
                resources: { resourcesCreated: 0, resourceIds: [], attempted: 0, failed: 0 },
            });

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockJoplin.commands.execute).not.toHaveBeenCalled();
            expect(mockShowToast).toHaveBeenCalledWith('Nothing to paste (images excluded)', ToastType.Info);
            expect(result).toEqual({
                markdown: '',
                success: false,
                plainTextFallback: false,
                warnings: ['Conversion produced no Markdown content'],
            });
        });

        test.each([
            ['empty', ''],
            ['whitespace-only', '   \n\t  '],
        ])('does not insert or fall back when conversion produces %s output', async (_label, markdown) => {
            mockJoplin.clipboard.readHtml.mockResolvedValue('<img src="file:///local/photo.png">');
            mockJoplin.clipboard.readText.mockResolvedValue('Fallback text');
            mockConvertHtmlToMarkdown.mockResolvedValue({
                markdown,
                resources: { resourcesCreated: 0, resourceIds: [], attempted: 0, failed: 0 },
            });

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockJoplin.commands.execute).not.toHaveBeenCalled();
            expect(mockShowToast).toHaveBeenCalledWith('Nothing to paste', ToastType.Info);
            expect(result).toEqual({
                markdown: '',
                success: false,
                plainTextFallback: false,
                warnings: ['Conversion produced no Markdown content'],
            });
        });
    });

    describe('Plain text fallback scenarios', () => {
        test('no HTML available - uses plain text', async () => {
            const plainText = 'Just plain text';

            mockJoplin.clipboard.readHtml.mockResolvedValue(null);
            mockJoplin.clipboard.readText.mockResolvedValue(plainText);

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockJoplin.clipboard.readHtml).toHaveBeenCalled();
            expect(mockJoplin.clipboard.readText).toHaveBeenCalled();
            expect(mockJoplin.commands.execute).toHaveBeenCalledWith('editor.execCommand', {
                name: INSERT_MARKDOWN_COMMAND,
                args: [plainText],
            });
            expect(mockShowToast).toHaveBeenCalledWith('Pasted plain text (no HTML found)', ToastType.Info);
            expect(result).toEqual({
                markdown: plainText,
                success: true,
                plainTextFallback: true,
            });
        });

        test('HTML without tags - uses plain text', async () => {
            const plainText = 'Text without HTML tags';

            mockJoplin.clipboard.readHtml.mockResolvedValue(plainText);
            mockJoplin.clipboard.readText.mockResolvedValue(plainText);

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockJoplin.clipboard.readText).toHaveBeenCalled();
            expect(mockJoplin.commands.execute).toHaveBeenCalledWith('editor.execCommand', {
                name: INSERT_MARKDOWN_COMMAND,
                args: [plainText],
            });
            expect(mockShowToast).toHaveBeenCalledWith('Pasted plain text (no HTML found)', ToastType.Info);
            expect(result).toEqual({
                markdown: plainText,
                success: true,
                plainTextFallback: true,
            });
        });

        test('empty clipboard', async () => {
            mockJoplin.clipboard.readHtml.mockResolvedValue(null);
            mockJoplin.clipboard.readText.mockResolvedValue('');

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockShowToast).toHaveBeenCalledWith('Clipboard is empty', ToastType.Info);
            expect(result).toEqual({
                markdown: '',
                success: false,
                plainTextFallback: false,
                warnings: ['Clipboard empty'],
            });
        });

        test('HTML conversion fails - falls back to plain text', async () => {
            const html = '<p>HTML content</p>';
            const plainText = 'Plain text fallback';

            mockJoplin.clipboard.readHtml.mockResolvedValue(html);
            mockJoplin.clipboard.readText.mockResolvedValue(plainText);
            mockConvertHtmlToMarkdown.mockRejectedValue(new Error('Conversion failed'));

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockConvertHtmlToMarkdown).toHaveBeenCalledWith(
                html,
                {
                    includeImages: true,
                    convertImagesToResources: false,
                    normalizeQuotes: true,
                    forceTightLists: false,
                    listIndentation: LIST_INDENTATION.TABS,
                },
                { source: 'generic' }
            );
            expect(mockJoplin.commands.execute).toHaveBeenCalledWith('editor.execCommand', {
                name: INSERT_MARKDOWN_COMMAND,
                args: [plainText],
            });
            expect(mockShowToast).toHaveBeenCalledWith('Conversion failed; pasted plain text', ToastType.Error);
            expect(result).toEqual({
                markdown: plainText,
                success: false,
                warnings: ['Conversion failed'],
                plainTextFallback: true,
            });
        });

        test('HTML processing error falls back to plain text when available', async () => {
            const html = '<p>HTML content</p>';
            const error = new HtmlProcessingError('dom-unavailable');
            const fallbackText = 'plain clipboard text';

            mockJoplin.clipboard.readHtml.mockResolvedValue(html);
            mockConvertHtmlToMarkdown.mockRejectedValue(error);
            mockJoplin.clipboard.readText.mockResolvedValue(fallbackText);

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockJoplin.clipboard.readText).toHaveBeenCalled();
            expect(mockJoplin.commands.execute).toHaveBeenCalledWith('editor.execCommand', {
                name: INSERT_MARKDOWN_COMMAND,
                args: [fallbackText],
            });
            // Only ONE toast: the user-facing fallback result (technical error is logged only)
            expect(mockShowToast).toHaveBeenCalledWith('Conversion failed; pasted plain text', ToastType.Error);
            expect(mockShowToast).toHaveBeenCalledTimes(1);
            expect(result).toEqual({
                markdown: fallbackText,
                success: false,
                warnings: [error.message],
                plainTextFallback: true,
            });
        });

        test('pass execution failure falls back with a safe processing warning', async () => {
            const html = '<p>HTML content</p>';
            const error = new HtmlProcessingError('pass-failed', new Error('Internal pass detail'));
            const fallbackText = 'plain clipboard text';

            mockJoplin.clipboard.readHtml.mockResolvedValue(html);
            mockConvertHtmlToMarkdown.mockRejectedValue(error);
            mockJoplin.clipboard.readText.mockResolvedValue(fallbackText);

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockJoplin.commands.execute).toHaveBeenCalledWith('editor.execCommand', {
                name: INSERT_MARKDOWN_COMMAND,
                args: [fallbackText],
            });
            expect(mockShowToast).toHaveBeenCalledWith('Conversion failed; pasted plain text', ToastType.Error);
            expect(result).toEqual({
                markdown: fallbackText,
                success: false,
                warnings: ['HTML cleanup failed; unable to continue processing safely.'],
                plainTextFallback: true,
            });
        });

        test('HTML processing error without plain text keeps failure state', async () => {
            const html = '<p>HTML content</p>';
            const error = new HtmlProcessingError('sanitize-failed');

            mockJoplin.clipboard.readHtml.mockResolvedValue(html);
            mockConvertHtmlToMarkdown.mockRejectedValue(error);
            mockJoplin.clipboard.readText.mockResolvedValue('');

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockJoplin.clipboard.readText).toHaveBeenCalled();
            expect(mockJoplin.commands.execute).not.toHaveBeenCalled();
            // Only ONE toast: the user-facing error (technical error is logged only)
            expect(mockShowToast).toHaveBeenCalledWith(
                'Paste failed: unable to process HTML or read plain text',
                ToastType.Error
            );
            expect(mockShowToast).toHaveBeenCalledTimes(1);
            expect(result).toEqual({
                markdown: '',
                success: false,
                warnings: [error.message, 'Plain text fallback failed'],
                plainTextFallback: false,
            });
        });
    });

    describe('Editor insertion scenarios', () => {
        test('a rejected editor command falls back to insertText', async () => {
            const markdown = 'Test';
            insertionSetup(markdown);
            mockJoplin.commands.execute.mockRejectedValueOnce(new Error('editor command failed'));

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockJoplin.commands.execute).toHaveBeenNthCalledWith(1, 'editor.execCommand', {
                name: INSERT_MARKDOWN_COMMAND,
                args: [markdown],
            });
            expect(mockJoplin.commands.execute).toHaveBeenNthCalledWith(2, 'insertText', markdown);
            expect(mockJoplin.commands.execute).toHaveBeenCalledTimes(2);
            expect(mockShowToast).toHaveBeenCalledWith('Pasted as Markdown', ToastType.Success);
            expect(result).toEqual({ markdown, success: true, plainTextFallback: false });
        });

        test('a false editor command result falls back to insertText', async () => {
            const markdown = 'Test';
            insertionSetup(markdown);
            mockJoplin.commands.execute.mockResolvedValueOnce(false);

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockJoplin.commands.execute).toHaveBeenNthCalledWith(2, 'insertText', markdown);
            expect(mockJoplin.commands.execute).toHaveBeenCalledTimes(2);
            expect(result).toEqual({ markdown, success: true, plainTextFallback: false });
        });

        test('both insertion commands failing falls back to plain text', async () => {
            const markdown = 'Test';
            const plainText = 'Plain text fallback';
            insertionSetup(markdown, plainText);
            mockJoplin.commands.execute
                .mockRejectedValueOnce(new Error('editor command failed'))
                .mockRejectedValueOnce(new Error('insertText failed'));

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockJoplin.commands.execute).toHaveBeenNthCalledWith(3, 'editor.execCommand', {
                name: INSERT_MARKDOWN_COMMAND,
                args: [plainText],
            });
            expect(mockJoplin.commands.execute).toHaveBeenCalledTimes(3);
            expect(mockShowToast).toHaveBeenCalledWith('Conversion failed; pasted plain text', ToastType.Error);
            expect(result).toEqual({
                markdown: plainText,
                success: false,
                warnings: ['Unable to insert markdown into editor'],
                plainTextFallback: true,
            });
        });

        test('editor insertion completely fails - returns failure with toast', async () => {
            const markdown = 'Test';
            insertionSetup(markdown); // No fallback text available
            mockJoplin.commands.execute
                .mockRejectedValueOnce(new Error('editor command failed'))
                .mockRejectedValueOnce(new Error('insertText failed'));

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockJoplin.commands.execute).toHaveBeenCalledTimes(2);
            expect(mockShowToast).toHaveBeenCalledWith(
                'Paste failed: unable to insert content into editor',
                ToastType.Error
            );
            expect(result).toEqual({
                markdown: '',
                success: false,
                warnings: ['Unable to insert markdown into editor', 'Plain text fallback also failed'],
                plainTextFallback: false,
            });
        });
    });

    describe('Clipboard access errors', () => {
        test('readHtml throws error - returns null gracefully', async () => {
            const plainText = 'Fallback text';

            mockJoplin.clipboard.readHtml.mockRejectedValue(new Error('HTML clipboard not available'));
            mockJoplin.clipboard.readText.mockResolvedValue(plainText);

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockJoplin.clipboard.readText).toHaveBeenCalled();
            expect(mockShowToast).toHaveBeenCalledWith('Pasted plain text (no HTML found)', ToastType.Info);
            expect(result).toEqual({
                markdown: plainText,
                success: true,
                plainTextFallback: true,
            });
        });

        test('readText throws error', async () => {
            mockJoplin.clipboard.readHtml.mockResolvedValue(null);
            mockJoplin.clipboard.readText.mockRejectedValue(new Error('Text clipboard not available'));

            await expect(handlePasteAsMarkdown(promptForOptions)).rejects.toThrow('Unable to access clipboard text');
        });

        test('HTML conversion fails and readText fails - returns failure with toast', async () => {
            const html = '<p>HTML content</p>';

            mockJoplin.clipboard.readHtml.mockResolvedValue(html);
            mockConvertHtmlToMarkdown.mockRejectedValue(new Error('Conversion failed'));
            mockJoplin.clipboard.readText.mockRejectedValue(new Error('Text clipboard not available'));

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockShowToast).toHaveBeenCalledWith(
                'Paste failed: no HTML or plain text available',
                ToastType.Error
            );
            expect(result).toEqual({
                markdown: '',
                success: false,
                warnings: ['Conversion failed', 'No plain text available'],
                plainTextFallback: false,
            });
        });

        test('HTML conversion fails and readText returns empty - returns failure with toast', async () => {
            const html = '<p>HTML content</p>';

            mockJoplin.clipboard.readHtml.mockResolvedValue(html);
            mockConvertHtmlToMarkdown.mockRejectedValue(new Error('Conversion failed'));
            mockJoplin.clipboard.readText.mockResolvedValue('');

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(mockShowToast).toHaveBeenCalledWith(
                'Paste failed: no HTML or plain text available',
                ToastType.Error
            );
            expect(result).toEqual({
                markdown: '',
                success: false,
                warnings: ['Conversion failed', 'No plain text available'],
                plainTextFallback: false,
            });
        });
    });

    describe('Paste options dialog', () => {
        const html = '<p>Test</p>';

        beforeEach(() => {
            mockJoplin.clipboard.readHtml.mockResolvedValue(html);
            mockConvertHtmlToMarkdown.mockResolvedValue({
                markdown: 'Test',
                resources: { resourcesCreated: 0, resourceIds: [], attempted: 0, failed: 0 },
            });
        });

        test('does not prompt when the dialog setting is disabled', async () => {
            await handlePasteAsMarkdown(promptForOptions);

            expect(promptForOptions).not.toHaveBeenCalled();
            expect(mockConvertHtmlToMarkdown).toHaveBeenCalledWith(
                html,
                pasteOptions({ includeImages: true, convertImagesToResources: false }),
                { source: 'generic' }
            );
        });

        test('prompts with saved settings and pastes with the chosen options', async () => {
            mockJoplin.settings.values.mockResolvedValue({
                [SETTINGS.SHOW_PASTE_OPTIONS_DIALOG]: true,
                [SETTINGS.FORCE_TIGHT_LISTS]: false,
            });
            const chosen = pasteOptions({ includeImages: false, forceTightLists: true });
            promptForOptions.mockResolvedValue(chosen);

            await handlePasteAsMarkdown(promptForOptions);

            expect(promptForOptions).toHaveBeenCalledExactlyOnceWith(pasteOptions());
            expect(mockConvertHtmlToMarkdown).toHaveBeenCalledWith(html, chosen, { source: 'generic' });
            expect(mockShowToast).toHaveBeenCalledWith('Pasted as Markdown (images excluded)', ToastType.Success);
        });

        test('detects the clipboard source before the dialog, so copying while it is open has no effect', async () => {
            mockJoplin.settings.values.mockResolvedValue({ [SETTINGS.SHOW_PASTE_OPTIONS_DIALOG]: true });
            mockJoplin.clipboard.availableFormats.mockResolvedValue([
                'application/x-vnd.google-docs-document-slice-clip+wrapped',
            ]);
            promptForOptions.mockImplementation((defaults) => {
                // The user copies something else while the dialog is open.
                mockJoplin.clipboard.availableFormats.mockResolvedValue(['text/html', 'text/plain']);
                return Promise.resolve(defaults);
            });

            await handlePasteAsMarkdown(promptForOptions);

            expect(mockConvertHtmlToMarkdown).toHaveBeenCalledWith(html, expect.anything(), { source: 'google-docs' });
        });

        test.each(['conversion', 'HTML processing', 'insertion'])(
            '%s failure uses text captured before the dialog',
            async (failure) => {
                mockJoplin.settings.values.mockResolvedValue({ [SETTINGS.SHOW_PASTE_OPTIONS_DIALOG]: true });
                mockJoplin.clipboard.readText.mockResolvedValue('Original text');
                promptForOptions.mockImplementation((defaults) => {
                    mockJoplin.clipboard.readText.mockResolvedValue('Unrelated new clipboard content');
                    return Promise.resolve(defaults);
                });
                if (failure === 'insertion') {
                    mockJoplin.commands.execute
                        .mockRejectedValueOnce(new Error('Editor command failed'))
                        .mockRejectedValueOnce(new Error('insertText failed'));
                } else {
                    const error =
                        failure === 'HTML processing'
                            ? new HtmlProcessingError('pass-failed')
                            : new Error('Conversion failed');
                    mockConvertHtmlToMarkdown.mockRejectedValue(error);
                }

                const result = await handlePasteAsMarkdown(promptForOptions);

                expect(result).toMatchObject({ markdown: 'Original text', success: false, plainTextFallback: true });
                expect(mockJoplin.commands.execute).toHaveBeenLastCalledWith('editor.execCommand', {
                    name: INSERT_MARKDOWN_COMMAND,
                    args: ['Original text'],
                });
                expect(mockJoplin.clipboard.readText).toHaveBeenCalledOnce();
            }
        );

        test.each(['empty', 'unreadable'])('does not retry an %s text snapshot after the dialog', async (snapshot) => {
            mockJoplin.settings.values.mockResolvedValue({ [SETTINGS.SHOW_PASTE_OPTIONS_DIALOG]: true });
            if (snapshot === 'empty') {
                mockJoplin.clipboard.readText.mockResolvedValue('');
            } else {
                mockJoplin.clipboard.readText.mockRejectedValue(new Error('Clipboard unavailable'));
            }
            promptForOptions.mockImplementation((defaults) => {
                mockJoplin.clipboard.readText.mockResolvedValue('Unrelated new clipboard content');
                return Promise.resolve(defaults);
            });
            mockConvertHtmlToMarkdown.mockRejectedValue(new Error('Conversion failed'));

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(result).toMatchObject({ markdown: '', success: false, plainTextFallback: false });
            expect(mockJoplin.commands.execute).not.toHaveBeenCalled();
            expect(mockJoplin.clipboard.readText).toHaveBeenCalledOnce();
        });

        test('pastes HTML successfully when the fallback text cannot be read', async () => {
            mockJoplin.settings.values.mockResolvedValue({ [SETTINGS.SHOW_PASTE_OPTIONS_DIALOG]: true });
            mockJoplin.clipboard.readText.mockRejectedValue(new Error('Clipboard unavailable'));
            promptForOptions.mockResolvedValue(pasteOptions());

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(result).toMatchObject({ markdown: 'Test', success: true, plainTextFallback: false });
            expect(mockJoplin.clipboard.readText).toHaveBeenCalledOnce();
        });

        test('cancelling the dialog pastes nothing and reports a cancel', async () => {
            mockJoplin.settings.values.mockResolvedValue({ [SETTINGS.SHOW_PASTE_OPTIONS_DIALOG]: true });
            promptForOptions.mockResolvedValue(null);

            const result = await handlePasteAsMarkdown(promptForOptions);

            expect(result).toEqual({ cancelled: true });
            expect(mockConvertHtmlToMarkdown).not.toHaveBeenCalled();
            expect(mockJoplin.commands.execute).not.toHaveBeenCalled();
            expect(mockShowToast).not.toHaveBeenCalled();
        });

        test('skips the dialog when the clipboard has no HTML', async () => {
            mockJoplin.settings.values.mockResolvedValue({ [SETTINGS.SHOW_PASTE_OPTIONS_DIALOG]: true });
            mockJoplin.clipboard.readHtml.mockResolvedValue(null);
            mockJoplin.clipboard.readText.mockResolvedValue('plain');

            await handlePasteAsMarkdown(promptForOptions);

            expect(promptForOptions).not.toHaveBeenCalled();
            expect(mockShowToast).toHaveBeenCalledWith('Pasted plain text (no HTML found)', ToastType.Info);
        });
    });

    describe('Settings integration', () => {
        test('uses user settings for conversion', async () => {
            const html = '<p>Test</p><img src="test.png">';

            mockJoplin.settings.values.mockResolvedValue({
                [SETTINGS.INCLUDE_IMAGES]: false,
                [SETTINGS.CONVERT_IMAGES_TO_RESOURCES]: true,
                [SETTINGS.LIST_INDENTATION]: LIST_INDENTATION.TABS,
            });

            mockJoplin.clipboard.readHtml.mockResolvedValue(html);
            mockConvertHtmlToMarkdown.mockResolvedValue({
                markdown: 'Test',
                resources: { resourcesCreated: 0, resourceIds: [], attempted: 0, failed: 0 },
            });

            await handlePasteAsMarkdown(promptForOptions);

            expect(mockJoplin.settings.values).toHaveBeenCalledExactlyOnceWith(Object.values(SETTINGS));
            expect(mockConvertHtmlToMarkdown).toHaveBeenCalledWith(
                html,
                {
                    includeImages: false,
                    convertImagesToResources: true,
                    normalizeQuotes: true,
                    forceTightLists: false,
                    listIndentation: LIST_INDENTATION.TABS,
                },
                { source: 'generic' }
            );
        });
    });
});
