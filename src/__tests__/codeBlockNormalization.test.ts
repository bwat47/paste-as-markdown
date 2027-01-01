import { describe, expect, test } from 'vitest';

import { convertHtmlToMarkdown } from './helpers/pasteConversion';

/**
 * Focused tests for code block normalization & language inference introduced in refactor.
 */
describe('code block normalization & language inference', () => {
    test('drops a whitespace-only code block without consuming a preceding language label', async () => {
        const { markdown } = await convertHtmlToMarkdown('<div>Python</div><pre><code> &nbsp; </code></pre><p>End</p>');
        expect(markdown.trim()).toBe('Python\n\nEnd');
    });

    test('adds missing <code> element inside <pre>', async () => {
        const html = '<pre>line1\nline2</pre>';
        const { markdown: md } = await convertHtmlToMarkdown(html);
        expect(md).toMatch(/^```/);
        expect(md).toContain('line1\nline2');
        expect(md.trim()).toMatch(/```$/);
    });

    test('flattens multi-span GitHub tokenized code', async () => {
        const html =
            '<div class="highlight"><pre><code><span class="pl-k">const</span> <span class="pl-s1">x</span> <span class="pl-c1">=</span> <span class="pl-c1">1</span>;</code></pre></div>';
        const { markdown } = await convertHtmlToMarkdown(html);
        const md = markdown.trim();
        // Ensure spans removed and plain code present (allow language fence or not)
        expect(md).toMatch(/```[a-z]*\nconst x = 1;\n```/);
        expect(md).not.toMatch(/pl-k|pl-s1|pl-c1/);
    });

    // --------------------------------------------------
    // Additional language inference tests
    // --------------------------------------------------

    // One row per entry of LANGUAGE_ALIASES in src/html/post/codeBlocks.ts; the lookup itself is a
    // plain record, so these cover the table's data rather than any per-language logic. `cpp` is
    // not an alias and rides through unchanged.
    test.each([
        ['cpp', 'cpp', 'int main() {}'],
        ['cxx', 'cpp', 'int main() {}'],
        ['js', 'javascript', 'console.log(1)'],
        ['mjs', 'javascript', 'export default 1;'],
        ['cjs', 'javascript', 'module.exports = 1;'],
        ['yml', 'yaml', 'key: value'],
        ['golang', 'go', 'package main'],
        ['kt', 'kotlin', 'fun main() {}'],
        ['docker', 'dockerfile', 'FROM alpine'],
    ])('class language-%s produces a %s fence', async (className, fence, source) => {
        const html = `<pre class="language-${className}"><code>${source}</code></pre>`;
        const { markdown } = await convertHtmlToMarkdown(html);
        const md = markdown.trim();
        expect(md).toContain(`\`\`\`${fence}\n`);
        expect(md).toContain(source);
    });

    // Language names ending in punctuation (`c++`, `c#`) must not be truncated at the first word
    // boundary, and a trailing separator must not be captured as part of the name.
    test.each([
        ['language-c++', 'cpp', 'int main() {}', 'int main'],
        ['language-c++ highlight', 'cpp', 'int main() {}', 'int main'],
        ['lang-c++', 'cpp', 'int main() {}', 'int main'],
        ['language-c#', 'csharp', 'class P {}', 'class P'],
        ['language-js-', 'javascript', 'const x = 1;', 'const x = 1;'],
    ])('punctuated class %s produces a %s fence', async (className, fence, source, expectedBody) => {
        const html = `<pre class="${className}"><code>${source}</code></pre>`;
        const { markdown } = await convertHtmlToMarkdown(html);
        const md = markdown.trim();
        expect(md).toContain(`\`\`\`${fence}\n`);
        expect(md).toContain(expectedBody);
    });

    test('pattern: prettyprint lang-rb -> ruby', async () => {
        const html = '<pre class="prettyprint lang-rb"><code>puts :x</code></pre>';
        const { markdown } = await convertHtmlToMarkdown(html);
        const md = markdown.trim();
        expect(md).toMatch(/```ruby[\s\S]*puts :x/);
    });

    test.each(['prettyprint LANG-js', 'LANGUAGE-js'])('matches language class case-insensitively: %s', async (cls) => {
        const { markdown } = await convertHtmlToMarkdown(`<pre class="${cls}"><code>x</code></pre>`);
        expect(markdown.trim()).toBe('```javascript\nx\n```');
    });

    test.each(['code', 'language-none', 'language-default'])('emits a bare fence for class "%s"', async (cls) => {
        const { markdown } = await convertHtmlToMarkdown(`<pre class="${cls}"><code>x</code></pre>`);
        expect(markdown.trim()).toBe('```\nx\n```');
    });

    test('consumes only the nearest language label before a wrapped block', async () => {
        const html = '<div>python</div><div>js</div><div class="highlight"><pre>x</pre></div>';
        const { markdown } = await convertHtmlToMarkdown(html);
        expect(markdown.trim()).toBe('python\n\n```javascript\nx\n```');
    });

    test('ignores highlight-only wrapper classes without base highlight', async () => {
        const html =
            '<div class="highlight-zzz"><pre><code>highlight(code, {language, ignoreIllegals})</code></pre></div>';
        const { markdown } = await convertHtmlToMarkdown(html);
        const md = markdown.trim();
        expect(md).toMatch(/^```\nhighlight\(code, \{language, ignoreIllegals\}\)/);
    });

    test('wrapper highlight-text-html-basic still yields html', async () => {
        const html =
            '<div class="highlight highlight-text-html-basic"><pre><code>&lt;div&gt;hi&lt;/div&gt;</code></pre></div>';
        const { markdown } = await convertHtmlToMarkdown(html);
        const md = markdown.trim();
        expect(md).toMatch(/^```html\n<div>hi<\/div>/);
    });

    test('pattern: hljs-rust -> rust', async () => {
        const html = '<pre><code class="hljs-rust">fn main() {}</code></pre>';
        const { markdown } = await convertHtmlToMarkdown(html);
        const md = markdown.trim();
        expect(md).toMatch(/```rust[\s\S]*fn main/);
    });

    test('pattern: brush:js -> javascript', async () => {
        const html = '<pre class="brush:js"><code>console.log(1)</code></pre>';
        const { markdown } = await convertHtmlToMarkdown(html);
        const md = markdown.trim();
        expect(md).toMatch(/```javascript[\s\S]*console\.log/);
    });

    test('pattern: code-python -> python', async () => {
        const html = '<pre class="code-python"><code>print(\"x\")</code></pre>';
        const { markdown } = await convertHtmlToMarkdown(html);
        const md = markdown.trim();
        expect(md).toMatch(/```python[\s\S]*print\("x"\)/);
    });

    test('wrapper figure.highlight with language-tsx in pre', async () => {
        const html =
            '<figure class="highlight"><pre class="language-tsx"><code>const x: JSX.Element = &lt;div/&gt;;</code></pre></figure>';
        const { markdown } = await convertHtmlToMarkdown(html);
        const md = markdown.trim();
        // Accept tsx (no alias conversion performed for tsx)
        expect(md).toMatch(/```tsx[\s\S]*const x:/);
    });

    test('div.sourceCode wrapper with language-ts on inner code', async () => {
        const html = '<div class="sourceCode"><pre><code class="language-ts">let x: number;</code></pre></div>';
        const { markdown } = await convertHtmlToMarkdown(html);
        const md = markdown.trim();
        expect(md).toMatch(/```typescript[\s\S]*let x:/);
    });

    test('duplicate hint classes collapse to single normalized language', async () => {
        const html = '<pre class="language-js lang-js highlight-source-javascript"><code>console.log(2)</code></pre>';
        const { markdown } = await convertHtmlToMarkdown(html);
        const md = markdown.trim();
        // Should be only one javascript fence
        expect(md).toMatch(/```javascript[\s\S]*console\.log/);
        // Should not retain multiple language markers inside fence line
        const fenceLine = md.split(/\n/)[0];
        expect(fenceLine?.match(/javascript/g)?.length).toBe(1);
    });

    test('fallback: no language classes yields fence without language', async () => {
        const html = '<pre><code>plain text only</code></pre>';
        const { markdown } = await convertHtmlToMarkdown(html);
        const md = markdown.trim();
        // Opening fence should be exactly ``` or ``` + optional language but we assert absence of a known language (- not present)
        expect(md).toMatch(/^```\nplain text only/);
    });

    test('priority: language-js over hljs-python chooses javascript', async () => {
        const html = '<pre class="language-js"><code class="hljs-python">console.log(3)</code></pre>';
        const { markdown } = await convertHtmlToMarkdown(html);
        const md = markdown.trim();
        expect(md).toMatch(/```javascript[\s\S]*console\.log/);
        expect(md).not.toMatch(/```python/);
    });

    test('removes empty / folded code block with only styling spans', async () => {
        const html =
            '<pre class="language-js"><code><span class="token comment"></span><span class="token keyword"></span><span class="token punctuation"></span></code></pre>';
        const { markdown } = await convertHtmlToMarkdown(html);
        const md = markdown.trim();
        // Should not emit an empty fenced code block
        expect(md).not.toMatch(/```/);
    });

    test('escaped tags preserved (no forced html heuristic)', async () => {
        const html = '<pre><code>&lt;div&gt;Hello&lt;/div&gt;</code></pre>';
        const { markdown: md } = await convertHtmlToMarkdown(html);
        // Accept with explicit html language (if future explicit class added) or without language.
        expect(md.trim()).toMatch(/^```(?:html)?\n/);
        expect(md).toContain('<div>Hello</div>');
        expect(md.trim()).toMatch(/```$/);
    });

    test('sanitizes live <script> but preserves script tag text inside code (no html heuristic)', async () => {
        const html =
            '<div><script>alert(1)</script></div><pre><code>&lt;script&gt;alert(1)&lt;/script&gt;</code></pre>';
        const { markdown: md } = await convertHtmlToMarkdown(html);
        // Ensure any alert(1) appears only inside fenced code (capture fenced block then check counts)
        const occurrences = (md.match(/alert\(1\)/g) || []).length;
        expect(occurrences).toBeGreaterThanOrEqual(1);
        // Should appear within a fenced code block (language may be absent now)
        expect(md.trim()).toMatch(/^```(?:html)?\n/);
        expect(md).toContain('<script>alert(1)</script>');
        expect(md.trim()).toMatch(/```$/);
    });

    test('preserves literal <script> tag when produced by highlighter token spans', async () => {
        const html =
            '<pre class="language-html"><code><span class="tok">&lt;script&gt;</span>alert(1)<span class="tok">&lt;/script&gt;</span></code></pre>';
        const { markdown } = await convertHtmlToMarkdown(html);
        const md = markdown.trim();
        // Should contain the literal script tags inside the fence and no remnant span class names
        expect(md).toMatch(/```html[\s\S]*<script>alert\(1\)<\/script>[\s\S]*```/);
        expect(md).not.toMatch(/class=|tok/);
    });

    test('trims extraneous blank lines around code content', async () => {
        const html = `
<div style="background-color: #f0f0f0; border: 1px solid #ccc; padding: 10px;">
  <pre><code>
    function greet(name) {
      console.log("Hello, " + name + "!");
    }
    greet("World");
  </code></pre>
</div>`;
        const { markdown } = await convertHtmlToMarkdown(html);
        const lines = markdown.split('\n');
        expect(lines[0]).toMatch(/^```/);
        expect(lines[1]).toMatch(/^\s*function greet/);
        expect(lines[lines.length - 2]).toContain('greet("World");');
        expect(lines[lines.length - 1]).toBe('```');
    });

    test('does not infer code block language from body classes', async () => {
        const html = '<body class="lang-go"><pre><code>plain text</code></pre></body>';
        const { markdown } = await convertHtmlToMarkdown(html);
        expect(markdown.trim()).toBe('```\nplain text\n```');
    });

    // --------------------------------------------------
    // Multi-<code> pre block normalization
    // --------------------------------------------------

    test('merges sibling <code> elements inside <pre> preserving newlines', async () => {
        const html = [
            '<p>Before</p>',
            '<pre><code>const a = 1;</code>',
            '<code>const b = 2;</code>',
            '<code>console.log(a + b);</code></pre>',
            '<p>After</p>',
        ].join('\n');
        const { markdown } = await convertHtmlToMarkdown(html);
        expect(markdown).toBe('Before\n\n```\nconst a = 1;\nconst b = 2;\nconsole.log(a + b);\n```\n\nAfter');
    });

    test('merges block-wrapped <code> lines inside <pre> with newlines', async () => {
        const html = '<pre><div><code>const a = 1;</code></div><div><code>const b = 2;</code></div></pre>';
        const { markdown } = await convertHtmlToMarkdown(html);
        expect(markdown).toBe('```\nconst a = 1;\nconst b = 2;\n```');
    });

    test('ignores pretty-printed HTML indentation between block-wrapped <code> lines', async () => {
        const html = `
<pre>
    <div><code>const a = 1;</code></div>
    <div><code>const b = 2;</code></div>
</pre>`;
        const { markdown } = await convertHtmlToMarkdown(html);
        expect(markdown).toBe('```\nconst a = 1;\nconst b = 2;\n```');
    });

    test('preserves blank lines and avoids doubling existing trailing newlines in block-wrapped <code> lines', async () => {
        const withBlankLines =
            '<pre><div><code>line 1</code></div><div><code></code></div><div><code><br></code></div><div><code>line 4</code></div></pre>';
        const { markdown: blankMd } = await convertHtmlToMarkdown(withBlankLines);
        expect(blankMd).toBe('```\nline 1\n\n\nline 4\n```');

        const withTrailingNewlines = '<pre><div><code>line 1\n</code></div><div><code>line 2\n</code></div></pre>';
        const { markdown: trailingMd } = await convertHtmlToMarkdown(withTrailingNewlines);
        expect(trailingMd).toBe('```\nline 1\nline 2\n```');
    });

    test('neutralizes literal HTML and <br> in all <code> elements before sanitization', async () => {
        const html = [
            '<pre><code>&lt;div&gt;line 1&lt;/div&gt;</code>',
            '<code><script>alert(1)</script></code>',
            '<code>line 3a<br>line 3b</code></pre>',
        ].join('\n');
        const { markdown } = await convertHtmlToMarkdown(html);
        expect(markdown).toBe('```\n<div>line 1</div>\nalert(1)\nline 3a\nline 3b\n```');

        const escapedSecondLine =
            '<pre><div><code>const a = 1;</code></div><div><code><span class="tok">&lt;script&gt;</span>alert(1)<span class="tok">&lt;/script&gt;</span></code></div></pre>';
        const { markdown: escapedMd } = await convertHtmlToMarkdown(escapedSecondLine);
        expect(escapedMd).toBe('```\nconst a = 1;\n<script>alert(1)</script>\n```');
    });

    test('preserves inline text and <br> separators between inline sibling <code> elements', async () => {
        const inlineText = '<pre><code>a</code> + <code>b</code></pre>';
        const { markdown: inlineMd } = await convertHtmlToMarkdown(inlineText);
        expect(inlineMd).toBe('```\na + b\n```');

        const brSeparated = '<pre><code>line 1</code><br><code>line 2</code></pre>';
        const { markdown: brMd } = await convertHtmlToMarkdown(brSeparated);
        expect(brMd).toBe('```\nline 1\nline 2\n```');
    });

    test.each([
        ['surrounding text', 'result = <code>x</code> + <code>y</code>;', 'result = x + y;'],
        ['inline operators', '<code>x</code><span> + </span><code>y</code>', 'x + y'],
        ['break-only code', '<code>one</code><code><br></code><code>two</code>', 'one\ntwo'],
        ['nested breaks', '<span><code>a</code><br></span><span><code>b</code></span>', 'a\nb'],
        ['inline indentation', '<code>if ready:</code>\n<span>    </span><code>run()</code>', 'if ready:\n    run()'],
        [
            'block indentation',
            '<div><code>if ready:</code></div><div>    <code>run()</code></div>',
            'if ready:\n    run()',
        ],
        ['blank wrappers', '<div><code>a</code></div><div><br></div><div><code>b</code></div>', 'a\n\nb'],
        ['mixed rows', '<code>a</code>\n    <div><code>b</code></div>\n    <code>c</code>', 'a\nb\n    c'],
    ])('preserves %s when merging multiple <code> elements', async (_, content, expected) => {
        const { markdown } = await convertHtmlToMarkdown(`<pre>${content}</pre>`);
        expect(markdown).toBe(`\`\`\`\n${expected}\n\`\`\``);
    });

    test.each([
        '<button>Copy</button>',
        '<button class="copy-button">⧉</button>',
        '<span role="button" aria-label="Copy to clipboard">⧉</span>',
        '<div role="toolbar">TypeScript<button>Copy</button></div>',
    ])('excludes %s between code fragments without losing the line break', async (control) => {
        const { markdown } = await convertHtmlToMarkdown(`<pre><code>one</code>${control}\n<code>two</code></pre>`);
        expect(markdown).toBe('```\none\ntwo\n```');
    });

    test.each([
        '<pre><code>Label: <button>Copy</button></code>\n<code>Next</code></pre>',
        '<pre>Label: <button>Copy</button>\nNext</pre>',
    ])('keeps copy button text inside code examples in %s', async (html) => {
        const { markdown } = await convertHtmlToMarkdown(html);
        expect(markdown).toBe('```\nLabel: Copy\nNext\n```');
    });

    test('keeps the label of a class-only toolbar between code fragments', async () => {
        const html =
            '<pre><code>one</code><div class="code-toolbar">TypeScript<button>Copy</button></div>\n<code>two</code></pre>';
        const { markdown } = await convertHtmlToMarkdown(html);
        expect(markdown).toBe('```\none\nTypeScript\ntwo\n```');
    });

    test('excludes copy buttons and line-number spans when merging multiple <code> elements', async () => {
        const blockWrapped = `
<pre>
    <div class="code-toolbar"><span>TypeScript</span><button>Copy</button></div>
    <div class="lines">
        <div class="line"><span class="line-number">1</span><code class="language-ts">const a = 1;</code></div>
        <div class="line"><span class="line-number">2</span><code>const b = 2;</code></div>
    </div>
</pre>`;
        const { markdown: blockMd } = await convertHtmlToMarkdown(blockWrapped);
        expect(blockMd).toBe('```typescript\nTypeScript\nconst a = 1;\nconst b = 2;\n```');

        const inlineLineNumbers =
            '<pre><span class="line-number">1</span><code>const a = 1;</code>\n<span class="line-number">2</span><code>const b = 2;</code><button>Copy</button></pre>';
        const { markdown: inlineMd } = await convertHtmlToMarkdown(inlineLineNumbers);
        expect(inlineMd).toBe('```\nconst a = 1;\nconst b = 2;\n```');
    });

    test('preserves language class from any merged <code> element', async () => {
        const html = '<pre><code>const a = 1;</code>\n<code class="language-js">const b = 2;</code></pre>';
        const { markdown } = await convertHtmlToMarkdown(html);
        expect(markdown).toBe('```javascript\nconst a = 1;\nconst b = 2;\n```');
    });

    test('keeps code block when the first <code> element is empty', async () => {
        const html = '<pre><code></code>\n<code>const b = 2;</code></pre>';
        const { markdown } = await convertHtmlToMarkdown(html);
        expect(markdown).toBe('```\nconst b = 2;\n```');
    });

    test('does not duplicate text for nested <code> elements inside <pre>', async () => {
        const html = '<pre><code>outer <code>inner</code></code></pre>';
        const { markdown } = await convertHtmlToMarkdown(html);
        expect(markdown).toBe('```\nouter inner\n```');
    });

    test.each([
        ['block rows', '<div>a</div><div>b</div>', 'a\nb'],
        ['pretty-printed block rows', '\n<div>a</div>\n<div>  b</div>\n', 'a\n  b'],
        ['empty and break-only rows', '<div>a</div><div></div><div><br></div><div>b</div>', 'a\n\n\nb'],
        ['<br> between rows', '<div>a</div><br><div>b</div>', 'a\n\nb'],
        ['<br> after a nested row', '<div><div>a</div><br></div><div>b</div>', 'a\n\nb'],
        ['nested rows', '<div><div>a</div><div>b</div></div><div>c</div>', 'a\nb\nc'],
        ['blank lines between rows', '<div>a</div>\n\n<div>b</div>', 'a\n\nb'],
        ['indented blank line between rows', '<div>a</div>\n  \n  <div>b</div>', 'a\n\nb'],
        ['trailing spaces before row breaks', '<div>a</div> \n  <div>b</div>', 'a\nb'],
        ['formatting inside nested rows', '<div>a</div><div>\n  <div>b</div>\n</div>\n<div>c</div>', 'a\nb\nc'],
        ['trailing spaces in nested rows', '<div>\n  <div>a</div> \n</div>\n<div>b</div>', 'a\nb'],
        ['rows in inline wrappers', '<span><div>a</div></span>\n<span><div>b</div></span>', 'a\nb'],
        ['rows beside inline text', 'x<span><div>a</div></span>y', 'x\na\ny'],
        ['indentation before a row', 'if:\n    <div>a</div>', 'if:\n    a'],
        ['rows ending in breaks', '<div>a<br></div>\n<div>b\n</div>c', 'a\nb\nc'],
        ['code in a toolbar wrapper', '<div class="code-toolbar">a\nb</div>', 'a\nb'],
        [
            'code in a toolbar wrapper beside a copy button',
            '<div class="toolbar">a</div><button class="copy-button">Copy</button>',
            'a',
        ],
        ['code in a fullscreen wrapper', '<div class="fullscreen"><div>a</div><div>b</div></div>', 'a\nb'],
        ['line-number gutters', '<span class="line-number">1</span>a\n<span class="lineno"> 2 </span>b', 'a\nb'],
        [
            'gutters in block rows',
            '<div><span class="lineno">1</span>a</div><div><span class="lineno">2</span>b</div>',
            'a\nb',
        ],
        ['punctuation in a line-number element', 'a\n<span class="line-number">)</span>', 'a\n)'],
        ['code in a line-number element', '<span class="line-number">1 foo()</span>\nb', '1 foo()\nb'],
        ['class-marked copy controls', 'a<button class="copy-button">Copy</button>\nb', 'a\nb'],
    ])('reads %s with or without a single <code>', async (_, content, expected) => {
        for (const html of [`<pre><code>${content}</code></pre>`, `<pre>${content}</pre>`]) {
            const { markdown } = await convertHtmlToMarkdown(html);
            expect(markdown).toBe(`\`\`\`\n${expected}\n\`\`\``);
        }
    });

    test.each([
        ['newline', '\n', 'a\nb'],
        ['<br>', '<br>', 'a\n\nb'],
        ['no separator', '', 'a\nb'],
        ['blank line', '\n\n', 'a\n\nb'],
        ['another <code> element', '\n<code>x</code>', 'a\nx\nb'],
        ['comment before newline', '<!-- sep -->\n', 'a\nb'],
    ])('merges <code> elements ending in block rows separated by %s', async (_, separator, expected) => {
        const html = `<pre><code><div>a</div></code>${separator}<code><div>b</div></code></pre>`;
        const { markdown } = await convertHtmlToMarkdown(html);
        expect(markdown).toBe(`\`\`\`\n${expected}\n\`\`\``);
    });

    test.each([
        ['empty row', '<code><div>a</div></code>\n<code><div></div></code>\n<code><div>b</div></code>', 'a\n\nb'],
        [
            'break-only row',
            '<code><div>a</div></code>\n<code><div><br></div></code>\n<code><div>b</div></code>',
            'a\n\nb',
        ],
        ['fragment ending in empty row', '<code><div>a</div><div></div></code>\n<code><div>b</div></code>', 'a\n\nb'],
        [
            'fragment ending in break-only row',
            '<code><div>a</div><div><br></div></code>\n<code><div>b</div></code>',
            'a\n\nb',
        ],
        [
            'trailing spaces between block-wrapped codes',
            '<div><code>a</code></div> \n    <div><code>b</code></div>',
            'a\nb',
        ],
        [
            'inline-wrapped code',
            '<span><code><div>a</div></code></span>\n<span><code><div>b</div></code></span>',
            'a\nb',
        ],
        ['trailing empty inline span', '<code><div>a</div><span></span></code>\n<code><div>b</div></code>', 'a\nb'],
        ['<br> between block-wrapped codes', '<div><code>a</code></div><br><div><code>b</code></div>', 'a\n\nb'],
        ...['1.', '1:', '1 |', '1)'].map((label) => [
            `"${label}" gutter`,
            `<span class="line-number">${label}</span><code>a</code>\n<span class="line-number">${label}</span><code>b</code>`,
            'a\nb',
        ]),
        [
            'multi-line gutter column',
            '<div class="lineno"><span>1</span>\n<span>2</span></div><code>const a = 1;</code>\n<code>const b = 2;</code>',
            'const a = 1;\nconst b = 2;',
        ],
    ])('handles %s without duplicating breaks or leaking gutters', async (_, content, expected) => {
        const { markdown } = await convertHtmlToMarkdown(`<pre>${content}</pre>`);
        expect(markdown).toBe(`\`\`\`\n${expected}\n\`\`\``);
    });

    test.each(['<button class="copy-button">Copy</button>', '<span class="line-number">1</span>'])(
        'drops UI-only code blocks containing %s',
        async (content) => {
            for (const html of [`<pre><code>${content}</code></pre>`, `<pre>${content}</pre>`]) {
                const { markdown } = await convertHtmlToMarkdown(html);
                expect(markdown).toBe('');
            }
        }
    );
});
