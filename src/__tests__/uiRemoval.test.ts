import { describe, expect, test } from 'vitest';

import { processHtml } from '../html/processHtml';
import { inertPasteOptions } from './helpers/pasteOptions';

describe('non-content UI cleanup', () => {
    test('removes noisy UI controls but preserves generic button text', async () => {
        const input = `
            <p>Task: <input type="checkbox" checked></p>
            <p>Form: <input type="text" value="hello"></p>
            <p>Pick: <select><option>First option</option><option>Second option</option></select></p>
            <p>Write: <textarea>text</textarea></p>
            <div role="button">Click me</div>
            <div role="toolbar"><span>Toolbar</span></div>
            <p>Reference (<button>File.ts</button>) inline.</p>
            <p>Inline role (<span role="button">Beta</span>) label.</p>
            <pre><code><button>UI</button><input type="text" value="x"></code></pre>
        `;

        const { body } = await processHtml(input, inertPasteOptions());
        const html = body.innerHTML;

        // Checkbox preserved
        expect(/<input[^>]*type="checkbox"/i.test(html)).toBe(true);

        // The sanitizer removes non-checkbox inputs; UI cleanup removes select; DOMPurify unwraps textarea
        expect(/<input[^>]*type="text"/i.test(html)).toBe(false);
        expect(/<select/i.test(html)).toBe(false);
        expect(body.textContent).not.toContain('First option');
        expect(body.textContent).not.toContain('Second option');
        expect(/<textarea/i.test(html)).toBe(false);
        expect(html).toContain('Write: text');

        // Role-based UI removed
        expect(html).not.toContain('Toolbar');

        // Generic button text remains even though the control is unwrapped
        expect(html).toContain('Click me');
        expect(html).not.toMatch(/<button|role="button"/i);
        expect(html).toContain('Reference (File.ts) inline.');
        expect(html).toContain('Inline role (<span>Beta</span>) label.');

        // Inside code/pre should remain as text content (neutralized)
        // We expect the code block to contain the text from the button or input (e.g., "UI")
        expect(/<pre><code>[\s\S]*UI[\s\S]*<\/code><\/pre>/.test(html)).toBe(true);
    });

    test.each(['tablist', 'tab', 'menu', 'menubar', 'combobox', 'switch'])(
        'preserves content inside role="%s"',
        async (role) => {
            const input = `<div role="${role}"><span>Project settings</span></div>`;
            const { body } = await processHtml(input, inertPasteOptions());
            expect(body.textContent).toBe('Project settings');
        }
    );

    test('preserves images that are themselves role="button" lightbox triggers', async () => {
        const input = `
            <figure>
                <img src="https://example.com/photo.jpg" alt="Workspace" class="lb-zoom" tabindex="0" role="button">
                <figcaption>Workspace</figcaption>
            </figure>
        `;

        const { body } = await processHtml(input, inertPasteOptions({ includeImages: true }));
        expect(body.querySelector('img')?.getAttribute('src')).toBe('https://example.com/photo.jpg');
    });

    test.each([
        ['accordion heading', '<h3><button>What is X?</button></h3>', '<h3>What is X?</h3>'],
        ['accordion heading starting with "Copy"', '<h3><button>Copy on write</button></h3>', '<h3>Copy on write</h3>'],
        [
            'structured card',
            '<div><div role="button"><p>Title</p><p>Long <em>text</em></p></div></div>',
            '<div><div><p>Title</p><p>Long <em>text</em></p></div></div>',
        ],
        [
            'standalone link',
            '<div><a role="button" href="https://example.com/dl">Download</a></div>',
            '<div><a href="https://example.com/dl">Download</a></div>',
        ],
        [
            'inline link',
            '<p>See <a role="button" href="https://example.com/">this</a></p>',
            '<p>See <a href="https://example.com/">this</a></p>',
        ],
        [
            'card built from divs',
            '<div role="button"><div>Title</div><div>Text</div></div>',
            '<div><div>Title</div><div>Text</div></div>',
        ],
        ['label beside text', '<div>See <button>File.ts</button></div>', '<div>See File.ts</div>'],
        ['standalone label', '<div><button>Show more</button></div>', '<div>Show more</div>'],
        [
            'copy label in a sentence',
            '<p>Press <button>Copy</button> to duplicate</p>',
            '<p>Press Copy to duplicate</p>',
        ],
        ['icon-only button', '<p>Text<button><svg><title>Share</title></svg></button></p>', '<p>Text</p>'],
    ])('preserves button content: %s', async (_name, input, expected) => {
        const { body } = await processHtml(input, inertPasteOptions());
        expect(body.innerHTML).toBe(expected);
    });

    test.each([
        ['<div><button>Copy</button><pre><code>x</code></pre></div>', 'Copy'],
        ['<div>Click <button>Copy</button><pre>x</pre></div>', 'Click Copy'],
        ['<pre>x</pre><button>Copied!</button>', 'Copied!'],
        ['<span role="button">Copy to clipboard</span><pre>x</pre>', 'Copy to clipboard'],
    ])('keeps button text beside code in %s', async (input, expected) => {
        const { body } = await processHtml(input, inertPasteOptions());
        expect(body.textContent).toContain(expected);
    });

    test.each([
        '<div>Press <button>Copy</button> to continue.</div>',
        '<ul><li>Press <button>Copy</button> to continue.</li></ul>',
        '<table><tr><td>Press <button>Copy</button> to continue.</td></tr></table>',
        'Press <button>Copy</button> to continue.<pre>x</pre>',
    ])('keeps copy instructions in %s', async (input) => {
        const { body } = await processHtml(input, inertPasteOptions());
        expect(body.textContent).toContain('Press Copy to continue.');
    });

    test.each([true, false])(
        'preserves linked button labels beside icons with includeImages=%s',
        async (includeImages) => {
            const input =
                '<a role="button" href="https://example.com/doc"><img src="https://example.com/icon.png"><span>Download PDF</span></a>';
            const { body } = await processHtml(input, inertPasteOptions({ includeImages }));
            const link = body.querySelector('a[href="https://example.com/doc"]');
            expect(link?.textContent).toBe('Download PDF');
            expect(link?.querySelector('img') !== null).toBe(includeImages);
        }
    );

    test('keeps standalone copy labels away from code', async () => {
        const input = '<button>Copy</button> <span role="button">Copy to clipboard</span> <button>Copied!</button>';
        const { body } = await processHtml(input, inertPasteOptions());
        expect(body.textContent).toBe('Copy Copy to clipboard Copied!');
    });
});
