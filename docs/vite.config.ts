import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { pagePaths } from './src/pagePaths.ts';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    base: '/Kindle-To-Notion-Extension/',
    plugins: [react(), tailwindcss(), {
      name: 'static-page-entries',
      enforce: 'post',
      generateBundle(_, bundle) {
        const index = bundle['index.html'];
        if (index?.type !== 'asset') throw new Error('Missing site entry');
        for (const route of Object.values(pagePaths)) {
          const files = route.endsWith('.html')
            ? [route, route.slice(0, -5) + '/index.html']
            : [route + '/index.html'];
          for (const fileName of files) {
            this.emitFile({ type: 'asset', fileName, source: index.source });
          }
        }
      },
    }],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
    },
  };
});
