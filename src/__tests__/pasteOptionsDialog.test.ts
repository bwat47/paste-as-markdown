import { describe, expect, test, vi, type Mock } from 'vitest';

import type { DialogResult } from 'api/types';
import { createPasteOptionsDialog } from '../dialog/pasteOptionsDialog';
import { LIST_INDENTATION } from '../types';
import { inertPasteOptions, pasteOptions } from './helpers/pasteOptions';
// Registers the webview script's document listeners, as loading it into the dialog would.
// oxlint-disable-next-line import/no-unassigned-import -- intentional side-effect import
import '../dialog/webview/pasteOptionsDialog.js';

vi.mock('../logger', () => ({
    default: {
        warn: vi.fn(),
        debug: vi.fn(),
    },
}));

type JoplinDialogApi = Parameters<typeof createPasteOptionsDialog>[0];

interface FakeDialogs extends JoplinDialogApi {
    create: Mock<JoplinDialogApi['create']>;
    setButtons: Mock<JoplinDialogApi['setButtons']>;
    addScript: Mock<JoplinDialogApi['addScript']>;
    setHtml: Mock<JoplinDialogApi['setHtml']>;
    open: Mock<JoplinDialogApi['open']>;
}

/** Serializes a form the way Joplin's webview does: one entry per `FormData` key, keyed by form name. */
function serializeForm(form: HTMLFormElement): Record<string, Record<string, FormDataEntryValue>> {
    return { [form.getAttribute('name')!]: Object.fromEntries(new FormData(form)) };
}

/** Creates a fake Joplin dialog API backed by JSDOM, serializing the rendered form on open by default. */
function createFakeDialogs(onOpen?: (form: HTMLFormElement) => DialogResult | void): FakeDialogs {
    let form: HTMLFormElement | null = null;
    return {
        create: vi.fn<JoplinDialogApi['create']>().mockResolvedValue('handle'),
        setButtons: vi.fn<JoplinDialogApi['setButtons']>().mockResolvedValue([]),
        addScript: vi.fn<JoplinDialogApi['addScript']>().mockResolvedValue(undefined),
        setHtml: vi.fn<JoplinDialogApi['setHtml']>().mockImplementation((_handle, html) => {
            document.body.innerHTML = html;
            form = document.querySelector('form');
            return Promise.resolve('');
        }),
        open: vi.fn<JoplinDialogApi['open']>().mockImplementation(() => {
            const custom = form ? onOpen?.(form) : undefined;
            if (custom) return Promise.resolve(custom);
            return Promise.resolve({
                id: 'ok',
                formData: form ? serializeForm(form) : undefined,
            });
        }),
    };
}

function checkbox(form: HTMLFormElement, name: string): HTMLInputElement {
    return form.elements.namedItem(name) as HTMLInputElement;
}

