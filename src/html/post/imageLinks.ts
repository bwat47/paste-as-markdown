import { unwrapElement } from '../shared/dom';

/** Elements that are visible without text. Every other element left by the sanitizer is decorative when empty. */
const TEXTLESS_CONTENT_SELECTOR = 'img, input';
/** Inline formatting whose Markdown delimiters cannot span the paragraph break around a moved image. */
const DELIMITED_WRAPPER_SELECTOR = 'strong, b, em, i, s, del, ins, mark, sub, sup';
/** Inline wrappers that produce no Markdown of their own. */
const TRANSPARENT_WRAPPER_SELECTOR = 'span, u';

/**
 * Move converted image resources out of links, keeping a link only if it has other visible content.
 *
 * Joplin's Markdown editor only renders resource images that are alone on their line, so images that
 * shared a link with other content each become a paragraph before it:
 * `<a href="url"><img>Caption</a>` becomes `<p><img></p><a href="url">Caption</a>`.
 * An image that was the link's only content replaces it in place, like an image that was never linked.
 */
export function unwrapAllConvertedImageLinks(body: HTMLElement): void {
    const imagesByAnchor = new Map<Element, Element[]>();
    body.querySelectorAll('img[data-pam-converted="true"]').forEach((img) => {
        img.removeAttribute('data-pam-converted');
        const anchor = img.closest('a[href]');
        if (!anchor) return;
        const images = imagesByAnchor.get(anchor) ?? [];
        images.push(img);
        imagesByAnchor.set(anchor, images);
    });
    imagesByAnchor.forEach((images, anchor) => moveImagesOutOfLink(anchor, images));
}

function moveImagesOutOfLink(anchor: Element, images: Element[]): void {
    images.forEach((img) => img.remove());
    const keepLink = hasVisibleContent(anchor);

    if (!keepLink && images.length === 1) {
        anchor.replaceWith(...images);
        return;
    }

    findParagraphInsertionPoint(anchor).before(...images.map(wrapInParagraph));
    if (!keepLink) anchor.remove();
}

function hasVisibleContent(anchor: Element): boolean {
    return !!anchor.textContent.trim() || !!anchor.querySelector(TEXTLESS_CONTENT_SELECTOR);
}

/**
 * Find the element before which a paragraph can be inserted without splitting inline formatting.
 * Enclosing transparent wrappers are removed rather than climbed, so text before the link stays before
 * the image, and because Turndown can trim the paragraph break at the edge of an inline element.
 */
function findParagraphInsertionPoint(anchor: Element): Element {
    let insertionPoint = anchor;
    for (let parent = anchor.parentElement; parent; parent = insertionPoint.parentElement) {
        if (parent.matches(TRANSPARENT_WRAPPER_SELECTOR)) {
            unwrapElement(parent);
        } else if (parent.matches(DELIMITED_WRAPPER_SELECTOR)) {
            insertionPoint = parent;
        } else {
            break;
        }
    }
    return insertionPoint;
}

function wrapInParagraph(img: Element): HTMLParagraphElement {
    const paragraph = img.ownerDocument.createElement('p');
    paragraph.append(img);
    return paragraph;
}
