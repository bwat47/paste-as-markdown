import { isInCode } from '../shared/dom';

const BUTTON_SELECTOR = 'button, [role="button"]';
const CONTROL_SELECTOR = '[role="toolbar"], select';

/** Only strip controls beside code fragments. Preserve examples inside <code> or a plain <pre>. */
function isBesideCode(element: Element): boolean {
    return (
        !element.closest('code') && !element.querySelector('code') && !!element.closest('pre')?.querySelector('code')
    );
}

/** Match copy controls such as "Copy code", "Copy to clipboard" and class="copy-button". */
function isCopyControl(button: Element): boolean {
    const labels = [button.textContent, button.getAttribute('aria-label'), button.getAttribute('title')];
    return (
        labels.some((label) => /^copy\b/i.test(label?.trim() ?? '')) || /\b(?:copy|clipboard)\b/i.test(button.className)
    );
}

function isRemovableControl(control: Element): boolean {
    return !isInCode(control) || (control.getAttribute('role') === 'toolbar' && isBesideCode(control));
}

/**
 * Remove toolbars, native dropdowns and copy controls beside code fragments.
 *
 * Leave other controls to DOMPurify so headings, menu links and tab labels survive.
 */
export function removeNonContentUi(body: HTMLElement): void {
    body.querySelectorAll(BUTTON_SELECTOR).forEach((button) => {
        if (isBesideCode(button) && isCopyControl(button)) button.remove();
    });
    body.querySelectorAll(CONTROL_SELECTOR).forEach((control) => {
        if (isRemovableControl(control)) control.remove();
    });
}
