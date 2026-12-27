import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// MapLibre GL ships its worker as a module. Pointing Vite at the real file and
// letting it bundle the worker keeps dev and production builds identical.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: false,
  },
  preview: {
    port: 4173,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 1600,
  },
});
