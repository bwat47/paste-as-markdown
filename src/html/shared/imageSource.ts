/**
 * Classification of image `src` values that Joplin can render or convert into resources.
 *
 * Recognized forms:
 * - `:/0123abcd...` existing Joplin resource
 * - `data:image/png;base64,...` inline data
 * - `https://example.com/a.png` / `http://...` remote URL
 *
 * Anything else (relative paths such as `_images/a.png`, `file:`, `blob:`, `cid:`) is unrenderable.
 */
type ImageSource = { kind: 'resource' | 'data' | 'remote'; url: string };

const RESOURCE_PREFIX = ':/';
const DATA_PREFIX = 'data:';
const HTTPS_PREFIX = 'https://';
const HTTP_PREFIX = 'http://';

/** Classify an image `src`, returning `null` when Joplin cannot render it. */
export function parseImageSource(raw: string | null): ImageSource | null {
    if (!raw) return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith(RESOURCE_PREFIX)) return { kind: 'resource', url: trimmed };
    const lower = trimmed.toLowerCase();
    if (lower.startsWith(DATA_PREFIX)) return { kind: 'data', url: trimmed };
    if (lower.startsWith(HTTPS_PREFIX) || lower.startsWith(HTTP_PREFIX)) return { kind: 'remote', url: trimmed };
    return null;
}
