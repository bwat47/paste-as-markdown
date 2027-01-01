import { isElement, isTextNode } from './dom';

/** Block-level wrappers that visually separate lines of code inside a `<pre>`. */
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
 * Controls and decorations that never hold code. Container classes such as `toolbar` and `fullscreen` are
 * left out because they can wrap the code itself, and a stray label is better than losing the block.
 */
const CODE_CONTROL_SELECTOR = '.line-numbers-rows, .codeblock-button-wrapper, .copy-button, .copy-code';

const LINE_NUMBER_SELECTOR = '.line-number, .lineno';

/**
 * Matches gutter text such as "12", "1\n2", "1." or "1 |", but not "12 foo()" or ")" from a class applied
 * to a whole row. The lookahead stops a digit run from being split, which would backtrack exponentially.
 */
const LINE_NUMBER_TEXT = /^\s*(?:\d+(?!\d)\s*(?:[.:|)]\s*)?)*$/;

/** Matches horizontal whitespace around block rows (e.g. `"  \n  "` -> `"\n"`), leaving only `\n` breaks. */
const NON_NEWLINE_CHARS = /[^\n]+/g;

export interface CodeText {
    text: string;
    /** The text ends with a block row whose line break has not been written to `text`. */
    pendingBreak: boolean;
}

function isCodeUiElement(element: Element): boolean {
    if (element.localName === 'code' || element.querySelector('code')) return false;
    return (
        element.matches(CODE_CONTROL_SELECTOR) ||
        (element.matches(LINE_NUMBER_SELECTOR) && LINE_NUMBER_TEXT.test(element.textContent))
    );
}

function isBlockRow(node: Node | null): boolean {
    return !!node && isElement(node) && CODE_BLOCK_WRAPPER_TAGS.has(node.localName) && !isCodeUiElement(node);
}

/** Drop HTML indentation around block rows, but keep line breaks and indentation before inline content. */
function readTextNode({ data, previousSibling, nextSibling }: Text): string {
    if (data.trim()) return data;
    const isRowIndentation = isBlockRow(nextSibling) || (!nextSibling && isBlockRow(previousSibling));
    if (!isRowIndentation) return data;
    return previousSibling ? data.replace(NON_NEWLINE_CHARS, '') : '';
}

function isAtLineStart(text: string): boolean {
    return !text.slice(text.lastIndexOf('\n') + 1).trim();
}

/** Write the pending break, unless `content` starts with a line break that takes its place. */
function appendInline(state: CodeText, content: string): void {
    if (!content) return;
    if (state.pendingBreak && !content.startsWith('\n')) state.text += '\n';
    state.text += content;
    state.pendingBreak = false;
}

/** Write a `<br>`. After a block row it renders as an empty line, so it does not replace the pending break. */
function appendLineBreak(state: CodeText): void {
    if (state.pendingBreak) state.text += '\n';
    state.text += '\n';
    state.pendingBreak = false;
}

/** Leave the row's break pending. One already written at its end, as in <div>a<br></div>, is the same break. */
function endBlockRow(state: CodeText, rowStart: number): void {
    if (!state.pendingBreak && state.text.length > rowStart && state.text.endsWith('\n')) {
        state.text = state.text.slice(0, -1);
    }
    state.pendingBreak = true;
}

function appendBlockRow(state: CodeText, row: Element): void {
    if (state.pendingBreak || !isAtLineStart(state.text)) state.text += '\n';
    state.pendingBreak = false;

    const rowStart = state.text.length;
    appendChildren(state, row);
    endBlockRow(state, rowStart);
}

function appendChildren(state: CodeText, parent: Element): void {
    for (const child of Array.from(parent.childNodes)) {
        if (isTextNode(child)) {
            appendInline(state, readTextNode(child));
        } else if (!isElement(child) || isCodeUiElement(child)) {
            continue;
        } else if (child.localName === 'br') {
            appendLineBreak(state);
        } else if (isBlockRow(child)) {
            appendBlockRow(state, child);
        } else {
            appendChildren(state, child);
        }
    }
}

/**
 * Collect the text of a `<pre>` or `<code>` in document order, skipping gutters and controls.
 *
 * `textContent` drops the line breaks implied by `<br>` and block rows. Here each block row ends a line,
 * but its break stays pending until more content arrives, so `<div>a</div>\n<div>b</div>` has one break, not two.
 */
export function collectCodeText(parent: Element): CodeText {
    const state: CodeText = { text: '', pendingBreak: false };
    appendChildren(state, parent);
    return state;
}
