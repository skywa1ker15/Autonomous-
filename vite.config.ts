import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative URLs, so the build works at a domain root and under any subpath (GitHub Pages).
  base: './',
  build: { target: 'es2022' },
  worker: { format: 'es' },
  // Native module loading: the engine's hot loops run ~10x slower through Vite's transformed imports.
  test: { environment: 'node', include: ['tests/**/*.test.ts'], testTimeout: 60_000, experimental: { viteModuleRunner: false } },
});
