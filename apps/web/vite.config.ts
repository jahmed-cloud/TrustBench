import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// In development (npm run dev) the UI proxies protocol + API routes to the lab server.
const target = process.env.LAB_SERVER ?? 'http://localhost:3000';
const proxied = ['/api', '/oidc', '/saml', '/scim', '/protected', '/healthz'];

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy: Object.fromEntries(proxied.map((p) => [p, { target, changeOrigin: false }])) },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 1500 },
});
