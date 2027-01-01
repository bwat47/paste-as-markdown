/**
 * Check if a wrapper element contains only a specific child element.
 * Ignores whitespace-only text nodes when counting children.
 */
export function onlyContains(wrapper: Element, child: Element): boolean {
    const kids = Array.from(wrapper.childNodes).filter((n) => !(isTextNode(n) && !n.textContent.trim()));
    return kids.length === 1 && kids[0] === child;
}

/**
 * Check if an element is inside a code block or is itself a code/pre element.
 * Checks both the element itself and its ancestors.
 */
export function isInCode(el: Element): boolean {
    const tag = el.tagName.toLowerCase();
    if (tag === 'code' || tag === 'pre') return true;
    return !!el.closest('code, pre');
}

/**
 * Find outermost `<code>` descendants of a `<pre>`, excluding any `<code>` nested inside another `<code>`.
 */
export function findTopLevelCodeElements(pre: HTMLElement): HTMLElement[] {
    return Array.from(pre.querySelectorAll<HTMLElement>('code')).filter((code) => !hasAncestorCode(code, pre));
}

function hasAncestorCode(element: HTMLElement, boundary: HTMLElement): boolean {
    let parent = element.parentElement;
    while (parent && parent !== boundary) {
        if (parent.tagName.toLowerCase() === 'code') return true;
        parent = parent.parentElement;
    }
    return false;
}

/**
 * Type guard to check if a node is an Element.
 */
export function isElement(node: Node): node is Element {
    return node.nodeType === Node.ELEMENT_NODE;
}

/**
 * Type guard to check if a node is a Text node.
 */
export function isTextNode(node: Node): node is Text {
    return node.nodeType === Node.TEXT_NODE;
}

/**
 * Type guard to check if a node is an HTMLElement.
 */
export function isHtmlElement(node: Node): node is HTMLElement {
    const view = node.ownerDocument?.defaultView;
    if (view) {
        return node instanceof view.HTMLElement;
    }
    if (typeof HTMLElement !== 'undefined') {
        return node instanceof HTMLElement;
    }
    return false;
}

/**
 * Walk all text nodes in a subtree, optionally skipping code blocks.
 * Useful for bulk text transformations that should preserve code literals.
 */
export function walkTextNodes(root: HTMLElement, callback: (node: Text) => void, skipCode = true): void {
    const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    let node: Node | null;

    while ((node = walker.nextNode())) {
        const textNode = node as Text;
        if (skipCode) {
            const parent = textNode.parentElement;
            if (parent && isInCode(parent)) continue;
        }
        callback(textNode);
    }
}

/**
 * Unwrap an element by replacing it with its children.
 * Moves all child nodes to the parent and removes the wrapper element.
 */
export function unwrapElement(element: HTMLElement): void {
    const parent = element.parentNode;
    if (!parent) return;

    while (element.firstChild) {
        parent.insertBefore(element.firstChild, element);
    }
    parent.removeChild(element);
}
