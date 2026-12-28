import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // Load every env var (including VITE_BACKEND_URL) for the dev proxy.
  const env = loadEnv(mode, process.cwd(), '');
  const backendUrl = env.VITE_BACKEND_URL || 'http://127.0.0.1:8000';

  const apiProxy = {
    '/api': {
      target: backendUrl,
      changeOrigin: true,
    },
  };

  return {
    server: {
      port: 5173,
      proxy: apiProxy,
    },
    preview: {
      port: 4173,
      proxy: apiProxy,
    },
  };
});
