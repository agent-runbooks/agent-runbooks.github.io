import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import sitemap from '@astrojs/sitemap';
import { codeDark, codeLight } from './src/lib/code-themes.ts';

export default defineConfig({
  site: 'https://agent-runbooks.github.io',
  output: 'static',
  trailingSlash: 'always',
  build: { format: 'directory' },
  integrations: [react(), sitemap()],
  markdown: { shikiConfig: { themes: { light: codeLight, dark: codeDark }, defaultColor: false } },
});
