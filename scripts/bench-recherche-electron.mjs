// Banc de mesure RÉEL de la recherche : lance l'app Electron (sous xvfb si pas
// d'écran), sur un coffre synthétique, pilote l'UI par le protocole DevTools
// (CDP) et mesure ce que l'utilisatrice ressent : gel de l'interface pendant
// la frappe et délai entre la dernière lettre et l'affichage des résultats.
//
// Usage (depuis la racine du dépôt, après `pnpm --filter @123ecriture/mobile
// build:web` et `pnpm --filter @123ecriture/desktop build:electron`) :
//   node scripts/bench-recherche-electron.mjs [--mode names|content] [--query dragon]
//        [--count 3000] [--key-delay 150] [--app <racine>] [--shot capture.png]
//
// `--app` : racine d'un build à mesurer (contient apps/desktop/electron-dist et
// apps/mobile/dist) — permet de comparer deux versions côte à côte.
// Sortie : une ligne JSON (maxGap = plus long gel de l'interface en ms ;
// longtasks = tâches > 50 ms ; latenceApresDerniereFrappeMs).
// Voir docs/RECHERCHE.md.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
);
const appDir = path.resolve(args.app ?? root);
const mode = args.mode ?? 'names';
const query = args.query ?? 'dragon';
const count = Number(args.count ?? 3000);
const keyDelay = Number(args['key-delay'] ?? 150);
const toggleLabel = 'Chercher dans le contenu des notes';

//////// 1. Coffre synthétique (même générateur que les tests) ///////////////

const vault = path.join(os.tmpdir(), `coffre-synth-${count}`);
if (!fs.existsSync(path.join(vault, '.done'))) {
  const { build } = await import(pathToFileURL(path.join(root, 'apps/desktop/node_modules/esbuild/lib/main.js')).href);
  const out = path.join(os.tmpdir(), 'ecr-synthetic-vault.mjs');
  await build({
    entryPoints: [path.join(root, 'apps/mobile/lib/search/syntheticVault.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: out,
    logLevel: 'error',
  });
  const { generateSyntheticVault } = await import(pathToFileURL(out).href);
  fs.rmSync(vault, { recursive: true, force: true });
  for (const n of generateSyntheticVault(count)) {
    const full = path.join(vault, n.relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, n.content);
  }
  fs.writeFileSync(path.join(vault, '.done'), '1');
}

//////// 2. Lancement de l'app //////////////////////////////////////////////

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ecr-userdata-'));
fs.writeFileSync(
  path.join(userData, 'config.json'),
  JSON.stringify({ vaults: [{ id: 'v1', name: 'Synth', path: vault, cloudLinked: false, remoteVaultId: null }], activeVaultId: 'v1' }),
);
const distDir = path.join(appDir, 'apps/mobile/dist');
const types = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.ico': 'image/x-icon', '.png': 'image/png', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
// Hors paquet, Electron charge l'app depuis un serveur Expo : on sert le build web.
const server = http.createServer((req, res) => {
  let p = path.join(distDir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(distDir, 'index.html');
  res.writeHead(200, { 'Content-Type': types[path.extname(p)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = 9300 + Math.floor(Math.random() * 500);
const electron = path.join(root, 'apps/desktop/node_modules/electron/dist/electron');
const electronArgs = [path.join(appDir, 'apps/desktop'), '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`];
const [cmd, cmdArgs] = process.env.DISPLAY ? [electron, electronArgs] : ['xvfb-run', ['-a', '-s', '-screen 0 1400x900x24', electron, ...electronArgs]];
const proc = spawn(cmd, cmdArgs, {
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
  env: { ...process.env, EXPO_WEB_URL: `http://127.0.0.1:${server.address().port}/` },
});
let log = '';
proc.stdout.on('data', (d) => (log += d));
proc.stderr.on('data', (d) => (log += d));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

//////// 3. Pilotage CDP ////////////////////////////////////////////////////

async function pageSocketUrl() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      // Electron démarre encore.
    }
    await sleep(500);
  }
  throw new Error(`pas de page CDP\n${log.slice(-1500)}`);
}

const ws = new WebSocket(await pageSocketUrl());
await new Promise((r) => (ws.onopen = r));
let nextId = 0;
const pending = new Map();
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
};
const send = (method, params = {}) =>
  new Promise((resolve) => {
    nextId += 1;
    pending.set(nextId, resolve);
    ws.send(JSON.stringify({ id: nextId, method, params }));
  });
const evalJs = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 500));
  return r.result?.result?.value;
};
const waitFor = async (expr, timeout = 60000, step = 100) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await evalJs(expr)) return Date.now() - t0;
    await sleep(step);
  }
  throw new Error(`timeout : ${expr}`);
};
async function clickAria(label) {
  const rect = await evalJs(
    `(() => { const e = document.querySelector('[aria-label="${label}"]'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
  );
  if (!rect) throw new Error(`introuvable : ${label}`);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
  }
}
async function typeChar(ch) {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', text: ch, key: ch });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
}

try {
  await waitFor(`!!document.querySelector('[aria-label="Rechercher"]')`, 90000, 500);
  await sleep(2500);
  // Sonde : plus long intervalle sans que l'interface puisse réagir + tâches longues.
  await evalJs(`(() => {
    window.__probe = { gaps: [], longtasks: 0, longMs: 0 };
    let last = performance.now();
    setInterval(() => { const n = performance.now(); window.__probe.gaps.push(n - last - 5); last = n; }, 5);
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) { window.__probe.longtasks++; window.__probe.longMs += e.duration; } }).observe({ entryTypes: ['longtask'] }); } catch {}
  })()`);
  await clickAria('Rechercher');
  await waitFor(`!!document.querySelector('[aria-label="Recherche dans le coffre"]')`, 10000);
  // Mode « Contenu » : bouton explicite (absent des versions < 0.5.6).
  if (mode === 'content') await clickAria(toggleLabel);
  await send('Runtime.evaluate', { expression: `document.querySelector('[aria-label="Recherche dans le coffre"]').focus()` });
  await evalJs('window.__probe.gaps.length = 0; window.__probe.longtasks = 0; window.__probe.longMs = 0;');
  const tType = Date.now();
  for (const ch of query) {
    await typeChar(ch);
    await sleep(keyDelay);
  }
  const tLast = Date.now();
  await waitFor(`/\\d+\\+? (fichier|résultat)/.test(document.body.innerText)`, 120000, 50);
  const tDone = Date.now();
  await sleep(500);
  if (args.shot) {
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(args.shot, Buffer.from(shot.result.data, 'base64'));
  }
  const probe = await evalJs(`(() => {
    const g = window.__probe.gaps;
    return { maxGap: Math.round(Math.max(0, ...g)), over100: g.filter((x) => x > 100).length, longtasks: window.__probe.longtasks, longMs: Math.round(window.__probe.longMs),
      text: (document.body.innerText.match(/\\d+\\+? (fichiers?|résultats?)/) || ['?'])[0] };
  })()`);
  console.log(JSON.stringify({ mode, query, notes: count, saisieMs: tLast - tType, latenceApresDerniereFrappeMs: tDone - tLast, ...probe }));
} catch (e) {
  console.log('ERREUR', e.message);
  console.log(log.slice(-800));
  process.exitCode = 1;
} finally {
  try {
    process.kill(-proc.pid);
  } catch {
    // déjà arrêté
  }
  ws.close();
  server.close();
  fs.rmSync(userData, { recursive: true, force: true });
}
