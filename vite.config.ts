import { defineConfig } from 'vite';
import { GAME_TITLE } from './src/config/game.ts';

export default defineConfig({
  base: './',
  plugins: [
    {
      name: 'game-title',
      transformIndexHtml: (html: string) => html.replace(/%GAME_TITLE%/g, GAME_TITLE),
    },
  ],
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 1500,
    // Minifying strips the bundled libraries' notices, which their licenses ask to travel with copies.
    license: { fileName: 'THIRD-PARTY-LICENSES.md' },
  },
  server: { port: 5173 },
  preview: { port: 4173 },
});
