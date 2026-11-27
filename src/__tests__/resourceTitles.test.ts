import { describe, expect, test } from 'vitest';

import { formatFallbackStem } from '../resources/resourceTitles';

describe('formatFallbackStem', () => {
    test('formats local time as a sortable, colon-free timestamp and suffixes later stems', () => {
        const pastedAt = new Date(2026, 9, 3, 14, 30, 25);
        expect([1, 2, 3].map((index) => formatFallbackStem(pastedAt, index))).toEqual([
            'pasted-2026-10-03-143025',
            'pasted-2026-10-03-143025-2',
            'pasted-2026-10-03-143025-3',
        ]);
    });

    test('zero-pads every timestamp field', () => {
        expect(formatFallbackStem(new Date(2026, 0, 5, 3, 4, 5), 1)).toBe('pasted-2026-01-05-030405');
    });
});
