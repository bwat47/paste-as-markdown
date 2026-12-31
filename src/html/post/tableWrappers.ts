import { onlyContains, unwrapElement } from '../shared/dom';

/** Some sources wrap a table in <pre> even though its contents are prose. */
export function unwrapPreWrappedTables(body: HTMLElement): void {
    for (const table of body.querySelectorAll('pre > table')) {
        const pre = table.parentElement;
        if (pre && onlyContains(pre, table)) unwrapElement(pre);
    }
}
