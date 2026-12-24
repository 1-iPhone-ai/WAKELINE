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
  },
  server: { port: 5173 },
  preview: { port: 4173 },
});
