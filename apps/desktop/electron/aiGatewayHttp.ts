// ✒️ 123ECRITURE — electron/aiGatewayHttp.ts — handler HTTP MCP (sans Electron)
//////////////////////////////////////////////////////////////////////////////
//
// Transport HTTP Streamable MCP, séparé d'Electron pour être testé
// directement dans Vitest avec de vraies requêtes/sockets HTTP :
//   1. Vérification stricte de l'IP cliente (loopback toujours admis,
//      IP LAN uniquement si lanEnabled + jeton + IP dans lanAllowedIps).
//   2. Vérification d'origine (anti DNS-rebinding).
//   3. Vérification obligatoire du jeton Bearer (SHA-256 temps constant).
//   4. Routage JSON-RPC 2.0 vers `handleMcpMessage` sur le moteur
//      multi-coffres `vaultGatewayCore`.
//
//////////////////////////////////////////////////////////////////////////////

import { createHash } from 'crypto';
import type http from 'http';

import {
  isIpAllowedForLan,
  sameTokenHash,
} from '../../mobile/lib/ai/aiPolicy';
import { bearerToken, handleMcpMessage, isAllowedOrigin } from '../../mobile/lib/ai/mcpCore';
import { appendVaultJournal, type createVaultGateway } from './vaultGatewayCore';

const MAX_BODY = 1024 * 1024;

function send(res: http.ServerResponse, status: number, body?: object): void {
  res.writeHead(status, body ? { 'Content-Type': 'application/json; charset=utf-8' } : {});
  res.end(body ? JSON.stringify(body) : undefined);
}

export type VaultGatewayInstance = ReturnType<typeof createVaultGateway>;

export function createAiGatewayRequestHandler(
  gateway: VaultGatewayInstance,
  getRemoteAddress?: (req: http.IncomingMessage) => string | undefined,
) {
  return async function handleAiGatewayRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const loaded = gateway.loadGlobalSettings();
    const { settings, activeVault } = loaded;

    // 1. Filtrage IP strict avant tout traitement (403 immédiat si IP hors liste).
    const remoteIp = getRemoteAddress ? getRemoteAddress(req) : req.socket?.remoteAddress;
    if (!isIpAllowedForLan(remoteIp, settings)) {
      if (activeVault) {
        appendVaultJournal(activeVault.path, {
          at: new Date().toISOString(),
          action: 'auth',
          tool: 'auth',
          source: 'mcp',
          client: remoteIp ?? 'ip-inconnue',
          path: remoteIp ?? 'ip-inconnue',
          decision: 'deny',
          reason: `Adresse IP non autorisée (${remoteIp ?? 'inconnue'}).`,
          resultSummary: `Refusé : IP non autorisée (${remoteIp ?? 'inconnue'})`,
        });
      }
      return send(res, 403, { error: 'Adresse IP non autorisée' });
    }

    // 2. Origine navigateur (anti DNS-rebinding).
    if (!isAllowedOrigin(req.headers.origin, settings.lanEnabled ? settings.lanAllowedIps : undefined)) {
      return send(res, 403, { error: 'Origine refusée' });
    }

    const url = (req.url ?? '').split('?')[0];
    if (url !== '/mcp') return send(res, 404, { error: 'Introuvable — utiliser /mcp' });

    // 3. Jeton Bearer obligatoire (comparaison SHA-256 en temps constant).
    const token = bearerToken(req.headers.authorization);
    const hash = token ? createHash('sha256').update(token, 'utf8').digest('hex') : '';
    if (!settings.enabled || !settings.tokenHash || !token || !sameTokenHash(hash, settings.tokenHash)) {
      if (activeVault && (token || remoteIp)) {
        appendVaultJournal(activeVault.path, {
          at: new Date().toISOString(),
          action: 'auth',
          tool: 'auth',
          source: 'mcp',
          ...(remoteIp ? { client: remoteIp } : {}),
          path: remoteIp ?? '',
          decision: 'deny',
          reason: settings.enabled ? 'Jeton manquant, invalide ou révoqué.' : 'Passerelle désactivée.',
          resultSummary: settings.enabled ? 'Refusé : jeton manquant ou invalide' : 'Refusé : passerelle désactivée',
        });
      }
      return send(res, 401, { error: 'Jeton manquant, invalide ou passerelle désactivée' });
    }

    if (req.method === 'GET' || req.method === 'DELETE') return send(res, 405);
    if (req.method !== 'POST') return send(res, 405);

    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > MAX_BODY) return send(res, 413);
      chunks.push(chunk as Buffer);
    }

    let payload: unknown;
    try {
      payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      return send(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON invalide' } });
    }

    const userAgent = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 80) : undefined;
    const clientLabel = remoteIp ? `${userAgent ? `${userAgent} · ` : ''}${remoteIp}` : userAgent;
    const deps = gateway.createMcpDeps(clientLabel, 'mcp');

    const messages = Array.isArray(payload) ? payload : [payload];
    const replies = (await Promise.all(messages.map((m) => handleMcpMessage(m as object, deps)))).filter(
      (r): r is object => r !== null,
    );
    if (replies.length === 0) return send(res, 202);
    res.setHeader('Mcp-Session-Id', 'local');
    return send(res, 200, Array.isArray(payload) ? replies : replies[0]);
  };
}
