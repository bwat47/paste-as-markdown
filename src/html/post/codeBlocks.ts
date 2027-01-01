/**
 * Generic normalization of code blocks copied from various sites (GitHub, GitLab, Bitbucket, Google style, etc.).
 * Responsibilities (post-sanitization):
 *  - Collapse known wrapper containers (e.g. .highlight, .snippet-clipboard-content, .sourceCode, figure.highlight)
 *    so the structure is a simple <pre><code>…</code></pre>
 *  - Ensure each <pre> has one <code> child, merging line or token fragments in document order
 *  - Remove non-code UI/tool elements (copy buttons, toolbars) that would interfere with Turndown
 *  - Remove now-empty code blocks (after neutralization & span stripping earlier) to avoid emitting empty fences
 *  - Infer language from common class patterns and apply a normalized class="language-xxx" (aliases mapped)
 */

import { findTopLevelCodeElements, isElement, isHtmlElement, isTextNode, onlyContains } from '../shared/dom';
import { isHighlightLanguage } from './highlightLanguages';

/** Attribute used to carry a collapsed wrapper's classes onto the <pre> for later language inference. */
const WRAPPER_CLASSES_ATTR = 'data-pam-wrapper-classes';

/** A `highlight` or `highlight-*` class anywhere in a class list (e.g. `foo highlight-source-js`). */
const HIGHLIGHT_CLASS_IN_LIST = /\bhighlight(?:-|$)/i;

/** A single class token that is `highlight` or `highlight-*` (matches `highlight-js`, not `highlighter`). */
const HIGHLIGHT_CLASS = /^highlight(?:-|$)/i;

const CLASS_SEPARATOR = /\s+/;

/** How many ancestors to walk when looking for language labels / wrapper class hints. */
const MAX_ANCESTOR_DEPTH = 3;

/** Colon variants (ASCII and fullwidth) that may trail a language label, e.g. `js:` / `js：`. */
const LABEL_COLON_CHARS = new Set([':', '：']);

/** Block-level wrappers that visually separate line-oriented `<code>` elements inside a `<pre>`. */
const CODE_BLOCK_WRAPPER_TAGS = new Set([
    'address',
    'article',
    'aside',
    'blockquote',
    'dd',
    'div',
    'dl',
    'dt',
    'figcaption',
    'figure',
    'footer',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'header',
    'hgroup',
    'li',
    'main',
    'nav',
    'ol',
    'p',
    'pre',
    'section',
    'tr',
    'ul',
]);

/**
 * Class patterns that expose a language name in capture group 1, ordered by specificity.
 *
 * The `language-`/`lang-` names end on `[A-Za-z0-9+#]` rather than `\b` so punctuated languages survive:
 * `\b` cannot match after `+` or `#`, so `language-c++` would otherwise backtrack and truncate to `c`.
 * Requiring a token character last also keeps a trailing separator out of the capture (`language-js-` becomes `js`).
 */
