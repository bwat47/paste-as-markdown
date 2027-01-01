import { beforeEach, describe, expect, test, vi, type Mock } from 'vitest';

import { ToastType, type Toast } from 'api/types';
import logger from '../logger';
import { showToast } from '../utils';
import { installJoplinApiMocks } from './helpers/joplinMock';

describe('utils', () => {
    describe('showToast', () => {
        let showToastMock: Mock<(toast: Toast) => Promise<void>>;

        beforeEach(() => {
            vi.clearAllMocks();
            showToastMock = vi.fn<(toast: Toast) => Promise<void>>().mockResolvedValue();

            installJoplinApiMocks({
                views: { dialogs: { showToast: showToastMock } },
            });
        });

        test.each([ToastType.Info, ToastType.Error])('forwards toast type %s', async (type) => {
            await showToast('Test message', type);

            expect(showToastMock).toHaveBeenCalledWith({
                message: 'Test message',
                type,
                duration: expect.any(Number),
            });
        });

        test('handles API errors gracefully', async () => {
            const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {});
            showToastMock.mockRejectedValue(new Error('API Error'));

            await expect(showToast('Test message', ToastType.Info)).resolves.not.toThrow();
            expect(warnSpy).toHaveBeenCalledWith('Failed to show toast', expect.any(Error));

            warnSpy.mockRestore();
        });
    });
});
