const HTTP_URL = /^https?:\/\//i;
/** Elements that are visible without text. Every other element left by the sanitizer is decorative when empty. */
const TEXTLESS_CONTENT_SELECTOR = 'img, input';

/**
 * Unwrap anchors that only wrap converted image resources so the resulting Markdown
 * does not leave resource-backed images as clickable external links.
 */
export function unwrapAllConvertedImageLinks(body: HTMLElement): void {
    const imgs = Array.from(body.querySelectorAll<HTMLImageElement>('img[data-pam-converted="true"]'));
    imgs.forEach((img) => {
        img.removeAttribute('data-pam-converted');
        unwrapConvertedImageLink(img);
    });
}

/** Replace the image's external link with the image, unless the link holds other visible content. */
function unwrapConvertedImageLink(img: HTMLImageElement): void {
    const anchor = img.closest('a');
    if (!anchor || !HTTP_URL.test(anchor.getAttribute('href') ?? '')) return;

    const hasOtherContent =
        !!anchor.textContent.trim() || anchor.querySelectorAll(TEXTLESS_CONTENT_SELECTOR).length > 1;
    if (!hasOtherContent) anchor.replaceWith(img);
}
