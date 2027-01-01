import { collectCodeText } from '../shared/codeText';
import { findTopLevelCodeElements } from '../shared/dom';

/**
 * Flatten a code fragment that will later be merged with its siblings. A fragment ending in a block
 * row stays wrapped in one, so the merge still knows that its final line break is pending.
 */
function flattenCodeFragment(code: HTMLElement): void {
    const { text, pendingBreak } = collectCodeText(code);
    if (!pendingBreak) {
        code.textContent = text;
        return;
    }
    const row = code.ownerDocument.createElement('div');
    // `collectCodeText` folds a row's trailing newline into `pendingBreak`, so pad one when `text`
    // already ends with a blank line to keep it from being stripped on the merge pass.
    row.textContent = text.endsWith('\n') ? `${text}\n` : text;
    code.replaceChildren(row);
}

/**
 * Neutralize raw code block content prior to sanitization so literal examples of tags like
 * <script> or <style> are preserved as text instead of being removed by DOMPurify.
 */
export function neutralizeCodeBlocksPreSanitize(body: HTMLElement): void {
    const pres = Array.from(body.querySelectorAll<HTMLElement>('pre'));
    pres.forEach((pre) => {
        // some sources wrap tables in pre tags
        if (pre.querySelector('table')) {
            return;
        }
        const codes = findTopLevelCodeElements(pre);
        if (codes.length > 1) {
            codes.forEach(flattenCodeFragment);
            return;
        }
        const target = codes[0] ?? pre;
        target.textContent = collectCodeText(target).text;
    });
}
