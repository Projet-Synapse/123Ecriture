import { createHash } from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

import { createAiGatewayRequestHandler } from '../../../desktop/electron/aiGatewayHttp';
import { createVaultGateway, flushVaultJournals, subscribeVaultJournal } from '../../../desktop/electron/vaultGatewayCore';
import {
  computeAiActivityStats,
  filterAiActivity,
  formatJournalProof,
  formatJournalToolLabel,
  inferJournalSource,
  mergeAiJournals,
  summarizeAssistantTools,
} from './aiActivity';
import {
  AI_JOURNAL_PATH,
  DEFAULT_AI_GATEWAY,
  parseAiJournal,
  type AiGatewaySettings,
  type AiJournalEntry,
} from './aiPolicy';
import type { AiStep } from './aiProcess';

const tempDirs: string[] = [];

function makeTempVault(name: string, files: Record<string, string>, prefs?: { aiGateway?: Partial<AiGatewaySettings>; aiLockedPaths?: string[] }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `123ecriture-act-${name}-`));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf-8');
  }
  if (prefs) {
    const metaDir = path.join(dir, '.123ecriture');
    fs.mkdirSync(metaDir, { recursive: true });
    fs.writeFileSync(path.join(metaDir, 'preferences.json'), JSON.stringify(prefs), 'utf-8');
  }
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('parseAiJournal — rétrocompatibilité JSON et JSONL', () => {
  it('lit les anciennes entrées JSON sans champs enrichis', () => {
    const legacy = JSON.stringify([
      { at: '2026-12-20T10:00:00.000Z', action: 'read', path: 'Notes/A.md', decision: 'allow', reason: 'Lu.' },
      { at: '2026-12-20T09:00:00.000Z', action: 'auth', path: '192.168.1.45', decision: 'deny', reason: 'IP refusée' },
    ]);
    const parsed = parseAiJournal(legacy);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({ action: 'read', path: 'Notes/A.md', decision: 'allow', reason: 'Lu.' });
    expect(parsed[0].source).toBeUndefined();
    expect(inferJournalSource(parsed[0])).toBe('assistant');
    expect(inferJournalSource(parsed[1])).toBe('mcp');
    expect(formatJournalToolLabel(parsed[0])).toBe('read');
    expect(formatJournalProof(parsed[0])).toBe('Lu.');
  });

  it('lit des lignes JSONL (une entrée par ligne) en ignorant les lignes invalides', () => {
    const jsonl = [
      JSON.stringify({ at: '2026-12-21T12:00:00.000Z', action: 'read', tool: 'read_file', source: 'mcp', path: 'Monde/A.md', decision: 'allow', reason: 'Lu.', resultSummary: '420 car. lus', durationMs: 7 }),
      'ligne-corrompue',
      '',
      JSON.stringify({ at: '2026-12-21T11:59:00.000Z', action: 'create', tool: 'create_file', source: 'assistant', path: 'B.md', decision: 'error', reason: 'Échec', resultSummary: 'Erreur : existe déjà' }),
    ].join('\n');
    const parsed = parseAiJournal(jsonl);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({ source: 'mcp', tool: 'read_file', resultSummary: '420 car. lus', durationMs: 7 });
    expect(parsed[1]).toMatchObject({ source: 'assistant', tool: 'create_file', decision: 'error' });
  });
});

