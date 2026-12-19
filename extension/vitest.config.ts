import { defineConfig } from 'vitest/config';
import { fileURLToPath, URL } from 'node:url';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('.', import.meta.url)) },
  },
  test: {
    environment: 'node',
    setupFiles: ['./tests/setup/browser-locale.ts', './tests/setup/vue-cleanup.ts'],
    coverage: {
      provider: 'v8',
      include: [
        'components/**/*.{ts,vue}',
        'utils/official-category-resolver.ts',
        'utils/storage-contracts.ts',
        'utils/result-board/**',
      ],
      exclude: ['components/ui/**', '**/*.d.ts'],
      thresholds: {
        'utils/official-category-resolver.ts': {
          lines: 80,
          functions: 80,
          statements: 80,
          branches: 80,
        },
        'components/sidebar/mapping-registry.ts': {
          lines: 80,
          functions: 80,
          statements: 80,
          branches: 80,
        },
        'components/sidebar/utils.ts': {
          lines: 80,
          functions: 80,
          statements: 80,
          branches: 80,
        },
        'utils/storage-contracts.ts': {
          lines: 80,
          functions: 80,
          statements: 80,
          branches: 80,
        },
        'utils/result-board/**': {
          lines: 80,
          functions: 80,
          statements: 80,
          branches: 80,
        },
      },
    },
  },
});
