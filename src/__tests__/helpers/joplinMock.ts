import { vi, type Mock } from 'vitest';

import joplinApi from 'api';

/** Populate the shared module object provided by Vitest's `api` alias. */
export function installJoplinApiMocks(members: Partial<Record<keyof typeof joplinApi, object>>): void {
    Object.assign(joplinApi, members);
}

export interface ResourceMocks {
    dataPost: Mock;
    writeFileSync: Mock<(path: string, data: Uint8Array) => void>;
    unlink: Mock<(path: string, callback: (err: Error | null) => void) => void>;
}

/** Installs the global `joplin` API used for resource conversion. Resources are created with ID `res-ok` by default. */
export function installJoplinResourceMocks({ fsAvailable = true } = {}): ResourceMocks {
    const mocks: ResourceMocks = {
        dataPost: vi.fn(() => Promise.resolve({ id: 'res-ok' })),
        writeFileSync: vi.fn<(path: string, data: Uint8Array) => void>(),
        unlink: vi.fn<(path: string, callback: (err: Error | null) => void) => void>((_path, callback) =>
            callback(null)
        ),
    };
    const joplin = {
        plugins: { dataDir: () => Promise.resolve('/tmp') },
        data: { post: mocks.dataPost },
        require: (module: string) => {
            if (module === 'fs-extra' && fsAvailable) return mocks;
            throw new Error(`Module not available: ${module}`);
        },
    };
    vi.stubGlobal('joplin', joplin);
    return mocks;
}