describe('aiActivity — compteurs, filtres, fusion et résumé assistant', () => {
  const sample: AiJournalEntry[] = [
    { at: '2026-12-21T12:05:00Z', action: 'read', tool: 'read_file', source: 'mcp', vault: 'WORLDBUILDING', path: 'A.md', decision: 'allow', reason: 'Lu.', resultSummary: '1 240 car. lus' },
    { at: '2026-12-21T12:04:00Z', action: 'search', tool: 'search', source: 'assistant', vault: 'WORLDBUILDING', path: 'recherche : dragon', decision: 'allow', reason: '3 résultat(s).', resultSummary: '3 résultats trouvés' },
    { at: '2026-12-21T12:03:00Z', action: 'create', tool: 'create_file', source: 'mcp', vault: 'WORLDBUILDING', path: 'New.md', decision: 'allow', reason: 'Créé', resultSummary: 'Note créée (+410 car.)' },
    { at: '2026-12-21T12:02:00Z', action: 'edit', tool: 'edit_file', source: 'mcp', vault: 'WORLDBUILDING', path: 'A.md', decision: 'ask', reason: 'Confirmation', resultSummary: 'En attente de confirmation (#w1)' },
    { at: '2026-12-21T12:01:00Z', action: 'auth', tool: 'auth', source: 'mcp', path: '192.168.1.99', decision: 'deny', reason: 'IP refusée', resultSummary: 'Refusé : IP non autorisée' },
    { at: '2026-12-21T12:00:00Z', action: 'create', tool: 'create_file', source: 'assistant', path: 'Dup.md', decision: 'error', reason: 'Existe déjà', resultSummary: 'Erreur : existe déjà' },
  ];

  it('calcule les compteurs synthétiques exacts', () => {
    expect(computeAiActivityStats(sample)).toEqual({
      total: 6,
      reads: 2,
      writes: 1,
      pending: 1,
      issues: 2,
    });
  });

  it('filtre par Tout / Lectures / Écritures / Refus & Erreurs', () => {
    expect(filterAiActivity(sample, 'all')).toHaveLength(6);
    expect(filterAiActivity(sample, 'reads')).toHaveLength(2);
    expect(filterAiActivity(sample, 'writes')).toHaveLength(3);
    expect(filterAiActivity(sample, 'issues')).toHaveLength(2);
  });

  it('fusionne et déduplique des journaux multi-coffres', () => {
    const merged = mergeAiJournals([[sample[2], sample[0]], [sample[0], sample[4]]]);
    expect(merged).toHaveLength(3);
    expect(merged[0].at).toBe('2026-12-21T12:05:00Z');
    expect(merged[2].at).toBe('2026-12-21T12:01:00Z');
  });

  it('résume les outils vérifiés de l’assistant et détecte l’absence d’outil (anti-bluff)', () => {
    const none = summarizeAssistantTools(undefined);
    expect(none.total).toBe(0);
    expect(none.badgeText).toContain('Aucun outil appelé');

    const steps: AiStep[] = [
      { id: 's1', kind: 'vault_list', label: '📁 Liste : WORLDBUILDING', detail: '14 éléments', status: 'done' },
      { id: 's2', kind: 'vault_read', label: '📄 Lecture : Monde/A.md', detail: '1 240 car.', status: 'done' },
      { id: 's3', kind: 'vault_read', label: '📄 Lecture : Monde/A.md', status: 'done', repeated: true },
    ];
    const ok = summarizeAssistantTools(steps);
    expect(ok.verifiedCount).toBe(2);
    expect(ok.badgeText).toBe('✅ 2 outils vérifiés');
    expect(ok.items).toHaveLength(2);

    const deniedStep: AiStep = { id: 's4', kind: 'vault_read', label: '📄 Privé.md', detail: 'Verrouillé', status: 'denied' };
    const mixed = summarizeAssistantTools([...steps, deniedStep]);
    expect(mixed.badgeText).toBe('✅ 2 outils vérifiés · 1 refus/erreur');
  });
});

