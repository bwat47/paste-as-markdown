import type { Config } from 'dompurify';

// Centralized DOMPurify configuration so adjustments (e.g., adding 'sup','sub','del','mark')
// can be made in one place.
const SANITIZER_ALLOWED_TAGS_BASE = [
    'a',
    'p',
    'div',
    // Preserve semantic block boundaries so Turndown can retain paragraph separation.
    'address',
    'article',
    'aside',
    'footer',
    'header',
    'hgroup',
    'main',
    'nav',
    'section',
    'span',
    'strong',
    'em',
    'b',
    'i',
    'u',
    's',
    'sup',
    'sub',
    'del',
    'mark',
    'ins',
    // Allow <input> so the sanitizer hook can retain checkboxes for Turndown's GFM task list rule.
    // The hook removes every input whose sanitized type is not "checkbox".
    'input',
    'code',
    'pre',
    'ul',
    'ol',
    'li',
    'blockquote',
    'dl',
    'dt',
    'dd',
    'figure',
    'figcaption',
    'hr',
    'br',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    // 'caption' must be kept so the GFM plugin can place its content above the table; stripping the
    // tag would strand its text inside <table>. 'colgroup' and 'col' are deliberately absent: they
    // have no Markdown equivalent and the GFM plugin discards them.
    'table',
    'caption',
    'thead',
    'tbody',
    'tfoot',
    'tr',
    'th',
    'td',
];

// Add form-related attributes needed for checkbox detection (type, checked) for task lists.
const SANITIZER_ALLOWED_ATTRS_BASE = [
    'href',
    'name',
    'id',
    'title',
    'colspan',
    'class',
    'type',
    'checked',
    'start', // for ordered lists, to preserve numbering when converting to Markdown
];

// <picture> and <source> are deliberately absent: srcset is stripped, so only the <img> carries a
// usable source. Dropping the wrappers leaves the <img> in place.
const SANITIZER_IMAGE_TAGS = ['img'];
// Title is already included in SANITIZER_ALLOWED_ATTRS_BASE
const SANITIZER_IMAGE_ATTRS = ['src', 'alt', 'width', 'height'];

// URI validation is delegated to DOMPurify defaults. DOMPurify permits data: URIs only
// for its media-tag allowlist (DATA_URI_TAGS), including img.

export interface SanitizerConfigOptions {
    includeImages: boolean;
}

export function buildSanitizerConfig(opts: SanitizerConfigOptions): Config {
    return {
        ALLOWED_TAGS: opts.includeImages
            ? [...SANITIZER_ALLOWED_TAGS_BASE, ...SANITIZER_IMAGE_TAGS]
            : [...SANITIZER_ALLOWED_TAGS_BASE],
        ALLOWED_ATTR: opts.includeImages
            ? [...SANITIZER_ALLOWED_ATTRS_BASE, ...SANITIZER_IMAGE_ATTRS]
            : [...SANITIZER_ALLOWED_ATTRS_BASE],
        // No FORBID_TAGS/FORBID_ATTR: passing ALLOWED_TAGS/ALLOWED_ATTR replaces DOMPurify's
        // defaults rather than extending them, so anything absent from the lists above (script,
        // iframe, object, style, on* handlers, ...) is already dropped. Widening the allowlists
        // is therefore the only way to admit a tag or attribute — audit them, not a denylist.
        // Keep content of removed wrappers; script/style and their contents are dropped
        // via DOMPurify's FORBID_CONTENTS defaults.
        KEEP_CONTENT: true,
        // ARIA attributes have no Markdown equivalent
        ALLOW_ARIA_ATTR: false,
        // Prevent retaining data-* attributes which can store payloads
        ALLOW_DATA_ATTR: false,
    };
}