const LANGUAGE_CLASS_PATTERNS: readonly RegExp[] = [
    /\blanguage-([\w+#.-]*[A-Za-z0-9+#])/g,
    /\blang-([\w+#.-]*[A-Za-z0-9+#])/g,
    /\bhighlight-source-([a-z0-9]+)\b/gi,
    /\bhighlight-(?:text-)?([a-z0-9]+)(?:-basic)?\b/gi,
    /\bbrush:\s*([a-z0-9]+)\b/gi,
    /\bprettyprint\s+lang-([a-z0-9]+)\b/gi,
    /\bhljs-([a-z0-9]+)\b/gi,
    /\bcode-([a-z0-9]+)\b/gi,
];

/**
 * Maps common language aliases to the name Joplin's highlighter expects.
 *
 * A `null` value marks a token that looks like a language but carries no highlighting intent
 * (generic wrapper/tooling classes such as `code` or `container`), so the fence is emitted bare.
 */
const LANGUAGE_ALIASES: Readonly<Record<string, string | null>> = {
    js: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    ts: 'typescript',
    py: 'python',
    rb: 'ruby',
    cxx: 'cpp',
    'c++': 'cpp',
    'c#': 'csharp',
    cs: 'csharp',
    sh: 'bash',
    shell: 'bash',
    zsh: 'bash',
    htm: 'html',
    md: 'markdown',
    yml: 'yaml',
    tml: 'toml',
    rs: 'rust',
    golang: 'go',
    kt: 'kotlin',
    docker: 'dockerfile',
    plain: 'txt', //txt works to disable syntax highlighting in both joplin md editor and veiwer, text/plaintext only works in viewer
    plain_text: 'txt',
    plaintext: 'txt',
    text: 'txt',
    default: null,
    none: null,
    auto: null,
    container: null,
    code: null,
    source: null,
    sourcecode: null,
};

/** Outcome of scanning an element's previous siblings for a language label. */
type LabelScanResult =
    | { status: 'found'; language: string }
    | { status: 'blocked' } // a sibling carries real content, so no label can precede this block
    | { status: 'continue' };

export function normalizeCodeBlocks(body: HTMLElement): void {
    convertCodeMirrorEditors(body);
    const pres = findAndUnwrapCodeBlocks(body);
    pres.forEach((pre) => {
        ensureCodeElement(pre);
        mergeCodeElements(pre);
        removeUIElements(pre);
        removeAdjacentUIContainers(pre);
        const code = pre.querySelector('code')!;
        trimCodeWhitespace(code);
        if (isEmptyCodeBlock(code)) {
            pre.remove();
            return;
        }
        normalizeLanguageClass(pre, code);
    });
}

function convertCodeMirrorEditors(body: HTMLElement): void {
    const editors = Array.from(body.querySelectorAll('.cm-editor'));
    editors.forEach((editor) => {
        const content = editor.querySelector('.cm-content');
        if (!content) return;
        const lineElements = Array.from(content.querySelectorAll('.cm-line'));
        if (lineElements.length === 0) return;

        const lines = lineElements.map((line) => extractCodeMirrorLineText(line));
        const meaningfulContent = lines.some((line) => line.trim() !== '');
        if (!meaningfulContent) return;

        const documentRef = editor.ownerDocument;
        const pre = documentRef.createElement('pre');
        const code = documentRef.createElement('code');
        code.textContent = lines.join('\n');
        pre.appendChild(code);

        const parent = editor.parentElement;
        if (parent && onlyContains(parent, editor)) {
            parent.replaceWith(pre);
        } else {
            editor.replaceWith(pre);
        }
    });
}

function extractCodeMirrorLineText(line: Element): string {
    let text = '';
    for (const node of Array.from(line.childNodes)) {
        if (isTextNode(node)) {
            text += node.textContent || '';
        } else if (isElement(node)) {
            if (node.tagName.toLowerCase() === 'br') {
                continue;
            }
            text += extractCodeMirrorLineText(node);
        }
    }
    return text;
}

function findAndUnwrapCodeBlocks(body: HTMLElement): HTMLElement[] {
    const selectors = [
        'div.highlight',
        'div[class^="highlight-"]',
        'div[class*=" highlight-"]',
        'div.snippet-clipboard-content',
        'div.sourceCode',
        'figure.highlight',
        'figure[class^="highlight-"]',
        'figure[class*=" highlight-"]',
        'pre',
    ];
    const wrappers = Array.from(body.querySelectorAll<HTMLElement>(selectors.join(', ')));
    const pres: HTMLElement[] = [];
    for (const wrapperEl of wrappers) {
        const pre = unwrapCodeBlock(wrapperEl);
        if (pre) pres.push(pre);
    }
    return pres;
}

/**
 * Resolve a matched wrapper (or bare <pre>) to its <pre>, recording the wrapper's classes on it
 * and collapsing the wrapper when it holds nothing else. Returns null when there is no <pre>.
 */
function unwrapCodeBlock(wrapperEl: HTMLElement): HTMLElement | null {
    const pre =
        wrapperEl.tagName.toLowerCase() === 'pre' ? wrapperEl : (wrapperEl.querySelector('pre') as HTMLElement | null);
    if (!pre) return null;
    const wrapperClasses = wrapperEl.getAttribute('class');
    if (wrapperClasses) appendWrapperClasses(pre, wrapperClasses);
    if (pre !== wrapperEl) detachPreFromWrapper(wrapperEl, pre);
    return pre;
}

function appendWrapperClasses(pre: HTMLElement, wrapperClasses: string): void {
    const existing = pre.getAttribute(WRAPPER_CLASSES_ATTR);
    pre.setAttribute(WRAPPER_CLASSES_ATTR, existing ? `${existing} ${wrapperClasses}` : wrapperClasses);
}

/**
 * Replace a wrapper with its <pre> when the wrapper contains only that block. Otherwise keep the
 * wrapper (it holds other content) but drop its highlight classes so it is not treated as code.
 */
function detachPreFromWrapper(wrapperEl: HTMLElement, pre: HTMLElement): void {
    const parent = wrapperEl.parentElement;
    if (parent && onlyContains(wrapperEl, pre)) {
        parent.replaceChild(pre, wrapperEl);
    } else if (HIGHLIGHT_CLASS_IN_LIST.test(wrapperEl.className)) {
        wrapperEl.className = wrapperEl.className
            .split(CLASS_SEPARATOR)
            .filter((cls) => cls && !HIGHLIGHT_CLASS.test(cls))
            .join(' ');
    }
}

function ensureCodeElement(pre: HTMLElement): void {
    let code = pre.querySelector('code');
    if (!code) {
        code = pre.ownerDocument.createElement('code');
        while (pre.firstChild) code.appendChild(pre.firstChild);
        pre.appendChild(code);
    }
}

/**
 * Collapses multiple top-level `<code>` elements inside a `<pre>` (such as one `<code>` per line)
 * into a single `<code>` child so Turndown's fenced-code rule sees the full block.
 */
function mergeCodeElements(pre: HTMLElement): void {
    const codes = findTopLevelCodeElements(pre);
    if (codes.length <= 1) return;

    const primary = codes[0]!;
    const mergedText = collectCodeBlockText(pre);
    mergeElementClasses(primary, codes);
    primary.textContent = mergedText;
    pre.replaceChildren(primary);
}

/** Gutter labels and controls outside the code itself, e.g. <span class="line-number">1</span>. */
const CODE_UI_SELECTOR =
    '.line-number, .lineno, .line-numbers-rows, .code-toolbar, .toolbar, .codeblock-button-wrapper, .copy-button, .copy-code, .fullscreen';

function isCodeUiElement(element: Element): boolean {
    return element.localName !== 'code' && element.matches(CODE_UI_SELECTOR) && !element.querySelector('code');
}

function isAdjacentBlockRow(node: Node | null): boolean {
    return !!node && isElement(node) && CODE_BLOCK_WRAPPER_TAGS.has(node.localName) && !isCodeUiElement(node);
}

/** Block rows supply their own line breaks. Preserve indentation before inline content. */
function readCodeText(node: Text): string {
    const { data, previousSibling, nextSibling } = node;
    if (!data.trim() && isAdjacentBlockRow(nextSibling)) return '';
    if (!isAdjacentBlockRow(previousSibling)) return data;
    if (!nextSibling && !data.trim()) return '';
    return data.startsWith('\n') ? data.slice(1) : data;
}

/**
 * Collect the entire <pre> in document order so operators, indentation and breaks outside
 * <code> survive. Each block ends a line, including empty rows and rows containing only <br>.
 */
function collectCodeBlockText(parent: Element): string {
    let text = '';
    for (const child of Array.from(parent.childNodes)) {
        if (isTextNode(child)) {
            text += readCodeText(child);
            continue;
        }
        if (!isElement(child) || isCodeUiElement(child)) continue;
        const content = child.localName === 'br' ? '\n' : collectCodeBlockText(child);
        if (!CODE_BLOCK_WRAPPER_TAGS.has(child.localName)) {
            text += content;
            continue;
        }

        if (text && !text.endsWith('\n')) text += '\n';
        text += content.endsWith('\n') ? content : content + '\n';
    }
    return text;
}

function mergeElementClasses(target: HTMLElement, elements: readonly HTMLElement[]): void {
    const seen = new Set<string>();
    const classes: string[] = [];
    for (const element of elements) {
        for (const token of element.className.split(CLASS_SEPARATOR)) {
            if (token && !seen.has(token)) {
                seen.add(token);
                classes.push(token);
            }
        }
    }
    if (classes.length > 0) {
        target.className = classes.join(' ');
    }
}

function removeUIElements(pre: HTMLElement): void {
    // Ensure the <pre> contains a direct <code> child; if code is nested inside wrappers,
    // hoist the first descendant <code> to be the sole code child before stripping UI wrappers.
    let code: HTMLElement | null = null;
    for (const child of Array.from(pre.children)) {
        if (child.tagName.toLowerCase() === 'code') {
            code = child as HTMLElement;
            break;
        }
    }
    if (!code) {
        const descendant = pre.querySelector('code');
        if (descendant) {
            // Move the descendant code to be the only relevant child of <pre>
            while (pre.firstChild) pre.removeChild(pre.firstChild);
            pre.appendChild(descendant);
            code = descendant;
        }
    }
    if (!code) return;
    for (const child of Array.from(pre.children)) {
        if (child !== code && shouldRemoveUIElement(child)) child.remove();
    }
}

function shouldRemoveUIElement(element: Element): boolean {
    if (element.tagName === 'SPAN') {
        const text = element.textContent;
        if (text.replace(/\s+/g, '') === '') {
            return true;
        }
    }
    return (
        /codeblock-button-wrapper|copy|fullscreen|toolbar/i.test(element.className) ||
        element.tagName === 'DIV' ||
        element.tagName === 'BUTTON'
    );
}

function removeAdjacentUIContainers(pre: HTMLElement): void {
    let sibling: Element | null = pre.previousElementSibling;
    let attempts = 0;
    while (sibling && attempts < 3) {
        if (!isHtmlElement(sibling)) {
            sibling = sibling.previousElementSibling;
            continue;
        }
        if (!isUiToolbarWrapper(sibling)) {
            break;
        }
        sibling.remove();
        attempts += 1;
        sibling = pre.previousElementSibling;
    }
}

function isUiToolbarWrapper(element: HTMLElement): boolean {
    if (element.querySelector('pre, code')) {
        return false;
    }
    const className = element.className || '';
    if (
        /\b(?:copy|clipboard|code[-_]?header|code[-_]?toolbar|snippet-controls|code-actions|toolbar)\b/i.test(className)
    ) {
        return true;
    }
    const button = element.querySelector('button, [role="button"]');
    if (button) {
        const buttonClasses = button.className || '';
        if (/\bcopy|clipboard\b/i.test(buttonClasses)) {
            return true;
        }
        const label = normalizeNbsp(button.textContent).trim().toLowerCase();
        if (label === 'copy' || label.startsWith('copy ')) {
            return true;
        }
    }
    const text = normalizeNbsp(element.textContent).trim().toLowerCase();
    return text === 'copy' || text === 'copy code';
}

function trimCodeWhitespace(code: HTMLElement): void {
    const text = code.textContent;
    if (!text) return;
    const lines = text.split(/\r?\n/);
    while (lines[0]?.trim() === '') {
        lines.shift();
    }
    while (lines.at(-1)?.trim() === '') {
        lines.pop();
    }
    const trimmed = lines.join('\n');
    if (trimmed !== text) {
        code.textContent = trimmed;
    }
}

function isEmptyCodeBlock(code: HTMLElement): boolean {
    return !code.textContent || code.textContent.replace(/\s+/g, '') === '';
}

function normalizeLanguageClass(pre: HTMLElement, code: HTMLElement): void {
    const labelLanguage = consumeLanguageLabel(pre);
    const languageFromClasses = inferLanguageFromClasses(pre, code);
    // Priority: class-based detection > label-based detection
    // Rationale: Classes are explicit semantic markers, labels might be decorative headers
    const language = languageFromClasses ?? labelLanguage;
    // Remove existing language markers regardless of inference result so we don't leak invalid fences
    const cleaned = code.className
        .split(/\s+/)
        .filter((c) => c && !/^lang(?:uage)?-/i.test(c) && !/^highlight-source-/i.test(c));
    const cleanedClass = cleaned.join(' ');
    if (cleanedClass) {
        code.className = cleanedClass;
    } else {
        code.removeAttribute('class');
    }
    if (!language) return;
    if (!code.classList.contains(`language-${language}`)) {
        code.classList.add(`language-${language}`);
    }
}

function consumeLanguageLabel(pre: HTMLElement): string | null {
    let current = pre;
    for (let depth = 0; depth < MAX_ANCESTOR_DEPTH; depth++) {
        const scan = scanPreviousSiblingsForLabel(current);
        if (scan.status === 'found') return scan.language;
        if (scan.status === 'blocked') return null;
        const parent: HTMLElement | null = current.parentElement;
        if (!parent || !onlyContains(parent, current)) {
            break;
        }
        current = parent;
    }
    return null;
}

/** Walks backwards over `element`'s siblings looking for a bare language label, consuming it when found. */
function scanPreviousSiblingsForLabel(element: HTMLElement): LabelScanResult {
    let sibling: Element | null = element.previousElementSibling;
    while (sibling) {
        if (isHtmlElement(sibling)) {
            const language = extractLanguageFromLabelElement(sibling);
            if (language) {
                consumeLabelElement(sibling);
                return { status: 'found', language };
            }
            if (hasMeaningfulText(sibling)) {
                return { status: 'blocked' };
            }
        }
        sibling = sibling.previousElementSibling;
    }
    return { status: 'continue' };
}

function consumeLabelElement(label: HTMLElement): void {
    const parent = label.parentElement;
    label.remove();
    if (parent) {
        removeEmptyAncestors(parent);
    }
}

function extractLanguageFromLabelElement(element: HTMLElement): string | null {
    const tag = element.tagName.toLowerCase();
    if (tag !== 'div' && tag !== 'span') {
        return null;
    }
    const content = element.textContent;
    if (!content) {
        return null;
    }
    const trimmed = normalizeNbsp(content).trim();
    if (!trimmed) {
        return null;
    }
    const withoutTrailingColon = stripTrailingColons(trimmed).trim();
    if (!withoutTrailingColon || /\s/.test(withoutTrailingColon)) {
        return null;
    }
    const normalized = normalizeLangAlias(withoutTrailingColon);
    if (!normalized) {
        return null;
    }
    if (!isHighlightLanguage(normalized)) {
        return null;
    }
    return normalized;
}

/**
 * Drops trailing colon characters, e.g. `js::` becomes `js`.
 * Done with an index scan rather than a `/[:：]+$/` replace, which backtracks quadratically on long inputs.
 */
function stripTrailingColons(text: string): string {
    let end = text.length;
    while (end > 0 && LABEL_COLON_CHARS.has(text.charAt(end - 1))) {
        end -= 1;
    }
    return text.slice(0, end);
}

function hasMeaningfulText(element: HTMLElement): boolean {
    const content = element.textContent;
    const text = normalizeNbsp(content).trim();
    return text.length > 0;
}

function removeEmptyAncestors(start: HTMLElement): void {
    let current = start;
    for (let depth = 0; depth < MAX_ANCESTOR_DEPTH; depth++) {
        if (current.tagName === 'BODY' || current.tagName === 'HTML') {
            break;
        }
        if (current.children.length > 0) break;
        const content = current.textContent;
        const text = normalizeNbsp(content).trim();
        if (text) break;
        const parent = current.parentElement;
        current.remove();
        if (!parent) break;
        current = parent;
    }
}

function inferLanguageFromClasses(pre: HTMLElement, code: HTMLElement): string | null {
    const classBlob = collectClassSources(pre, code).join(' ');
    for (const pattern of LANGUAGE_CLASS_PATTERNS) {
        const language = matchLanguageInClasses(classBlob, pattern);
        if (language) return language;
    }
    return null; // Don't guess language from content, joplin already does this when language not specified
}

/** Collects class strings from the block itself plus a few ancestors, consuming the wrapper hints it reads. */
function collectClassSources(pre: HTMLElement, code: HTMLElement): string[] {
    const sources: string[] = [];
    const collect = (el: Element | null, consumeWrapperHint = false) => {
        if (!el) return;
        const cls = el.getAttribute('class');
        if (cls) sources.push(cls);
        const wrapperHint = el.getAttribute(WRAPPER_CLASSES_ATTR);
        if (wrapperHint) {
            sources.push(wrapperHint);
            if (consumeWrapperHint) {
                el.removeAttribute(WRAPPER_CLASSES_ATTR);
            }
        }
    };
    collect(pre, true);
    collect(code, true);
    // also walk up a few ancestors for wrapper language hints, stopping before document roots
    let parent: Element | null = pre.parentElement;
    for (let i = 0; i < MAX_ANCESTOR_DEPTH && parent; i++) {
        if (parent.tagName === 'BODY' || parent.tagName === 'HTML') break;
        collect(parent);
        parent = parent.parentElement;
    }
    return sources;
}

/** Returns the first match of `pattern` that maps to a known highlight language, e.g. `language-js` becomes `javascript`. */
function matchLanguageInClasses(classBlob: string, pattern: RegExp): string | null {
    for (const match of classBlob.matchAll(pattern)) {
        // Every LANGUAGE_CLASS_PATTERNS expression requires capture group 1.
        const normalized = normalizeLangAlias(match[1]!);
        if (normalized && isHighlightLanguage(normalized)) {
            return normalized;
        }
    }
    return null;
}

function normalizeLangAlias(raw: string): string | null {
    const l = raw.toLowerCase();
    if (Object.hasOwn(LANGUAGE_ALIASES, l)) {
        return LANGUAGE_ALIASES[l] ?? null;
    }
    if (!/^[a-z0-9+#_.-]{1,40}$/.test(l)) {
        return null;
    }
    return l;
}

function normalizeNbsp(text: string | null | undefined): string {
    return (text ?? '').replace(/\u00A0/g, ' ');
}
