import joplin from 'api';
import type { ToastType } from 'api/types';
import logger from './logger';

const TOAST_DURATION = 4000;

export async function showToast(message: string, type: ToastType): Promise<void> {
    try {
        await joplin.views.dialogs.showToast({ message, type, duration: TOAST_DURATION });
    } catch (err) {
        logger.warn('Failed to show toast', err);
    }
}
