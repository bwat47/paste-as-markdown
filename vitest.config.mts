import path from 'path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
    resolve: {
        alias: [
            { find: /^api$/, replacement: path.resolve(import.meta.dirname, 'src/__tests__/__mocks__/api.ts') },
            {
                find: /^api\/(.*)$/,
                replacement: path.resolve(import.meta.dirname, 'api/$1.ts'),
            },
        ],
    },
    test: {
        environment: 'jsdom',
        root: '.',
        pool: 'vmThreads',
        unstubGlobals: true,
        include: ['src/**/__tests__/**/*.test.ts', 'src/**/*.test.ts'],
        coverage: {
            provider: 'v8',
            reporter: ['text', 'lcov', 'html'],
            reportsDirectory: 'coverage',
            include: ['src/**/*.ts'],
            exclude: ['src/index.ts', 'src/**/*.d.ts', 'src/__tests__/__mocks__/**'],
        },
    },
});
