import { describe, expect, it } from 'vitest';

import { unwrapPreWrappedTables } from '../html/post/tableWrappers';

function parseBody(html: string): HTMLElement {
    const document = new DOMParser().parseFromString(html, 'text/html');
    return document.body;
}

describe('unwrapPreWrappedTables', () => {
    it('unwraps tables that are mistakenly wrapped in pre elements', () => {
        const body = parseBody(
            '<!doctype html><body><pre class="foo"><table><tbody><tr><td>cell</td></tr></tbody></table></pre></body>'
        );

        unwrapPreWrappedTables(body);

        expect(body.querySelector('pre')).toBeNull();
        const table = body.querySelector('table');
        expect(table).not.toBeNull();
        expect(table?.querySelectorAll('tr').length).toBe(1);
    });

    it('keeps pre elements with other content or an indirect table', () => {
        const table = '<table><tr><td>cell</td></tr></table>';
        const body = parseBody(`<pre>Example ${table}</pre><pre><code>${table}</code></pre>`);
        const original = body.innerHTML;

        unwrapPreWrappedTables(body);

        expect(body.innerHTML).toBe(original);
    });
});