describe('passerelle multi-coffres — preuves enrichies, temps réel, effacement sûr et auth sans secret', () => {
  it('enregistre source, tool, vault, resultSummary et durationMs, diffuse en direct et efface sans toucher aux notes', async () => {
    const secretToken = 'ecr_super_secret_token_never_log_me_12345';
    const tokenHash = createHash('sha256').update(secretToken, 'utf8').digest('hex');
    const settings: AiGatewaySettings = {
      ...DEFAULT_AI_GATEWAY,
      enabled: true,
      allowedVaultIds: ['v1', 'v2'],
      lanEnabled: true,
      lanAllowedIps: ['192.168.1.45'],
      tokenHash,
      permissions: {
        ...DEFAULT_AI_GATEWAY.permissions,
        create: 'allow',
        edit: 'ask',
      },
    };

    const v1Path = makeTempVault('v1', { 'Accueil.md': 'Bonjour le monde' }, { aiGateway: settings });
    const v2Path = makeTempVault('v2', { 'Lore/Dragon.md': 'Un grand dragon ancien.' }, { aiGateway: settings });
    const gateway = createVaultGateway({
      getVaults: () => [
        { id: 'v1', name: 'ÉPANOUISSEMENT', path: v1Path, cloudLinked: false, remoteVaultId: null },
        { id: 'v2', name: 'WORLDBUILDING', path: v2Path, cloudLinked: false, remoteVaultId: null },
      ],
      getActiveVaultId: () => 'v1',
      getAppPreferences: () => ({ aiGateway: settings, aiLockedPaths: [] }),
    });

    const liveEntries: AiJournalEntry[] = [];
    const unsub = subscribeVaultJournal((entry) => liveEntries.push(entry));

    try {
      // 1. Appels assistant intégré (source = 'assistant')
      await gateway.callTool('list_vaults', {}, 'Assistant');
      await gateway.callTool('list_files', { vault: 'WORLDBUILDING' }, 'Assistant');
      await gateway.callTool('read_file', { vault: 'WORLDBUILDING', path: 'Lore/Dragon.md' }, 'Assistant');
      await gateway.callTool('search', { vault: 'WORLDBUILDING', query: 'dragon' }, 'Assistant');
      await gateway.callTool('create_file', { vault: 'WORLDBUILDING', path: 'Lore/New.md', content: 'Contenu test' }, 'Assistant');

      // 2. Appel écriture en mode ask puis approbation
      const editRun = await gateway.callTool('edit_file', { vault: 'WORLDBUILDING', path: 'Lore/New.md', content: 'Suite', mode: 'append' }, 'Murphy', 'mcp');
      expect(editRun.trace?.pendingId).toBeTruthy();
      await gateway.approvePending(editRun.trace!.pendingId!);

      // 3. Requête HTTP MCP refusée (IP non autorisée + mauvais jeton) : zéro fuite de secret
      const handler = createAiGatewayRequestHandler(gateway, () => '192.168.1.99');
      const server = http.createServer((req, res) => void handler(req, res));
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      try {
        const resp = await fetch(`http://127.0.0.1:${port}/mcp`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${secretToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_vaults', arguments: {} } }),
        });
        expect(resp.status).toBe(403);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }

      await flushVaultJournals();

      // Diffusion temps réel reçue
      expect(liveEntries.length).toBeGreaterThanOrEqual(7);

      // Agrégation multi-coffres via listAllJournals
      const all = await gateway.listAllJournals();
      expect(all.some((e) => e.tool === 'list_vaults' && e.source === 'assistant' && e.resultSummary === '2 coffres listés')).toBe(true);
      expect(all.some((e) => e.tool === 'list_files' && e.vault === 'WORLDBUILDING' && e.resultSummary === '1 élément listé')).toBe(true);
      expect(all.some((e) => e.tool === 'read_file' && e.vault === 'WORLDBUILDING' && e.resultSummary === '23 car. lus')).toBe(true);
      expect(all.some((e) => e.tool === 'search' && e.vault === 'WORLDBUILDING' && e.resultSummary === '1 résultat trouvé')).toBe(true);
      expect(all.some((e) => e.tool === 'create_file' && e.resultSummary === 'Note créée (+12 car.)')).toBe(true);
      expect(all.some((e) => e.tool === 'edit_file' && e.source === 'mcp' && e.decision === 'ask')).toBe(true);
      expect(all.some((e) => e.tool === 'edit_file' && e.source === 'mcp' && e.decision === 'allow' && e.resultSummary?.includes('approuvé'))).toBe(true);
      expect(all.some((e) => e.tool === 'auth' && e.source === 'mcp' && e.decision === 'deny' && e.resultSummary?.includes('IP non autorisée'))).toBe(true);

      // Aucun secret dans les fichiers journaux
      const rawV1 = fs.readFileSync(path.join(v1Path, ...AI_JOURNAL_PATH.split('/')), 'utf-8');
      const rawV2 = fs.readFileSync(path.join(v2Path, ...AI_JOURNAL_PATH.split('/')), 'utf-8');
      expect(rawV1).not.toContain(secretToken);
      expect(rawV2).not.toContain(secretToken);

      // Effacement du journal : vide les journaux, ne touche JAMAIS aux notes
      await gateway.clearAllJournals();
      expect(await gateway.listAllJournals()).toEqual([]);
      expect(fs.readFileSync(path.join(v1Path, 'Accueil.md'), 'utf-8')).toBe('Bonjour le monde');
      expect(fs.readFileSync(path.join(v2Path, 'Lore/Dragon.md'), 'utf-8')).toBe('Un grand dragon ancien.');
    } finally {
      unsub();
    }
  });
});
