// `npm run dev:local`: the real app plus an in-memory demo API (see scripts/dev-local/api.ts).
import { defineConfig, mergeConfig, type ConfigEnv, type UserConfig } from 'vite';
import baseConfig from '../../vite.config';
import { localApiPlugin } from './vitePlugin';

export default defineConfig((env: ConfigEnv) => {
  const base = (typeof baseConfig === 'function' ? baseConfig(env) : baseConfig) as UserConfig;
  return mergeConfig(base, {
    plugins: [localApiPlugin()],
    server: { host: true, port: 5173, strictPort: true },
  });
});
