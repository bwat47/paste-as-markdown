import { describe, expect, test } from 'vitest';

import { convertHtmlToMarkdown } from './helpers/pasteConversion';

// These tests exercise the real Turndown pipeline (no mocks) to validate
// combined behaviors that unit tests cover in isolation.

describe('integration: convertHtmlToMarkdown', () => {
    test('removes empty permalink anchors and unwraps heading links; preserves normal links', async () => {
        const html = `
            <h2>Title<a class="anchor" href="#title"></a></h2>
            <p>See <a href="https://example.com">example</a>.</p>
        `;
        const { markdown: md } = await convertHtmlToMarkdown(html);
        // No leading blank lines
        expect(md.startsWith('## Title')).toBe(true);
        // Anchor removed
        expect(md).not.toMatch(/anchor|\[#title\]|<a class="anchor"/i);
        // Normal link preserved as markdown link
        expect(md).toMatch(/\[example\]\(https:\/\/example\.com\)/);
    });

    test('unwraps anchors that wrap headings to avoid dangling brackets', async () => {
        const html = `
            <a href="https://example.com/heading" id="section-heading">
                <h2>Exported members</h2>
            </a>
        `;
        const { markdown } = await convertHtmlToMarkdown(html);
        const md = markdown.trim();
        expect(md).toContain('## Exported members');
        expect(md).not.toMatch(/\[[^\S\n]*\n+##/);
    });

    test('unwraps paragraph wrappers nested directly in headings', async () => {
        const html = `
            <div class="heading-wrapper" data-heading-level="h3">
                <h3 id="october-2025" class="heading-anchor">October 2025</h3>
            </div>
            <div class="heading-wrapper" data-heading-level="h4">
                <a class="anchor-link docon docon-link" href="https://learn.microsoft.com/en-us/windows/release-health/status-windows-11-25H2#iis-websites-might-fail-to-load" aria-label="Section titled: IIS websites might fail to load"></a>
                <h4 class="has-margin-left-none has-padding-left-none has-margin-top-none has-padding-top-none has-border-top heading-anchor" id="iis-websites-might-fail-to-load">
                    <p>IIS websites might fail to load</p>
                </h4>
            </div>
        `;
        const { markdown } = await convertHtmlToMarkdown(html);
        expect(markdown).toMatch(/### October 2025/);
        expect(markdown).toMatch(/^#### IIS websites might fail to load$/m);
    });

    test('re-nests orphaned sub-lists to preserve numbering', async () => {
        const html = `
            <ol>
                <li>Primary step</li>
                <ul>
                    <li>Sub step A</li>
                    <li>Sub step B</li>
                </ul>
                <li>Next step</li>
            </ol>
        `;
        const { markdown } = await convertHtmlToMarkdown(html);
        const lines = markdown.trim().split(/\r?\n/);
        expect(lines[0]).toMatch(/^1\.\s+Primary step/);
        expect(lines[1]).toMatch(/^\t-\s+Sub step A/);
        expect(lines[2]).toMatch(/^\t-\s+Sub step B/);
        expect(lines[3]).toMatch(/^2\.\s+Next step/);
    });

    test('strips picture/source/img when includeImages is false', async () => {
        const html = `
            <picture>
              <source srcset="hero@2x.png 2x" />
              <img src="hero.png" alt="Hero" />
            </picture>
            <p>After</p>
        `;
        const { markdown: md } = await convertHtmlToMarkdown(html, { includeImages: false });
        // Image artifacts removed
        expect(md).not.toMatch(/!\[|<img|hero\.png/);
        // Content after still present
        expect(md).toMatch(/After/);
    });

    test('preserves block separation between a sized image in a header and following navigation text', async () => {
        const html =
            '<header><img src="https://example.com/hero.webp" alt="Hero" width="600" height="381"></header>' +
            '<nav><strong>Table of contents</strong></nav>';
        const { markdown } = await convertHtmlToMarkdown(html, {
            includeImages: true,
            convertImagesToResources: false,
        });

        expect(markdown).toBe(
            '<img src="https://example.com/hero.webp" alt="Hero" width="600" height="381">\n\n**Table of contents**'
        );
    });

    test('places table caption text above the table', async () => {
        const html =
            '<table><caption>Sales for 2025</caption>' +
            '<thead><tr><th>A</th><th>B</th></tr></thead>' +
            '<tbody><tr><td>1</td><td>2</td></tr></tbody>' +
            '<tfoot><tr><td>sum</td><td>3</td></tr></tfoot></table>';
        const { markdown } = await convertHtmlToMarkdown(html);

        // The sanitizer keeps <caption> so the GFM plugin can emit it as its own block.
        expect(markdown).toMatch(/^Sales for 2025\n\n\| A/);
        // tfoot rows stay part of the table body.
        expect(markdown).toContain('| sum | 3   |');
    });

    test.each([
        ['a single-cell table collapse', '<table><caption>Cap</caption><tr><td>Only</td></tr></table>', 'Cap\n\nOnly'],
        [
            'a <pre>-wrapped table, which still unwraps to a table',
            '<pre><table><caption>Cap</caption><tr><td>A</td><td>B</td></tr></table></pre>',
            'Cap\n\n| A   | B   |\n| --- | --- |',
        ],
        [
            'a table with several captions',
            '<table><caption>One</caption><caption>Two</caption><tr><td>A</td><td>B</td></tr></table>',
            'One\n\nTwo\n\n| A   | B   |\n| --- | --- |',
        ],
    ])('keeps caption text out of %s', async (_, html, expected) => {
        const { markdown } = await convertHtmlToMarkdown(html);

        expect(markdown).toBe(expected);
    });

    test('normalizes quotes and protects literal tags in pre-wrapped table captions and cells', async () => {
        const html =
            '<pre><table><caption>“Tags” &lt;em&gt;</caption>' +
            '<tr><td>“Cell”</td><td>&lt;strong&gt;</td></tr></table></pre>';
        const { markdown } = await convertHtmlToMarkdown(html);

        expect(markdown).toContain('"Tags" `<em>`\n\n| "Cell" | `<strong>` |');
    });

    test('leading blank line trimming keeps internal paragraph spacing', async () => {
        const html = '<p>First para</p><p>Second para</p>';
        const { markdown: md } = await convertHtmlToMarkdown(html);
        // No leading newline
        expect(md[0]).not.toBe('\n');
        // Two paragraphs separated by exactly one blank line when normalized
        let normalized = md;
        while (normalized.endsWith('\n')) {
            normalized = normalized.slice(0, -1);
        }
        expect(normalized).toBe('First para\n\nSecond para');
    });

    test('normalizes zero-width spaces in list items to standard spaces', async () => {
        const html = `
<p class="font-size-sm"><strong>Affected platforms:</strong></p>
<ul>
    <li class="font-size-sm">\u200BClient: Windows 11, version 25H2; Windows 11, version 24H2</li>
    <li class="font-size-sm">\u200BServer: Windows Server 2025</li>
</ul>
        `;
        const { markdown: md } = await convertHtmlToMarkdown(html);
        for (const zeroWidthCharacter of ['\u200B', '\u2060', '\uFEFF']) {
            expect(md).not.toContain(zeroWidthCharacter);
        }
        expect(md).toMatch(/\*\*Affected platforms:\*\*/);
        expect(md).toMatch(/^- Client: Windows 11, version 25H2; Windows 11, version 24H2$/m);
        expect(md).toMatch(/^- Server: Windows Server 2025$/m);
    });

    test('normal link outside heading still converted when images excluded', async () => {
        const html = '<p>Visit <a href="https://example.org/path?q=1">Example</a> now.</p><img src="x.png" alt="X">';
        const { markdown: md } = await convertHtmlToMarkdown(html, { includeImages: false });
        expect(md).toMatch(/\[Example\]\(https:\/\/example\.org\/path\?q=1\)/);
        expect(md).not.toMatch(/x\.png/);
    });
    test('removes image-only anchor wrappers when images are excluded', async () => {
        const html = `
<div>
    <a href="https://example.com/image.png">
        <img src="https://example.com/image.png" alt="Hero" />
    </a>
</div>
`;
        const { markdown: withImages } = await convertHtmlToMarkdown(html, { includeImages: true });
        expect(withImages).toMatch(
            /\[!\[.*\]\(https:\/\/example\.com\/image\.png\)\]\(https:\/\/example\.com\/image\.png\)/
        );
        const { markdown: withoutImages } = await convertHtmlToMarkdown(html, { includeImages: false });
        expect(withoutImages).not.toMatch(/\[\]\(https:\/\/example\.com\/image\.png\)/);
        expect(withoutImages).not.toMatch(/!\[.*\]\(https:\/\/example\.com\/image\.png\)/);
    });

    test('converts runs of <br><br> to paragraph breaks while single <br> become hard breaks', async () => {
        const html = `
<span>A1</span><br><span>A2</span><br><br><span>B1</span><br><br><br><span>C1</span>
`;
        const { markdown: md } = await convertHtmlToMarkdown(html);
        // Expect sequence: A1 (hard break) A2 then paragraph breaks before B1 and C1.
        // Hard-break spaces remain before paragraph-separating newlines.
        expect(md).toContain('A1  \nA2  \n\nB1  \n\nC1');
        expect(md).not.toMatch(/<br\/?/i);
    });

    test('preserves <br> inside table cells so rows stay on one line', async () => {
        const html = `
<table>
    <thead><tr><th></th><th>Bands</th></tr></thead>
    <tbody>
        <tr><td>2G:</td><td>GSM 850 / 900 / 1800 / 1900<br/>CDMA 800</td></tr>
        <tr><td>Speed:</td><td>HSPA, LTE, 5G</td></tr>
    </tbody>
</table>
`;
        const { markdown: md } = await convertHtmlToMarkdown(html);
        expect(md).toContain('GSM 850 / 900 / 1800 / 1900<br>CDMA 800');
        // Every table line must remain a complete row (no line break splitting a cell)
        const tableLines = md.split('\n').filter((line) => line.includes('|'));
        for (const line of tableLines) {
            expect(line).toMatch(/^\|.*\|$/);
        }
    });

    test('preserves <br> in table cells even after inline code spans', async () => {
        const html = `<table><tbody>
<tr><th scope="row">Prerequisites:</th><td>Basic HTML familiarity.</td></tr>
<tr><th scope="row">Learning outcomes:</th><td><ul><li>What tables are for.</li><li>Basic table syntax — <code>&lt;table&gt;</code>, <code>&lt;tr&gt;</code>, and <code>&lt;td&gt;</code>.</li><li>Defining table headers with <code>&lt;th&gt;</code>.</li></ul></td></tr>
</tbody></table>`;
        const { markdown: md } = await convertHtmlToMarkdown(html);
        expect(md).toContain('`<td>`.<br>- Defining table headers');
        for (const line of md.split('\n').filter((l) => l.includes('|'))) {
            expect(line).toMatch(/^\|.*\|$/);
        }
    });

    test('preserves <br> in table cells when the table is nested inside a blockquote', async () => {
        // Rows are prefixed with '> ', so they are not recognizable by a leading pipe alone
        const html =
            '<blockquote><table><thead><tr><th>Col1</th></tr></thead><tbody><tr><td>A<br>B</td></tr></tbody></table></blockquote>';
        const { markdown: md } = await convertHtmlToMarkdown(html);
        expect(md).toContain('A<br>B');
        for (const line of md.split('\n').filter((l) => l.includes('|'))) {
            expect(line).toMatch(/^> \|.*\|$/);
        }
    });

    test('preserves <br> in table cells when the table is nested inside a list item', async () => {
        // Rows are indented by the list marker, so they are not recognizable by a leading pipe alone
        const html =
            '<ul><li><table><thead><tr><th>Col1</th></tr></thead><tbody><tr><td>A<br>B</td></tr></tbody></table></li></ul>';
        const { markdown: md } = await convertHtmlToMarkdown(html);
        expect(md).toContain('A<br>B');
        for (const line of md.split('\n').filter((l) => l.includes('|'))) {
            expect(line).toMatch(/^(?:- |\s+)\|.*\|$/);
        }
    });

    test('collapses excessive blank lines from email div+br structure', async () => {
        const html = `
<div>Para 1 line</div><div><br></div><div><b>Para 2 start</b> rest of para</div>
`;
        const { markdown: md } = await convertHtmlToMarkdown(html);
        // Should have exactly one blank line between paragraphs (two newlines)
        expect(md).toMatch(/Para 1 line\n\n\*\*Para 2 start\*\* rest of para/);
        // No triple newline sequences remain
        expect(md).not.toMatch(/\n{3,}/);
    });

    test('preserves <br> literal inside inline code', async () => {
        const html = '<p>Example: <code>&lt;br&gt;</code> tag</p>';
        const { markdown: md } = await convertHtmlToMarkdown(html);
        // The code span should still contain &lt;br&gt; (not converted to hard break or removed)
        expect(md).toMatch(/`<br>` tag/);
    });

    test('does not treat <br> inside fenced code block as hard/paragraph break outside code', async () => {
        const html = '<pre><code>Line 1<br>Line 2</code></pre>';
        const { markdown: md } = await convertHtmlToMarkdown(html);
        // Turndown converts <br> to a real newline inside code fences; ensure we have a fenced block with two lines, no double blank line inside.
        expect(md).toMatch(/```\nLine 1\nLine 2\n```/);
    });

    test('preserves <br> in a top-level table cell and pads columns', async () => {
        const html =
            '<table><thead><tr><th>Col1</th><th>Col2</th></tr></thead><tbody><tr><td>A<br>B</td><td>C</td></tr></tbody></table>';
        const { markdown: md } = await convertHtmlToMarkdown(html);
        expect(md).toBe('| Col1 | Col2 |\n| --- | --- |\n| A<br>B | C   |');
    });

    test('removes standalone &nbsp; placeholder paragraph from Outlook HTML', async () => {
        const html = `<!--StartFragment-->
<p class=MsoNormal><span style='font-size:11.0pt;color:black'>Test paragraph 1,<o:p></o:p></span></p>
<p class=MsoNormal><span style='font-size:11.0pt;color:black'><o:p>&nbsp;</o:p></span></p>
<p class=MsoNormal><span style='font-size:11.0pt;color:black'>Test paragraph 2<o:p></o:p></span></p>
<!--EndFragment-->`;
        const { markdown } = await convertHtmlToMarkdown(html);
        const md = markdown.trim();
        expect(md).not.toMatch(/^&nbsp;$/m);
        expect(md).toMatch(/Test paragraph 1,\n\nTest paragraph 2/);
    });

    test('newline collapsing skips inside fenced code blocks', async () => {
        const html = '<pre><code>Line1\n\n\nLine2\n\n\n\nLine3</code></pre><p>After</p><p>More</p>';
        const { markdown: md } = await convertHtmlToMarkdown(html);
        // Inside fence keep 3+ newlines (at least one triple) intact
        const fenceMatch = /```[\s\S]*```/.exec(md);
        expect(fenceMatch).toBeTruthy();
        // Expect original triple newline sequence still present
        expect(fenceMatch?.[0]).toMatch(/Line1\n\n\nLine2/);
        // Outside fence sequences collapsed to a single blank line between paragraphs
        expect(md).toMatch(/Line3[\s\S]*After\n\nMore/);
        // Ensure no 3+ newline runs remain outside fences
        const outside = md.replace(/```[\s\S]*?```/g, '');
        expect(outside).not.toMatch(/\n{3,}/);
    });

    test('preserves blank lines when Turndown grows a backtick fence', async () => {
        const html = '<pre><code>```\nfoo\n\n\n\nbar\n```</code></pre>';
        const { markdown } = await convertHtmlToMarkdown(html);

        expect(markdown).toBe('````\n```\nfoo\n\n\n\nbar\n```\n````');
    });

    test('GitHub highlighted html code block preserved (language fence optional)', async () => {
        const html = `<!--StartFragment--><p>Browser:</p><div class="highlight highlight-text-html-basic"><pre><span>&lt;script src=\"https://unpkg.com/turndown/dist/turndown.js\"&gt;&lt;/script&gt;</span></pre></div><!--EndFragment-->`;
        const { markdown } = await convertHtmlToMarkdown(html);
        const md = markdown.trim();
        // Expect a fenced code block with unescaped script tag content; html language tag may be absent after heuristic removal.
        expect(md).toMatch(/Browser:/);
        expect(md).toMatch(/```(?:html)?\n/);
        expect(md).toContain('<script src="https://unpkg.com/turndown/dist/turndown.js"></script>');
        expect(md).toMatch(/```$/);
    });

    test('unwraps block-level elements from anchors to prevent newlines in link syntax', async () => {
        const html = `
            <div>
                <a href="https://about.gitlab.com/blog/tags/security/">
                    <p>security</p>
                </a>
                <a href="https://about.gitlab.com/blog/tags/security-research/">
                    <p>security research</p>
                </a>
            </div>
        `;
        const { markdown: md } = await convertHtmlToMarkdown(html);

        // Links should be on single lines without dangling brackets
        expect(md).toContain('[security](https://about.gitlab.com/blog/tags/security/)');
        expect(md).toContain('[security research](https://about.gitlab.com/blog/tags/security-research/)');

        // Should not have newlines inside link syntax
        expect(md).not.toMatch(/\[\s*\n/);
        expect(md).not.toMatch(/\n[ \t]*\]\(/);
    });

    test('unwraps block-level elements from anchors that also contain inline siblings', async () => {
        // MDN embeds an icon <div> next to a visually-hidden <span> label inside the link.
        const html = `
            <div class="header">
                <a class="external" href="https://scrimba.com/frontend-path-c0j/~03s?via=mdn&amp;embed=">
                    <div class="scrim-link"></div>
                    <span class="visually-hidden">Open on Scrimba</span>
                </a>
            </div>
        `;
        const { markdown: md } = await convertHtmlToMarkdown(html);

        expect(md).toContain('[Open on Scrimba](https://scrimba.com/frontend-path-c0j/~03s?via=mdn&embed=)');
        expect(md).not.toMatch(/\[\s*\n/);
        expect(md).not.toMatch(/\n[ \t]*\]\(/);
    });

    test('unwraps block-level elements nested deeper inside anchors', async () => {
        const html = `
            <a href="https://example.com/card">
                <div class="card"><p>Card title</p></div>
            </a>
        `;
        const { markdown: md } = await convertHtmlToMarkdown(html);

        expect(md).toContain('[Card title](https://example.com/card)');
        expect(md).not.toMatch(/\[\s*\n/);
    });

    test.each([
        ['semantic containers', '<header>Head</header><nav>Nav</nav>', 'Head Nav'],
        ['a definition list', '<dl><dt>Term</dt><dd>Definition</dd></dl>', 'Term Definition'],
    ])('flattens %s inside an anchor', async (_caseName, content, expectedLabel) => {
        const { markdown } = await convertHtmlToMarkdown(`<a href="https://example.com">${content}</a>`);

        expect(markdown).toBe(`[${expectedLabel}](https://example.com)`);
    });

    test.each([
        ['a caption beside an image', (content: string) => content],
        ['a figure with a caption', (content: string) => `<figure>${content}</figure>`],
    ])('flattens %s inside an anchor', async (_caseName, wrap) => {
        const content = '<img src="https://example.com/image.png" alt="Hero"><figcaption>Caption</figcaption>';
        const { markdown } = await convertHtmlToMarkdown(`<a href="https://example.com">${wrap(content)}</a>`);

        // Turndown moves the space after a leading image outside the link, hence the trim.
        expect(markdown.trim()).toBe('[![Hero](https://example.com/image.png) Caption](https://example.com)');
    });

    test.each([
        [
            'replaces a single break inside an anchor with a space',
            '<a href="https://example.com"><span>Open on</span><br><span>Scrimba</span></a>',
            '[Open on Scrimba](https://example.com)',
        ],
        [
            'replaces consecutive breaks inside an anchor with a space',
            '<a href="https://example.com"><span>Open on</span><br><br><span>Scrimba</span></a>',
            '[Open on Scrimba](https://example.com)',
        ],
        ['keeps a hard break outside anchors', '<p>First line<br>Second line</p>', 'First line  \nSecond line'],
    ])('%s', async (_caseName, html, expected) => {
        const { markdown: md } = await convertHtmlToMarkdown(html);

        expect(md).toBe(expected);
    });

    test.each([
        // Unwrapping only <table> would leave rows behind for Turndown's GFM table rules,
        // which emit pipe rows and a leading newline inside the link text.
        [
            'flattens table internals in anchors so no table rows leak into link text',
            '<a href="https://example.com"><table><thead><tr><th>Head</th></tr></thead><tbody><tr><td>Cell</td></tr></tbody></table></a>',
            '[Head Cell](https://example.com)',
        ],
        [
            'keeps the caption text of a table flattened inside an anchor',
            '<a href="https://example.com"><table><caption>Cap</caption><tr><td>Cell</td></tr></table></a>',
            '[Cap Cell](https://example.com)',
        ],
        [
            'does not add leading whitespace for a compact empty block in an anchor',
            '<a href="https://example.com"><div></div><span>Open</span></a>',
            '[Open](https://example.com)',
        ],
    ])('%s', async (_caseName, html, expected) => {
        const { markdown: md } = await convertHtmlToMarkdown(html);

        expect(md).toBe(expected);
    });

    test.each([
        ['nested paragraphs', '<div><p>First</p><p>Second</p></div>'],
        ['list items', '<ul><li>First</li><li>Second</li></ul>'],
    ])('preserves text boundaries between compact %s in anchors', async (_caseName, content) => {
        const html = `<a href="https://example.com"><span>Before</span>${content}<span>After</span></a>`;
        const { markdown: md } = await convertHtmlToMarkdown(html);

        expect(md).toBe('[Before First Second After](https://example.com)');
    });

    test.each([
        ['a missing href', '<a><p>First</p><p>Second</p></a>', 'First\n\nSecond'],
        ['an empty href', '<a href=""><ul><li>First</li><li>Second</li></ul></a>', '- First\n- Second'],
    ])('preserves block structure for anchors with %s', async (_caseName, html, expected) => {
        const { markdown: md } = await convertHtmlToMarkdown(html);

        expect(md).toBe(expected);
    });

    test('preserves images inside divs with role=button', async () => {
        // This is the actual clipboard HTML after browser auto-correction
        const html = `<p>So without any more delay, here are the results of my not-very-scientific at all benchmark using the experimentation platform inside of Skald.</p><p></p><div class="cursor-pointer rounded-lg overflow-hidden transition-opacity hover:opacity-90" role="button" tabindex="0"><img alt="skald experiments" class="rounded-lg" src="https://blog.yakkomajuri.com/images/voyage-claude.png"></div><p></p><h3 id="voyage-claude"><a class="anchor" href="https://blog.yakkomajuri.com/blog/local-rag#voyage-claude"></a>Voyage + Claude</h3><p>This is our default Cloud setup.</p>`;

        const { markdown: md } = await convertHtmlToMarkdown(html, { includeImages: true });

        // Image should be present in the output (div wrapper removed, image preserved)
        expect(md).toContain('![skald experiments](https://blog.yakkomajuri.com/images/voyage-claude.png)');
        expect(md).toContain('Voyage + Claude');
    });

    test('code blocks with special replacement patterns ($`, $&, etc.) do not cause content duplication', async () => {
        // Regression test for bug where JavaScript's String.replace() special patterns in code blocks
        // would cause content before the code block to be duplicated inside it.
        // The pattern `$`` means "insert everything before the matched substring" in replacement strings.
        const html = `
            <h3>Build automation workflow</h3>
            <p>The deployment script performs these steps:</p>
            <ol>
                <li>Validates the package configuration</li>
                <li>Runs the test suite with <code>npm test</code></li>
                <li>Builds the production bundle</li>
                <li>Increments the version number</li>
                <li>Publishes to the package registry</li>
            </ol>
            <pre><code>async function deployPackage(config) {
  // Validate configuration
  const isValid = await validateConfig(config);

  // Deploy using Bun's shell
  await Bun.$\`npm publish \${config.packagePath}\`.env({
    NODE_ENV: 'production'
  });
}</code></pre>
            <h2>Post-deployment tasks</h2>
            <p>After deployment completes, update the changelog and notify the team.</p>
        `;
        const { markdown: md } = await convertHtmlToMarkdown(html);

        // The code block should appear exactly once
        const codeBlockMatches = md.match(/```[\s\S]*?```/g);
        expect(codeBlockMatches).toHaveLength(1);

        // The heading and list should NOT appear inside the code block
        const codeBlock = codeBlockMatches![0];
        expect(codeBlock).not.toContain('Build automation workflow');
        expect(codeBlock).not.toContain('Validates the package');
        expect(codeBlock).not.toContain('Runs the test suite');

        // The code block should contain the actual code with Bun.$`
        expect(codeBlock).toContain('await Bun.$`npm publish');
        expect(codeBlock).toContain("NODE_ENV: 'production'");

        // The heading and list should appear in the correct positions outside the code block
        expect(md).toMatch(/### Build automation workflow/);
        expect(md).toMatch(/1\. Validates the package configuration/);
        expect(md).toMatch(/## Post-deployment tasks/);

        // The heading should appear exactly once (not duplicated)
        const headingMatches = md.match(/### Build automation workflow/g);
        expect(headingMatches).toHaveLength(1);
    });
});
