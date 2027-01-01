// fallow-ignore-file duplicate-export -- intentionally mirrors the production export names with test defaults.
import { DEFAULT_PASS_CONTEXT } from '../../html/passContext';
import { processHtml as processHtmlWithContext, type ProcessHtmlResult } from '../../html/processHtml';
import { convertHtmlToMarkdown as convertHtmlToMarkdownWithOptions } from '../../pasteConversion';
import type { HtmlToMarkdownResult, PassContext, PasteOptions } from '../../types';
import { pasteOptions } from './pasteOptions';

/**
 * Test-only wrapper around the production converter. It intentionally shares the production
 * name so conversion tests read naturally, but the loose signature is a test convenience only:
 * `convertHtmlToMarkdown` in `src/pasteConversion.ts` requires complete options and an
 * explicit pass context.
 */
export function convertHtmlToMarkdown(
    html: string,
    options: Partial<PasteOptions> = {},
    context: PassContext = DEFAULT_PASS_CONTEXT
): Promise<HtmlToMarkdownResult> {
    return convertHtmlToMarkdownWithOptions(html, pasteOptions(options), context);
}

export function processHtml(html: string, options: PasteOptions): Promise<ProcessHtmlResult> {
    return processHtmlWithContext(html, options, DEFAULT_PASS_CONTEXT);
}
