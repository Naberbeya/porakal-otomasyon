import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';
import path from 'node:path';

export default defineConfig({
  root: path.resolve(import.meta.dirname, 'src/ui'),
  base: './',
  plugins: [vue()],
  build: { outDir: path.resolve(import.meta.dirname, 'dist'), emptyOutDir: true, target: 'chrome140' },
  test: { root: import.meta.dirname, include: ['src/**/*.test.ts'], environment: 'node' },
});
