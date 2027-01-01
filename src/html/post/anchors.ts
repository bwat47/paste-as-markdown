import { onlyContains, unwrapElement } from '../shared/dom';

/**
 * Tags that force a line break in Markdown output and therefore cannot survive inside a link.
 * Restricted to tags the sanitizer allows through (see SANITIZER_ALLOWED_TAGS_BASE): anything
 * else is already unwrapped by DOMPurify before this post-sanitize pass runs. Table internals
 * are listed too, since unwrapping only <table> would leave rows for Turndown's GFM table rules,
 * and <br> because Turndown emits a hard break for it just as readily inside link text.
 */
const LINE_BREAKING_TAGS = [
    'p',
    'div',
    'address',
    'article',
    'aside',
    'footer',
    'header',
    'hgroup',
    'main',
    'nav',
    'section',
    'blockquote',
    'pre',
    'ul',
    'ol',
    'li',
    'dl',
    'dt',
    'dd',
    'figure',
    'figcaption',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'hr',
    'table',
    'caption',
    'thead',
    'tbody',
    'tfoot',
    'tr',
    'th',
    'td',
    'br',
] as const;
const LINE_BREAKING_SELECTOR = LINE_BREAKING_TAGS.join(', ');
const LINE_BREAK_BOUNDARY_SEPARATOR = ' ';

/**
 * Analyze an anchor element to determine permalink / heading context.
 */
function analyzeAnchor(node: HTMLElement): {
    isPermalink: boolean;
    /** The heading that is the anchor's only content, if any. */
    wrappedHeading: Element | null;
} {
    const clsRaw = node.getAttribute('class') || '';
    const classes = clsRaw ? clsRaw.split(/\s+/).filter(Boolean) : [];
    const hasAnchorClass = classes.includes('anchor');
    const hasHeaderlinkClass = classes.includes('headerlink');
    const href = (node.getAttribute('href') || '').trim();
    const id = (node.getAttribute('id') || '').trim();
    const text = (node.textContent || '').trim();
    const title = (node.getAttribute('title') || '').trim();

    // Common permalink indicators used by GitHub, Sphinx, MkDocs, etc.
    const isPermalinkText = text.length <= 2 && /^[¶#🔗§]*$/u.test(text);
    const isPermalinkClass = hasAnchorClass || hasHeaderlinkClass;
    const hashIndex = href.indexOf('#');
    const hasFragment = hashIndex !== -1 && hashIndex < href.length - 1;
    const isPermalinkHref = hasFragment;
    const isPermalinkId = id.startsWith('user-content-');
    const isPermalinkTitle = title.toLowerCase().includes('permalink');

    const isPermalink =
        isPermalinkClass &&
        (isPermalinkHref || isPermalinkId) &&
        (text.length === 0 || isPermalinkText || isPermalinkTitle);
    const headingChild = node.firstElementChild;
    const wrapsHeading = !!headingChild && /^H[1-6]$/.test(headingChild.tagName) && onlyContains(node, headingChild);
    return { isPermalink, wrappedHeading: wrapsHeading ? headingChild : null };
}

/**
 * Remove links without text or an image. Runs after sanitization, so no other visible content
 * (such as an <svg> icon) can remain inside them.
 */
export function removeEmptyAnchors(body: HTMLElement): void {
    body.querySelectorAll('a[href]').forEach((anchor) => {
        if (!anchor.textContent.trim() && !anchor.querySelector('img')) anchor.remove();
    });
}

function startsWithWhitespace(node: Node): boolean {
    const text = node.textContent || '';
    return text.length > 0 && text.trimStart().length < text.length;
}

function endsWithWhitespace(node: Node): boolean {
    const text = node.textContent || '';
    return text.length > 0 && text.trimEnd().length < text.length;
}

/** Preserve the visual boundary around an element before removing it. */
function preserveBoundaryWhitespace(element: HTMLElement): void {
    const parent = element.parentNode;
    if (!parent) return;

    const previousSibling = element.previousSibling;
    const nextSibling = element.nextSibling;

    // A childless element (an empty icon <div>, a <br>) contributes no label content, but when it
    // separates two content runs it still represents a visual boundary. Avoid adding
    // leading/trailing spaces when it sits at either end.
    if (!element.hasChildNodes()) {
        if (
            previousSibling &&
            nextSibling &&
            !endsWithWhitespace(previousSibling) &&
            !startsWithWhitespace(nextSibling)
        ) {
            parent.insertBefore(element.ownerDocument.createTextNode(LINE_BREAK_BOUNDARY_SEPARATOR), element);
        }
        return;
    }

    if (previousSibling && !endsWithWhitespace(previousSibling) && !startsWithWhitespace(element)) {
        parent.insertBefore(element.ownerDocument.createTextNode(LINE_BREAK_BOUNDARY_SEPARATOR), element);
    }

    if (nextSibling && !endsWithWhitespace(element) && !startsWithWhitespace(nextSibling)) {
        parent.insertBefore(element.ownerDocument.createTextNode(LINE_BREAK_BOUNDARY_SEPARATOR), nextSibling);
    }
}

/**
 * Unwrap every line-breaking descendant of an anchor to prevent newlines in link syntax.
 * Markdown inline links cannot span blank lines, so a block inside an anchor breaks the link
 * regardless of whether it sits next to inline siblings, and a <br> splits the label across
 * lines: `<a href="url"><div></div><span>text</span></a>` becomes `<a href="url">text</a>`.
 */
function flattenLineBreakingElementsInAnchor(anchor: HTMLElement): void {
    // Static list in document order: unwrapping an outer block leaves its descendants in the
    // tree (re-parented to the anchor), so nested blocks are still unwrapped by later entries.
    const breakingElements = anchor.querySelectorAll<HTMLElement>(LINE_BREAKING_SELECTOR);
    breakingElements.forEach((el) => {
        preserveBoundaryWhitespace(el);
        unwrapElement(el);
    });
}

/**
 * Clean GitHub-style permalink anchors, heading links, and block-wrapping anchors.
 */
export function normalizeAnchors(body: HTMLElement): void {
    body.querySelectorAll('a').forEach(normalizeAnchor);
}

function normalizeAnchor(anchor: HTMLAnchorElement): void {
    const { isPermalink, wrappedHeading } = analyzeAnchor(anchor);
    if (isPermalink) {
        anchor.remove();
    } else if (wrappedHeading) {
        anchor.replaceWith(wrappedHeading);
    } else if (anchor.getAttribute('href')) {
        flattenLineBreakingElementsInAnchor(anchor);
    }
}
