import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    setupFiles: ['./tests/setup.ts'],
    root: '.',
    // The upstream client package keeps state of its own (the pace of its token calls). Loaded with
    // the app's modules, it starts anew whenever a test starts the app anew, as the app itself does.
    server: { deps: { inline: ['@esp4ce/letterboxd-client'] } },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: ['tests/**', 'dist/**'],
    },
  },
  css: {
    postcss: {},
  },
});