function toggle(input: HTMLInputElement): void {
    input.checked = !input.checked;
    input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('paste options dialog form', () => {
    test('pre-fills every option from the given options', async () => {
        const options = pasteOptions({
            includeImages: true,
            convertImagesToResources: true,
            normalizeQuotes: false,
            forceTightLists: true,
            listIndentation: LIST_INDENTATION.SPACES,
        });
        let renderedForm!: HTMLFormElement;
        const prompt = await createPasteOptionsDialog(
            createFakeDialogs((form) => {
                renderedForm = form;
            })
        );

        await prompt(options);

        expect(checkbox(renderedForm, 'includeImages').checked).toBe(true);
        expect(checkbox(renderedForm, 'convertImagesToResources').checked).toBe(true);
        expect(checkbox(renderedForm, 'normalizeQuotes').checked).toBe(false);
        expect(checkbox(renderedForm, 'forceTightLists').checked).toBe(true);
        expect((renderedForm.elements.namedItem('listIndentation') as HTMLSelectElement).value).toBe(
            LIST_INDENTATION.SPACES
        );
    });

    test('round-trips options through the rendered form', async () => {
        const options = pasteOptions({ convertImagesToResources: true, forceTightLists: true });
        const prompt = await createPasteOptionsDialog(createFakeDialogs());

        await expect(prompt(options)).resolves.toEqual(options);
    });

    test('renders the resources option disabled but checked when images are excluded', async () => {
        let resourcesDisabled = false;
        let resourcesChecked = false;
        const prompt = await createPasteOptionsDialog(
            createFakeDialogs((form) => {
                const resources = checkbox(form, 'convertImagesToResources');
                resourcesDisabled = resources.disabled;
                resourcesChecked = resources.checked;
            })
        );

        // Disabled inputs are left out of form data, so the paste does not convert resources.
        const result = await prompt(pasteOptions({ includeImages: false, convertImagesToResources: true }));

        expect(resourcesDisabled).toBe(true);
        expect(resourcesChecked).toBe(true);
        expect(result).toMatchObject({
            includeImages: false,
            convertImagesToResources: false,
        });
    });

    test('treats absent checkboxes as unchecked', async () => {
        const prompt = await createPasteOptionsDialog(
            createFakeDialogs(() => ({
                id: 'ok',
                formData: { pasteOptions: { listIndentation: LIST_INDENTATION.TABS } },
            }))
        );

        const parsed = await prompt(pasteOptions({ includeImages: true, normalizeQuotes: true }));

        expect(parsed).toEqual(inertPasteOptions({ listIndentation: LIST_INDENTATION.TABS }));
    });

    test('falls back to the default list indentation for unknown values', async () => {
        const prompt = await createPasteOptionsDialog(
            createFakeDialogs(() => ({
                id: 'ok',
                formData: { pasteOptions: { listIndentation: 'two-spaces' } },
            }))
        );

        const parsed = await prompt(pasteOptions({ listIndentation: LIST_INDENTATION.SPACES }));

        expect(parsed?.listIndentation).toBe(LIST_INDENTATION.SPACES);
    });

    test('uses the defaults when form data is missing', async () => {
        const defaults = pasteOptions({ forceTightLists: true });
        const dialogs = createFakeDialogs();
        const prompt = await createPasteOptionsDialog(dialogs);

        dialogs.open.mockResolvedValueOnce({ id: 'ok' });
        await expect(prompt(defaults)).resolves.toBe(defaults);

        dialogs.open.mockResolvedValueOnce({ id: 'ok', formData: {} });
        await expect(prompt(defaults)).resolves.toBe(defaults);
    });
});

describe('paste options dialog webview script', () => {
    test('disables the resources option while images are excluded', async () => {
        const prompt = await createPasteOptionsDialog(
            createFakeDialogs((form) => {
                const images = checkbox(form, 'includeImages');
                const resources = checkbox(form, 'convertImagesToResources');

                toggle(images);
                expect(resources.disabled).toBe(true);

                toggle(images);
                expect(resources.disabled).toBe(false);
            })
        );

        await prompt(pasteOptions({ includeImages: true }));
    });

    test('submits the form on Enter so Joplin clicks the Paste button', async () => {
        const onSubmit = vi.fn<(event: Event) => void>();
        document.addEventListener('submit', onSubmit);
        try {
            const prompt = await createPasteOptionsDialog(
                createFakeDialogs((form) => {
                    checkbox(form, 'normalizeQuotes').dispatchEvent(
                        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
                    );
                })
            );

            await prompt(pasteOptions());
        } finally {
            document.removeEventListener('submit', onSubmit);
        }

        expect(onSubmit).toHaveBeenCalledOnce();
        expect(onSubmit.mock.calls[0]?.[0].defaultPrevented).toBe(true);
    });

    test('prevents native form submission', async () => {
        let defaultPrevented = false;
        const prompt = await createPasteOptionsDialog(
            createFakeDialogs((form) => {
                const event = new Event('submit', { bubbles: true, cancelable: true });
                form.dispatchEvent(event);
                defaultPrevented = event.defaultPrevented;
            })
        );

        await prompt(pasteOptions());

        expect(defaultPrevented).toBe(true);
    });
});

describe('createPasteOptionsDialog', () => {
    test('sets up the dialog once with Enter/Escape-aware buttons and its webview assets', async () => {
        const dialogs = createFakeDialogs();
        await createPasteOptionsDialog(dialogs);

        expect(dialogs.create).toHaveBeenCalledOnce();
        expect(dialogs.setButtons).toHaveBeenCalledWith('handle', [
            { id: 'ok', title: 'Paste' },
            { id: 'cancel', title: 'Cancel' },
        ]);
        expect(dialogs.addScript).toHaveBeenCalledWith('handle', './dialog/webview/pasteOptionsDialog.css');
        expect(dialogs.addScript).toHaveBeenCalledWith('handle', './dialog/webview/pasteOptionsDialog.js');
    });

    test('renders the defaults and returns the submitted options', async () => {
        const dialogs = createFakeDialogs((form) => {
            toggle(checkbox(form, 'includeImages'));
            (form.elements.namedItem('listIndentation') as HTMLSelectElement).value = LIST_INDENTATION.SPACES;
        });

        const prompt = await createPasteOptionsDialog(dialogs);
        const result = await prompt(pasteOptions());

        expect(dialogs.setHtml).toHaveBeenCalledOnce();
        expect(result).toEqual(inertPasteOptions({ normalizeQuotes: true }));
    });

    test('returns null when the dialog is cancelled', async () => {
        const dialogs = createFakeDialogs(() => ({ id: 'cancel' }));

        const prompt = await createPasteOptionsDialog(dialogs);

        await expect(prompt(pasteOptions())).resolves.toBeNull();
    });

    test('skips an overlapping prompt without opening the dialog twice', async () => {
        let closeDialog!: (result: DialogResult) => void;
        const dialogs = createFakeDialogs();
        dialogs.open.mockReturnValueOnce(new Promise((resolve) => (closeDialog = resolve)));

        const prompt = await createPasteOptionsDialog(dialogs);
        const first = prompt(pasteOptions());

        await expect(prompt(pasteOptions())).resolves.toBeNull();
        closeDialog({ id: 'cancel' });
        await first;
        expect(dialogs.open).toHaveBeenCalledOnce();
    });

    test('allows the dialog to open again after it closes', async () => {
        const dialogs = createFakeDialogs(() => ({ id: 'cancel' }));

        const prompt = await createPasteOptionsDialog(dialogs);
        await prompt(pasteOptions());
        await prompt(pasteOptions());

        expect(dialogs.open).toHaveBeenCalledTimes(2);
    });
});
