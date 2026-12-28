import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The preview environment forwards requests to a non-localhost hostname.
export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
    proxy: {
      // The browser uses same-origin URLs; Vite forwards them to Node.
      '/sync': {
        target: 'http://127.0.0.1:3001',
        ws: true,
        changeOrigin: true,
      },
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
    },
  },
  preview: {
    host: '0.0.0.0',
    allowedHosts: true,
  },
});
