import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig(({ mode }) => ({
  plugins: [viteSingleFile()],
  build: {
    target: 'es2020',
    ...(mode === 'organic' && { emptyOutDir: false, rollupOptions: { input: 'organic.html' } }),
    assetsInlineLimit: 100000000,
    chunkSizeWarningLimit: 5000,
  },
}));
