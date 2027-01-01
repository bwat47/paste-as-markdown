import { isElement, isHtmlElement, unwrapElement } from '../shared/dom';

const LIST_TAGS = new Set(['UL', 'OL']);

const LI_TAG = 'LI';
const P_TAG = 'P';
const CHECKBOX_SELECTOR = 'input[type="checkbox"]';
const DIV_TAG = 'DIV';
const DEFAULT_ORPHAN_LIST_TAG = 'ul';
const ORDERED_LIST_START_ATTRIBUTE = 'start';

function getPrecedingListItem(list: HTMLElement): HTMLElement | null {
    const parent = list.parentElement;
    if (!parent) return null;

    const siblings = Array.from(parent.children);
    const index = siblings.indexOf(list);
    if (index === -1) return null;

    for (let i = index - 1; i >= 0; i -= 1) {
        const candidate = siblings[i] as HTMLElement;
        if (candidate.tagName === LI_TAG) return candidate;
    }
    return null;
}

/**
 * Outlook and other editors sometimes emit sub-lists as siblings of the parent
 * list instead of children of the preceding <li>. Turndown interprets this as a
 * new top-level list, breaking ordered numbering. This helper re-nests those
 * orphaned lists under the nearest preceding list item before conversion.
 */
export function fixOrphanNestedLists(body: HTMLElement): void {
    const lists = body.querySelectorAll<HTMLElement>('ul, ol');
    lists.forEach((list) => {
        const parent = list.parentElement;
        if (!parent) return;
        if (parent.tagName === LI_TAG) return;
        if (!LIST_TAGS.has(parent.tagName)) return;

        const previousElement = list.previousElementSibling as HTMLElement | null;
        const targetLi =
            (previousElement && previousElement.tagName === LI_TAG && previousElement) || getPrecedingListItem(list);

        if (targetLi) {
            targetLi.appendChild(list);
            return;
        }

        const ownerDocument = list.ownerDocument;
        const wrapper = ownerDocument.createElement('li');
        parent.insertBefore(wrapper, list);
        wrapper.appendChild(list);
    });
}

function isIgnorableNode(node: ChildNode): boolean {
    if (node.nodeType === Node.COMMENT_NODE) return true;
    return node.nodeType === Node.TEXT_NODE && (node.textContent?.trim() ?? '') === '';
}

function isTaskDiv(element: HTMLElement): boolean {
    if (element.tagName !== DIV_TAG) return false;

    const first = Array.from(element.childNodes).find((node) => !isIgnorableNode(node));
    return !!first && isElement(first) && first.matches(CHECKBOX_SELECTOR);
}

/**
 * Turndown adds blank lines around paragraphs and task divs such as Joplin's
 * checkbox wrapper. Unwrap a single block for tight lists, allowing nested
 * lists after it. Keep boundaries around other blocks and loose text.
 */
export function unwrapTightListItemBlocks(body: HTMLElement): void {
    const listItems = body.querySelectorAll<HTMLElement>('li');
    listItems.forEach((listItem) => {
        const [block, ...rest] = Array.from(listItem.childNodes).filter((node) => !isIgnorableNode(node));
        if (!block || !isHtmlElement(block)) return;
        if (block.tagName !== P_TAG && !isTaskDiv(block)) return;
        if (!rest.every((node) => LIST_TAGS.has(node.nodeName))) return;

        unwrapElement(block);
    });
}

/**
 * Returns the immediately following sibling of `list` when it is a list of the same
 * type that can absorb `list`'s items, or null when the lists must stay separate.
 * Whitespace and comments between the two are ignored, but any other content means
 * the lists are not adjacent.
 */
function getMergeableSiblingList(list: HTMLElement): HTMLElement | null {
    let candidate: ChildNode | null = list.nextSibling;
    while (candidate && isIgnorableNode(candidate)) {
        candidate = candidate.nextSibling;
    }

    if (!candidate || candidate.nodeType !== Node.ELEMENT_NODE) return null;

    const sibling = candidate as HTMLElement;
    if (sibling.tagName !== list.tagName) return null;
    // A `start` attribute means the author asked for a distinct numbering sequence; merging would
    // renumber the items and discard it. Mirrors the ordinal handling in the Turndown list item rule.
    if (sibling.hasAttribute(ORDERED_LIST_START_ATTRIBUTE)) return null;

    return sibling;
}

