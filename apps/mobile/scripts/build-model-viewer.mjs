import { build } from 'esbuild';
import { fileURLToPath } from 'url';
import path from 'path';
import fs from 'fs';

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, '..');

const result = await build({
  entryPoints: [path.join(mobileRoot, 'webview', 'model-viewer-entry.ts')],
  bundle: true,
  minify: true,
  write: false,
  format: 'iife',
  charset: 'utf8',
  logLevel: 'info',
});

const js = result.outputFiles[0];
if (!js) throw new Error('Bundle JS manquant');

const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
<style>
  html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #f4f1ea; }
  #root { position: relative; }
  canvas { display: block; width: 100%; height: 100%; touch-action: none; }
  #status { position: absolute; left: 8px; bottom: 8px; right: 8px; font: 12px sans-serif; color: #334; background: #ffffffcc; padding: 4px 6px; border-radius: 4px; pointer-events: none; }
</style>
</head>
<body>
<div id="root"></div>
<script>${js.text}</script>
</body>
</html>`;

const outDir = path.join(mobileRoot, 'components', 'generated');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'modelViewerBundle.ts');
const banner =
  '// GÉNÉRÉ par scripts/build-model-viewer.mjs — NE PAS ÉDITER À LA MAIN.\n' +
  '// Source : webview/model-viewer-entry.ts. Relancer : pnpm --filter @123ecriture/mobile build:model-viewer\n';
fs.writeFileSync(outFile, banner + 'export const MODEL_VIEWER_BUNDLE: string = ' + JSON.stringify(html) + ';\n');
console.log('modelViewerBundle.ts écrit (' + Math.round(html.length / 1024) + ' Ko)');
