import { assert, beforeEach, describe, expect, test, vi, type Mock } from 'vitest';

import { SettingItemType, type SettingItem } from 'api/types';
import logger from '../logger';
import { loadPasteSettings, registerPluginSettings, SETTINGS } from '../settings';
import { LIST_INDENTATION } from '../types';

vi.mock('api');

describe('settings', () => {
    let registerSection: Mock;
    let registerSettings: Mock<(settings: Record<string, SettingItem>) => Promise<void>>;
    let values: Mock<(keys: string[]) => Promise<Record<string, unknown>>>;

    beforeEach(async () => {
        vi.clearAllMocks();
        registerSection = vi.fn<() => Promise<void>>().mockResolvedValue();
        registerSettings = vi.fn<(settings: Record<string, SettingItem>) => Promise<void>>().mockResolvedValue();
        values = vi.fn<(keys: string[]) => Promise<Record<string, unknown>>>();

        const joplinModule = await import('api');
        (joplinModule.default as unknown) = {
            settings: { registerSection, registerSettings, values },
        };
    });

    test('registers the settings section and all paste options', async () => {
        await registerPluginSettings();

        expect(registerSection).toHaveBeenCalledWith('pasteAsMarkdown', {
            label: 'Paste HTML as Markdown',
            iconName: 'fas fa-paste',
        });
        expect(registerSettings).toHaveBeenCalledOnce();

        const registerCall = registerSettings.mock.calls[0];
        assert.isDefined(registerCall);
        const registered = registerCall[0];
        expect(Object.keys(registered)).toEqual(Object.values(SETTINGS));
        expect(registered).toMatchObject({
            [SETTINGS.INCLUDE_IMAGES]: {
                value: true,
                type: SettingItemType.Bool,
                section: 'pasteAsMarkdown',
            },
            [SETTINGS.CONVERT_IMAGES_TO_RESOURCES]: {
                value: false,
                type: SettingItemType.Bool,
                section: 'pasteAsMarkdown',
            },
            [SETTINGS.NORMALIZE_QUOTES]: {
                value: true,
                type: SettingItemType.Bool,
                section: 'pasteAsMarkdown',
            },
            [SETTINGS.FORCE_TIGHT_LISTS]: {
                value: false,
                type: SettingItemType.Bool,
                section: 'pasteAsMarkdown',
            },
            [SETTINGS.LIST_INDENTATION]: {
                value: LIST_INDENTATION.TABS,
                type: SettingItemType.String,
                section: 'pasteAsMarkdown',
                isEnum: true,
                options: {
                    [LIST_INDENTATION.SPACES]: 'Spaces',
                    [LIST_INDENTATION.TABS]: 'Tabs',
                },
            },
            [SETTINGS.SHOW_PASTE_OPTIONS_DIALOG]: {
                value: false,
                type: SettingItemType.Bool,
                section: 'pasteAsMarkdown',
            },
        });
    });

    test('loads setting values into complete paste options', async () => {
        values.mockResolvedValue({
            [SETTINGS.INCLUDE_IMAGES]: false,
            [SETTINGS.CONVERT_IMAGES_TO_RESOURCES]: true,
            [SETTINGS.NORMALIZE_QUOTES]: false,
            [SETTINGS.FORCE_TIGHT_LISTS]: true,
            [SETTINGS.LIST_INDENTATION]: LIST_INDENTATION.TABS,
            [SETTINGS.SHOW_PASTE_OPTIONS_DIALOG]: true,
        });

        await expect(loadPasteSettings()).resolves.toEqual({
            options: {
                includeImages: false,
                convertImagesToResources: true,
                normalizeQuotes: false,
                forceTightLists: true,
                listIndentation: LIST_INDENTATION.TABS,
            },
            showPasteOptionsDialog: true,
        });
        expect(values).toHaveBeenCalledExactlyOnceWith(Object.values(SETTINGS));
    });

    test('uses defaults for missing or malformed values and logs malformed values', async () => {
        const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {});
        values.mockResolvedValue({
            [SETTINGS.INCLUDE_IMAGES]: 'false',
            [SETTINGS.NORMALIZE_QUOTES]: null,
            [SETTINGS.LIST_INDENTATION]: 'two-spaces',
        });

        await expect(loadPasteSettings()).resolves.toEqual({
            options: {
                includeImages: true,
                convertImagesToResources: false,
                normalizeQuotes: true,
                forceTightLists: false,
                listIndentation: LIST_INDENTATION.TABS,
            },
            showPasteOptionsDialog: false,
        });
        // Each payload is distinct, so matching all three against an exact call count pins the
        // warnings exactly without coupling to the order settings are resolved in.
        expect(warnSpy).toHaveBeenCalledWith('Invalid boolean setting; using default', {
            setting: SETTINGS.INCLUDE_IMAGES,
            value: 'false',
            defaultValue: true,
        });
        expect(warnSpy).toHaveBeenCalledWith('Invalid boolean setting; using default', {
            setting: SETTINGS.NORMALIZE_QUOTES,
            value: null,
            defaultValue: true,
        });
        expect(warnSpy).toHaveBeenCalledWith('Invalid list indentation setting; using default', {
            setting: SETTINGS.LIST_INDENTATION,
            value: 'two-spaces',
            defaultValue: LIST_INDENTATION.TABS,
        });
        expect(warnSpy).toHaveBeenCalledTimes(3);

        warnSpy.mockRestore();
    });
});