/**
 * Word and Outlook frequently emit a run of single-item lists instead of one list
 * with several items. Turndown separates sibling lists with a blank line, so the
 * paste reads as a loose list even though each item is tight. Merging the runs into
 * a single list restores the intended structure.
 *
 * Only applied when tight lists are forced: without that setting the sibling lists
 * are preserved as authored.
 */
export function mergeAdjacentLists(body: HTMLElement): void {
    const lists = Array.from(body.querySelectorAll<HTMLElement>('ul, ol'));
    const absorbed = new WeakSet<HTMLElement>();

    lists.forEach((list) => {
        if (absorbed.has(list)) return;

        let sibling = getMergeableSiblingList(list);
        while (sibling) {
            while (sibling.firstChild) {
                list.appendChild(sibling.firstChild);
            }
            absorbed.add(sibling);
            sibling.remove();
            sibling = getMergeableSiblingList(list);
        }
    });
}

/**
 * Some editors (e.g., OneNote) wrap ordered lists inside unordered list tags, producing
 * invalid HTML like: <ul><p>...</p><ol>...</ol></ul>
 *
 * According to the HTML spec, <ul> and <ol> elements can only contain <li> elements
 * as direct children. When Turndown encounters these invalid wrappers, it produces
 * incorrect Markdown like "- 1. item" (both UL and OL markers).
 *
 * This helper detects and unwraps such invalid list wrappers by promoting their
 * children to siblings, allowing proper conversion. It also wraps any orphaned
 * <li> elements that end up outside of a list after unwrapping.
 */
export function unwrapInvalidListWrappers(body: HTMLElement): void {
    // Convert to array to avoid live collection issues during DOM modification
    const lists = Array.from(body.querySelectorAll<HTMLElement>('ul, ol'));

    lists.forEach((list) => {
        const children = Array.from(list.children);

        // Check if any direct children are not <li> elements (which is invalid HTML)
        const hasInvalidChildren = children.some((child) => child.tagName !== LI_TAG);

        // Check if this list has ANY valid <li> children
        const hasAnyValidChildren = children.some((child) => child.tagName === LI_TAG);

        // Only unwrap if the list has invalid children AND no valid children.
        // This means it's a pure wrapper (e.g., <ul><p>...</p><ol>...</ol></ul>).
        // If it has BOTH valid and invalid children, it's a real list with orphaned sublists,
        // and those cases are handled by fixOrphanNestedLists (not here).
        if (hasInvalidChildren && !hasAnyValidChildren) {
            unwrapElement(list);
        }
    });

    // After unwrapping invalid lists, we may have orphaned <li> elements that are no longer
    // inside a list. Preserve their list semantics by wrapping consecutive orphaned items.
    const orphanedListItems = Array.from(body.querySelectorAll<HTMLElement>('li'));
    orphanedListItems.forEach(wrapOrphanedListItem);
}

/** Whitespace-only text and comments, which may sit between consecutive orphaned items. */
function isSkippableNode(node: ChildNode): boolean {
    if (node.nodeType === Node.COMMENT_NODE) return true;
    return node.nodeType === Node.TEXT_NODE && (node.textContent?.trim() ?? '') === '';
}

function isSiblingListItem(node: ChildNode, parent: HTMLElement): node is HTMLElement {
    if (node.nodeType !== Node.ELEMENT_NODE) return false;
    const element = node as HTMLElement;
    return element.tagName === LI_TAG && element.parentElement === parent;
}

/**
 * Wrap an <li> outside any list, plus the consecutive sibling <li>s after it, in a new list.
 * Items already inside a <ul>/<ol> (including ones collected by an earlier call) are left alone.
 */
function wrapOrphanedListItem(li: HTMLElement): void {
    const parent = li.parentElement;
    if (!parent) return;

    // If the <li> is inside a <ul> or <ol>, it's not orphaned
    if (LIST_TAGS.has(parent.tagName)) return;

    const wrapper = li.ownerDocument.createElement(DEFAULT_ORPHAN_LIST_TAG);
    parent.insertBefore(wrapper, li);

    let current: ChildNode | null = li;
    while (current) {
        const next: ChildNode | null = current.nextSibling;
        if (!isSkippableNode(current)) {
            if (!isSiblingListItem(current, parent)) break;
            wrapper.appendChild(current);
        }
        current = next;
    }
}
