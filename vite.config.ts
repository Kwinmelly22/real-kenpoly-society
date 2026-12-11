import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
      // Inline compiled CSS directly into dist/index.html so Netlify/CDN deployments
      // never lose Tailwind styling from stale HTML or SPA stylesheet redirects.
      {
        name: 'inline-compiled-css',
        apply: 'build',
        enforce: 'post',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const indexHtmlPath = path.join(distDir, 'index.html');
          if (!fs.existsSync(indexHtmlPath)) {
            return;
          }

          let html = fs.readFileSync(indexHtmlPath, 'utf8');
          const linkRegex = /<link\b[^>]*>/gi;

          html = html.replace(linkRegex, (fullTag) => {
            if (!/\brel=["']stylesheet["']/i.test(fullTag)) {
              return fullTag;
            }
            const hrefMatch = fullTag.match(/\bhref=["']([^"']+\.css(?:\?[^"']*)?)["']/i);
            if (!hrefMatch) {
              return fullTag;
            }
            const cleanRelative = hrefMatch[1].split('?')[0].replace(/^\/+/, '');
            const cssFilePath = path.resolve(distDir, cleanRelative);
            if (!cssFilePath.startsWith(distDir + path.sep) || !fs.existsSync(cssFilePath)) {
              return fullTag;
            }
            const cssContent = fs.readFileSync(cssFilePath, 'utf8').replace(/<\/style/gi, '<\\/style');
            return `<style data-bundled-css="${cleanRelative}">${cssContent}</style>`;
          });

          fs.writeFileSync(indexHtmlPath, html, 'utf8');
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
