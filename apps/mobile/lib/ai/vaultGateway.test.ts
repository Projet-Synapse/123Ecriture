import { createHash } from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

import { createAiGatewayRequestHandler } from '../../../desktop/electron/aiGatewayHttp';
import {
  createVaultGateway,
  flushVaultJournals,
  resolveInVaultSafe,
} from '../../../desktop/electron/vaultGatewayCore';
import type { VaultRegistryEntry } from '../../../desktop/electron/types';
import {
  AI_JOURNAL_PATH,
  DEFAULT_AI_GATEWAY,
  parseAiJournal,
  type AiGatewaySettings,
} from './aiPolicy';

const tempDirs: string[] = [];

function mkTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeVaultFile(vaultPath: string, rel: string, content: string): void {
  const full = path.join(vaultPath, ...rel.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf-8');
}

function writeVaultPrefs(vaultPath: string, prefs: { aiGateway?: Partial<AiGatewaySettings>; aiLockedPaths?: string[] }): void {
  writeVaultFile(vaultPath, '.123ecriture/preferences.json', JSON.stringify(prefs, null, 2));
}

afterEach(async () => {
  await flushVaultJournals();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function setupMultiVaultFixture(gatewayPatch: Partial<AiGatewaySettings> = {}) {
  const root = mkTempDir('123ecriture-gw-');
  const v1Path = path.join(root, 'Roman');
  const v2Path = path.join(root, 'NotesPerso');
  const v3Path = path.join(root, 'Secret');
  fs.mkdirSync(v1Path, { recursive: true });
  fs.mkdirSync(v2Path, { recursive: true });
  fs.mkdirSync(v3Path, { recursive: true });

  const vaults: VaultRegistryEntry[] = [
    { id: 'v1', name: 'Roman', path: v1Path, cloudLinked: false, remoteVaultId: null },
    { id: 'v2', name: 'NotesPerso', path: v2Path, cloudLinked: false, remoteVaultId: null },
    { id: 'v3', name: 'Secret', path: v3Path, cloudLinked: false, remoteVaultId: null },
  ];

  const settings: AiGatewaySettings = {
    ...DEFAULT_AI_GATEWAY,
    enabled: true,
    allowedVaultIds: ['v1', 'v2'],
    ...gatewayPatch,
  };

  writeVaultPrefs(v1Path, { aiGateway: settings, aiLockedPaths: ['BrouillonsPrivés'] });
  writeVaultPrefs(v2Path, { aiLockedPaths: ['Privé/Journal.md'] });
  writeVaultPrefs(v3Path, { aiLockedPaths: [] });

  writeVaultFile(v1Path, 'Chapitres/Chap1.md', '---\nstatut: brouillon\n---\nLe héros rencontre [[Aelis]].');
  writeVaultFile(v1Path, 'Personnages/Aelis.md', 'Aelis maîtrise la lumière ancienne.');
  writeVaultFile(v1Path, 'BrouillonsPrivés/Secret.md', 'Texte confidentiel verrouillé');
  writeVaultFile(v1Path, 'Orpheline.md', 'Note isolée sans lien.');
  writeVaultFile(v1Path, '.123ecriture/properties.json', JSON.stringify([{ id: 'p1', name: 'statut', type: 'text' }]));
  writeVaultFile(v1Path, '.123ecriture/occurrences.json', JSON.stringify([{ id: 'o1', word: 'lumière', description: 'Magie centrale' }]));
  writeVaultFile(
    v1Path,
    '.123ecriture/tasks.json',
    JSON.stringify([{ id: 't1', text: 'Relire [[Chap1]] et [[Secret]]', completed: false, createdAt: '2026-12-20T09:00:00Z' }]),
  );
  writeVaultFile(
    v1Path,
    '.123ecriture/events.json',
    JSON.stringify([{ id: 'e1', title: 'Session écriture', date: '2026-12-20' }]),
  );

  writeVaultFile(v2Path, 'Idées/Projet.md', 'Idée de passerelle multi-coffres pour Murphy.\n' + 'X'.repeat(15_000));
  writeVaultFile(v2Path, 'Privé/Journal.md', 'Entrée intime verrouillée dans NotesPerso');

  writeVaultFile(v3Path, 'CoffreInterdit.md', 'Ne doit jamais être vu');

  const gateway = createVaultGateway({
    getVaults: () => vaults,
    getActiveVaultId: () => 'v1',
    getAppPreferences: () => ({ aiGateway: settings, aiLockedPaths: ['BrouillonsPrivés'] }),
    now: () => new Date('2026-12-20T12:00:00Z'),
  });

  return { root, v1Path, v2Path, v3Path, vaults, settings, gateway };
}

describe('passerelle unifiée multi-coffres (vaultGatewayCore)', () => {
  it('autorise coffre par coffre, refuse les coffres non autorisés et respecte les verrous par coffre', async () => {
    const { gateway } = setupMultiVaultFixture();

    const vaultsRes = await gateway.callTool('list_vaults', {});
    const vaultsText = vaultsRes.result.content[0].text;
    expect(vaultsText).toContain('Roman (actif)');
    expect(vaultsText).toContain('NotesPerso');
    expect(vaultsText).not.toContain('Secret');

    // Accès refusé sur le coffre non autorisé
    const deniedVault = await gateway.callTool('list_files', { vault: 'Secret' });
    expect(deniedVault.result.isError).toBe(true);
    expect(deniedVault.result.content[0].text).toContain('non autorisé');

    // Accès autorisé sur le 2e coffre sans changer le coffre actif
    const v2List = await gateway.callTool('list_files', { vault: 'NotesPerso' });
    expect(v2List.result.isError).toBeFalsy();
    expect(v2List.result.content[0].text).toContain('Idées/Projet.md');
    expect(v2List.result.content[0].text).not.toContain('Privé/Journal.md');

    // Verrou propre au 2e coffre respecté
    const v2Locked = await gateway.callTool('read_file', { vault: 'NotesPerso', path: 'Privé/Journal.md' });
    expect(v2Locked.result.isError).toBe(true);
    expect(v2Locked.result.content[0].text).toContain('verrouillé');

    // Path traversal strictement bloqué
    const traversal = await gateway.callTool('read_file', { vault: 'Roman', path: '../Secret/CoffreInterdit.md' });
    expect(traversal.result.isError).toBe(true);
    expect(() => resolveInVaultSafe(setupMultiVaultFixture().v1Path, '../Secret/CoffreInterdit.md')).toThrow();
  });

  it('lecture complète paginée (offset/limit) et outils d’index multi-coffres', async () => {
    const { gateway } = setupMultiVaultFixture();

    // Lecture paginée sur le 2e coffre (> 8 000 car. sans blocage)
    const full = await gateway.callTool('read_file', { vault: 'NotesPerso', path: 'Idées/Projet.md' });
    expect(full.result.isError).toBeFalsy();
    expect(full.result.content[0].text.length).toBeGreaterThan(15_000);

    const chunk = await gateway.callTool('read_file', { vault: 'NotesPerso', path: 'Idées/Projet.md', offset: 0, limit: 20 });
    expect(chunk.result.content[0].text).toContain('suite avec offset: 20');

    // Recherche complète multi-coffres (n'expose jamais le verrouillé)
    const searchV2 = await gateway.callTool('search', { vault: 'NotesPerso', query: 'Murphy' });
    expect(searchV2.result.content[0].text).toContain('Idées/Projet.md');
    const searchLocked = await gateway.callTool('search', { vault: 'NotesPerso', query: 'intime' });
    expect(searchLocked.result.content[0].text).not.toContain('Privé/Journal.md');

    // Index : tâches, calendrier, propriétés, occurrences, graphe
    const tasks = await gateway.callTool('list_tasks', { vault: 'Roman' });
    expect(tasks.result.content[0].text).toContain('Relire');
    expect(tasks.result.content[0].text).toContain('[note privée]');

    const events = await gateway.callTool('list_events', { vault: 'Roman', period: 'today' });
    expect(events.result.content[0].text).toContain('Session écriture');

    const props = await gateway.callTool('list_properties', { vault: 'Roman', includeValues: true });
    expect(props.result.content[0].text).toContain('statut');
    expect(props.result.content[0].text).toContain('brouillon');

    const occ = await gateway.callTool('list_occurrences', { vault: 'Roman', word: 'lumière' });
    expect(occ.result.content[0].text).toContain('Personnages/Aelis.md');

    const graphLinks = await gateway.callTool('graph_info', { vault: 'Roman', mode: 'links', path: 'Chapitres/Chap1.md' });
    expect(graphLinks.result.content[0].text).toContain('Personnages/Aelis.md');

    const graphOrphans = await gateway.callTool('graph_info', { vault: 'Roman', mode: 'orphans' });
    expect(graphOrphans.result.content[0].text).toContain('Orpheline.md');
  });

  it('écritures avec politique deny / ask (file de confirmation accept/reject) / allow + journal', async () => {
    // 1. Politique par défaut = ask → mise en attente + accept / reject
    const fx = setupMultiVaultFixture();
    const askCreate = await fx.gateway.callTool('create_file', {
      vault: 'NotesPerso',
      path: 'Idées/Nouvelle.md',
      content: 'Bonjour Murphy',
    });
    expect(askCreate.result.isError).toBeFalsy();
    expect(askCreate.result.content[0].text).toContain('Confirmation requise');
    expect(fs.existsSync(path.join(fx.v2Path, 'Idées', 'Nouvelle.md'))).toBe(false);

    const pending = fx.gateway.listPending();
    expect(pending).toHaveLength(1);
    expect(pending[0].vaultName).toBe('NotesPerso');

    const approved = await fx.gateway.approvePending(pending[0].id);
    expect(approved.ok).toBe(true);
    expect(fs.readFileSync(path.join(fx.v2Path, 'Idées', 'Nouvelle.md'), 'utf-8')).toBe('Bonjour Murphy');
    expect(fx.gateway.listPending()).toHaveLength(0);

    // Demande refusée par l'utilisatrice
    const askDelete = await fx.gateway.callTool('delete_file', {
      vault: 'NotesPerso',
      path: 'Idées/Nouvelle.md',
    });
    expect(askDelete.trace.pendingId).toBeTruthy();
    const rejected = fx.gateway.rejectPending(askDelete.trace.pendingId!);
    expect(rejected.ok).toBe(true);
    expect(fs.existsSync(path.join(fx.v2Path, 'Idées', 'Nouvelle.md'))).toBe(true);

    // Vérifie que le journal du coffre cible enregistre bien ask / allow / deny
    await flushVaultJournals();
    const journalRaw = fs.readFileSync(path.join(fx.v2Path, ...AI_JOURNAL_PATH.split('/')), 'utf-8');
    const entries = parseAiJournal(journalRaw);
    expect(entries.some((e) => e.action === 'create' && e.decision === 'ask')).toBe(true);
    expect(entries.some((e) => e.action === 'create' && e.decision === 'allow')).toBe(true);
    expect(entries.some((e) => e.action === 'delete' && e.decision === 'deny')).toBe(true);

    // 2. Politique deny → refus immédiat
    const fxDeny = setupMultiVaultFixture({
      permissions: { ...DEFAULT_AI_GATEWAY.permissions, create: 'deny' },
    });
    const denied = await fxDeny.gateway.callTool('create_file', {
      vault: 'Roman',
      path: 'Interdit.md',
      content: 'non',
    });
    expect(denied.result.isError).toBe(true);
    expect(fs.existsSync(path.join(fxDeny.v1Path, 'Interdit.md'))).toBe(false);

    // 3. Politique allow → exécution directe (create, edit append, move, delete vers .trash)
    const fxAllow = setupMultiVaultFixture({
      permissions: { ...DEFAULT_AI_GATEWAY.permissions, create: 'allow', edit: 'allow', move: 'allow', delete: 'allow' },
    });
    await fxAllow.gateway.callTool('create_file', { vault: 'Roman', path: 'Test.md', content: 'Ligne 1' });
    await fxAllow.gateway.callTool('edit_file', { vault: 'Roman', path: 'Test.md', content: 'Ligne 2', mode: 'append' });
    expect(fs.readFileSync(path.join(fxAllow.v1Path, 'Test.md'), 'utf-8')).toBe('Ligne 1\nLigne 2');

    await fxAllow.gateway.callTool('move_file', { vault: 'Roman', path: 'Test.md', destPath: 'Archive/Test2.md' });
    expect(fs.existsSync(path.join(fxAllow.v1Path, 'Test.md'))).toBe(false);
    expect(fs.existsSync(path.join(fxAllow.v1Path, 'Archive', 'Test2.md'))).toBe(true);

    await fxAllow.gateway.callTool('delete_file', { vault: 'Roman', path: 'Archive/Test2.md' });
    expect(fs.existsSync(path.join(fxAllow.v1Path, 'Archive', 'Test2.md'))).toBe(false);
    expect(fs.existsSync(path.join(fxAllow.v1Path, '.trash', 'Archive', 'Test2.md'))).toBe(true);
  });
});

describe('sécurité LAN du serveur HTTP MCP (aiGatewayHttp)', () => {
  const token = 'ecr_test_secret_token_murphy_123456';
  const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex');

  async function postMcp(
    gateway: ReturnType<typeof createVaultGateway>,
    opts: { remoteIp: string; auth?: string; origin?: string; body?: object },
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const handler = createAiGatewayRequestHandler(gateway, () => opts.remoteIp);
    const server = http.createServer((req, res) => {
      void handler(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const payload = JSON.stringify(
        opts.body ?? { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_vaults', arguments: {} } },
      );
      return await new Promise((resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port,
            path: '/mcp',
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(payload),
              ...(opts.auth ? { Authorization: opts.auth } : {}),
              ...(opts.origin ? { Origin: opts.origin } : {}),
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c) => chunks.push(c as Buffer));
            res.on('end', () => {
              const raw = Buffer.concat(chunks).toString('utf8');
              resolve({ status: res.statusCode ?? 0, body: raw ? (JSON.parse(raw) as Record<string, unknown>) : {} });
            });
          },
        );
        req.on('error', reject);
        req.write(payload);
        req.end();
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  it('refuse sans jeton (401), refuse IP non autorisée (403), accepte 192.168.1.45 et ::ffff:192.168.1.45 avec bon jeton (200)', async () => {
    const { gateway } = setupMultiVaultFixture({
      tokenHash,
      lanEnabled: true,
      lanAllowedIps: ['192.168.1.45'],
    });

    // Sans jeton → 401
    const noToken = await postMcp(gateway, { remoteIp: '192.168.1.45' });
    expect(noToken.status).toBe(401);

    // Mauvais jeton → 401
    const badToken = await postMcp(gateway, { remoteIp: '192.168.1.45', auth: 'Bearer wrong_token' });
    expect(badToken.status).toBe(401);

    // IP hors liste (même avec bon jeton) → 403
    const badIp = await postMcp(gateway, { remoteIp: '192.168.1.99', auth: `Bearer ${token}` });
    expect(badIp.status).toBe(403);

    // Origine malveillante → 403
    const badOrigin = await postMcp(gateway, {
      remoteIp: '192.168.1.45',
      auth: `Bearer ${token}`,
      origin: 'https://evil.example',
    });
    expect(badOrigin.status).toBe(403);

    // Murphy IPv4 exacte + bon jeton → 200
    const okV4 = await postMcp(gateway, { remoteIp: '192.168.1.45', auth: `Bearer ${token}` });
    expect(okV4.status).toBe(200);
    expect(JSON.stringify(okV4.body)).toContain('Roman');
    expect(JSON.stringify(okV4.body)).toContain('NotesPerso');
    expect(JSON.stringify(okV4.body)).not.toContain('Secret');

    // Murphy IPv4 mappée IPv6 (::ffff:192.168.1.45) + bon jeton → 200
    const okMapped = await postMcp(gateway, { remoteIp: '::ffff:192.168.1.45', auth: `Bearer ${token}` });
    expect(okMapped.status).toBe(200);
    expect(JSON.stringify(okMapped.body)).toContain('Roman');

    // Loopback toujours accepté avec bon jeton → 200
    const okLoopback = await postMcp(gateway, { remoteIp: '127.0.0.1', auth: `Bearer ${token}` });
    expect(okLoopback.status).toBe(200);
  });

  it('refuse toute IP LAN si lanEnabled est désactivé', async () => {
    const { gateway } = setupMultiVaultFixture({
      tokenHash,
      lanEnabled: false,
      lanAllowedIps: ['192.168.1.45'],
    });
    const blocked = await postMcp(gateway, { remoteIp: '192.168.1.45', auth: `Bearer ${token}` });
    expect(blocked.status).toBe(403);
    const localOk = await postMcp(gateway, { remoteIp: '127.0.0.1', auth: `Bearer ${token}` });
    expect(localOk.status).toBe(200);
  });
});
