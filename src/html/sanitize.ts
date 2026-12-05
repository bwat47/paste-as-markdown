import createDOMPurify from 'dompurify';

import { buildSanitizerConfig } from './sanitizerConfig';
import { isHtmlElement } from './shared/dom';

const INPUT_TAG_NAME = 'INPUT';
const CHECKBOX_INPUT_TYPE = 'checkbox';

/**
 * Remove allowlisted input elements unless they are checkboxes needed for GFM task lists.
 * DOMPurify tag allowlists cannot restrict an element according to one of its attribute values.
 */
function restrictInputsToCheckboxes(node: Node): void {
    if (node.nodeName !== INPUT_TAG_NAME) return;

    const input = node as HTMLInputElement;
    const inputType = input.getAttribute('type')?.toLowerCase();
    if (inputType !== CHECKBOX_INPUT_TYPE) input.remove();
}

/**
 * Sanitize parsed content according to the plugin's complete element and attribute policy.
 * DOMPurify imports a clone of `body` in place of its own body and returns that clone directly, so
 * the result is never serialized and re-parsed (which also avoids the mutation-XSS window of a
 * string round-trip). The input body is left untouched.
 */
export function sanitizeHtml(body: HTMLElement, includeImages: boolean): HTMLElement {
    if (typeof window === 'undefined') {
        throw new Error('Window is undefined');
    }

    const purifier = createDOMPurify(window);
    purifier.addHook('afterSanitizeAttributes', restrictInputsToCheckboxes);
    const sanitized = purifier.sanitize(body, { ...buildSanitizerConfig({ includeImages }), RETURN_DOM: true });
    if (!sanitized || !isHtmlElement(sanitized)) {
        throw new Error('Sanitizer did not return an HTML element');
    }
    return sanitized;
}
