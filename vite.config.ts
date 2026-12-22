import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { cloudflare } from '@cloudflare/vite-plugin';
import fs from 'node:fs';
import path from 'node:path';
import { injectSwBuildAssets } from './src/shared/swPrecache';

function precacheSwPlugin(): Plugin {
  const dirsToPatch = new Set<string>();
  return {
    name: 'precache-sw-assets',
    apply: 'build',
    writeBundle(outputOptions) {
      if (outputOptions.dir) {
        dirsToPatch.add(outputOptions.dir);
      }
    },
    closeBundle() {
      for (const outDir of dirsToPatch) {
        const swPath = path.join(outDir, 'sw.js');
        const assetsDir = path.join(outDir, 'assets');
        if (!fs.existsSync(swPath) || !fs.existsSync(assetsDir)) continue;
        const assetUrls = fs
          .readdirSync(assetsDir)
          .filter((name) => name.endsWith('.js') || name.endsWith('.css'))
          .map((name) => `/assets/${name}`);
        const raw = fs.readFileSync(swPath, 'utf8');
        if (raw.includes('/* __SW_BUILD_ASSETS__ */ []')) {
          fs.writeFileSync(swPath, injectSwBuildAssets(raw, assetUrls), 'utf8');
        }
      }
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    tailwindcss(),
    ...(mode === 'test'
      ? []
      : process.env.DEPLOY_TARGET === 'cloudflare'
        ? [cloudflare(), precacheSwPlugin()]
        : [precacheSwPlugin()]),
  ],
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
  },
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'src/shared'),
      '@client': path.resolve(__dirname, 'src/client'),
      '@server': path.resolve(__dirname, 'src/server'),
    },
  },
}));
