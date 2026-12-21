// ✒️ 123ECRITURE — electron/aiGateway.ts — passerelle IA : serveur MCP + IPC multi-coffres
//////////////////////////////////////////////////////////////////////////////
//
// Serveur MCP (transport « Streamable HTTP », réponses JSON) + pont IPC
// `ai-gateway:*` pour l'Assistant intégré et la file de confirmation des
// écritures.
//
// Invariants du fichier :
//   • N'écoute sur `0.0.0.0` QUE lorsque `lanEnabled === true`, un jeton
//     SHA-256 valide est défini ET au moins une IP autorisée est configurée.
//     Dans tous les autres cas, reste strictement sur `127.0.0.1`.
//   • N'écoute pas du tout si la passerelle est désactivée ou sans jeton.
//   • Vérifie les réglages toutes les 5 s (et sur changement IPC) :
//     activation, révocation, passage local ↔ LAN s'appliquent sans redémarrer.
//
//////////////////////////////////////////////////////////////////////////////

import { BrowserWindow, ipcMain } from 'electron';
import http from 'http';

import { shouldBindLan } from '../../mobile/lib/ai/aiPolicy';
import { createAiGatewayRequestHandler } from './aiGatewayHttp';
import { getActiveVaultId, getVaults } from './ponts-desktop/coffre-registre';
import { getPreferences } from './preferences';
import { createVaultGateway, getLocalLanIps, subscribeVaultJournal } from './vaultGatewayCore';

export const AI_GATEWAY_PORT = 37123;

export const vaultGateway = createVaultGateway({
  getVaults,
  getActiveVaultId,
  getAppPreferences: () => getPreferences(),
});

const handleRequest = createAiGatewayRequestHandler(vaultGateway);

let server: http.Server | null = null;
let currentHost: '127.0.0.1' | '0.0.0.0' | null = null;
let timer: NodeJS.Timeout | null = null;

function desiredBindHost(): '127.0.0.1' | '0.0.0.0' | null {
  const { settings } = vaultGateway.loadGlobalSettings();
  if (!settings.enabled || !settings.tokenHash) return null;
  return shouldBindLan(settings) ? '0.0.0.0' : '127.0.0.1';
}

function stop(): void {
  if (!server) return;
  try {
    server.close();
  } catch {
    // Ignore erreur de fermeture.
  }
  server = null;
  currentHost = null;
}

function start(host: '127.0.0.1' | '0.0.0.0'): void {
  if (server && currentHost === host) return;
  if (server) stop();
  const s = http.createServer((req, res) => {
    handleRequest(req, res).catch((error) => {
      console.error('[passerelle IA] requête :', error);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Erreur interne' }));
      }
    });
  });
  s.on('error', (error) => {
    console.error(`[passerelle IA] écoute impossible sur ${host}:${AI_GATEWAY_PORT} :`, error);
    if (server === s) {
      server = null;
      currentHost = null;
    }
  });
  s.listen(AI_GATEWAY_PORT, host, () => {
    console.log(`[passerelle IA] MCP sur http://${host}:${AI_GATEWAY_PORT}/mcp`);
  });
  server = s;
  currentHost = host;
}

export function refreshAiGateway(): void {
  try {
    const desired = desiredBindHost();
    if (!desired) stop();
    else start(desired);
  } catch (error) {
    console.error('[passerelle IA] réglages :', error);
  }
}

export function startAiGatewayWatcher(): void {
  refreshAiGateway();
  timer = setInterval(refreshAiGateway, 5000);
}

export function stopAiGateway(): void {
  if (timer) clearInterval(timer);
  timer = null;
  stop();
}

export function getAiGatewayStatus() {
  refreshAiGateway();
  const { settings } = vaultGateway.loadGlobalSettings();
  const lanActive = shouldBindLan(settings);
  const lanIps = getLocalLanIps();
  const localUrls = lanActive
    ? [...lanIps.map((ip) => `http://${ip}:${AI_GATEWAY_PORT}/mcp`), `http://127.0.0.1:${AI_GATEWAY_PORT}/mcp`]
    : [`http://127.0.0.1:${AI_GATEWAY_PORT}/mcp`];
  return {
    listening: server !== null,
    host: currentHost ?? (lanActive ? '0.0.0.0' : '127.0.0.1'),
    port: AI_GATEWAY_PORT,
    lanActive,
    localUrls,
    pendingCount: vaultGateway.listPending().length,
  };
}

let handlersRegistered = false;

export function registerAiGatewayHandlers(getWindow: () => BrowserWindow | null): void {
  if (handlersRegistered) return;
  handlersRegistered = true;

  vaultGateway.writeQueue.subscribe((pending) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send('ai-gateway:pending-changed', pending);
    }
  });

  ipcMain.handle('ai-gateway:status', () => getAiGatewayStatus());
  ipcMain.handle('ai-gateway:list-pending', () => vaultGateway.listPending());
  ipcMain.handle('ai-gateway:approve', (_event, id: string) => vaultGateway.approvePending(id));
  ipcMain.handle('ai-gateway:reject', (_event, id: string) => vaultGateway.rejectPending(id));
  const broadcast = (channel: string, payload?: unknown) => {
    const windows = new Set<BrowserWindow>(BrowserWindow.getAllWindows());
    const mainWin = getWindow();
    if (mainWin) windows.add(mainWin);
    for (const win of windows) {
      if (!win.isDestroyed()) {
        win.webContents.send(channel, payload);
      }
    }
  };

  subscribeVaultJournal((entry) => {
    broadcast('ai-gateway:journal-entry', entry);
  });

  ipcMain.handle(
    'ai-gateway:call-tool',
    (_event, name: string, args: Record<string, unknown>, client?: string, options?: { inlineConfirm?: boolean; confirmed?: boolean }) =>
      vaultGateway.callTool(name, args ?? {}, client, 'assistant', options),
  );
  ipcMain.handle('ai-gateway:log-entry', (_event, entry: import('../../mobile/lib/ai/aiPolicy').AiJournalEntry) => {
    vaultGateway.logAssistantEntry(entry);
  });
  ipcMain.handle('ai-gateway:list-journal', () => vaultGateway.listAllJournals());
  ipcMain.handle('ai-gateway:clear-journal', async () => {
    await vaultGateway.clearAllJournals();
    broadcast('ai-gateway:journal-cleared');
  });
}
