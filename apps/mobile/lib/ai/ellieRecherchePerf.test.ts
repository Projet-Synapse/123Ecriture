// Non-régression d'Ellie après la refonte de la recherche (v0.5.6) : son outil
// `search` continue de chercher dans le CONTENU, de respecter les verrous et
// les dossiers autorisés, de se replier mot par mot — mais sans jamais
// bloquer l'interface, même sur un coffre de 3 000 notes.
import { beforeEach, describe, expect, it } from 'vitest';

import { buildSyntheticSource } from '../search/syntheticVault';
import { clearVaultSearchCache } from '../search/vaultSearch';
import { DEFAULT_AI_GATEWAY, type AiGatewaySettings } from './aiPolicy';
import { createEllieVaultSearch } from './ellieVault';

const enabled: AiGatewaySettings = { ...DEFAULT_AI_GATEWAY, enabled: true };

beforeEach(() => clearVaultSearchCache());

async function maxBlock<T>(fn: () => Promise<T>): Promise<{ result: T; maxBlockMs: number }> {
  let last = performance.now();
  let max = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    max = Math.max(max, now - last - 2);
    last = now;
  }, 2);
  last = performance.now();
  const result = await fn();
  max = Math.max(max, performance.now() - last - 2);
  clearInterval(timer);
  return { result, maxBlockMs: max };
}

describe('outil search d’Ellie — grand coffre (3 000 notes)', () => {
  it('cherche toujours dans le contenu, plafonne à `limit`, sans bloquer l’interface', async () => {
    const s = buildSyntheticSource(3000, 21);
    const search = createEllieVaultSearch(async () => ({ settings: enabled, locked: [] }), s.source);
    const cold = await maxBlock(() => search('dragon', 8));
    expect(cold.result).toHaveLength(8);
    // Chaque extrait contient bien le mot cherché (recherche de CONTENU, pas seulement de noms).
    for (const hit of cold.result) {
      expect(hit.snippet === '(nom du fichier)' || /dragon/i.test(hit.snippet ?? '')).toBe(true);
    }
    const warm = await maxBlock(() => search('royaume ténèbres', 8));
    expect(cold.maxBlockMs).toBeLessThan(250);
    expect(warm.maxBlockMs).toBeLessThan(250);
  }, 60000);

  it('une phrase longue sans note qui les contienne tous : repli mot par mot, toujours fluide', async () => {
    const s = buildSyntheticSource(1500, 22);
    const search = createEllieVaultSearch(async () => ({ settings: enabled, locked: [] }), s.source);
    const run = await maxBlock(() => search('dragon elfe licorneinexistante sorcière prophétie couronne', 5));
    expect(run.result.length).toBeGreaterThan(0);
    expect(run.result.every((h) => h.relaxed)).toBe(true);
    expect(run.maxBlockMs).toBeLessThan(250);
  }, 60000);

  it('ne lit JAMAIS une note verrouillée ni hors des dossiers autorisés', async () => {
    const s = buildSyntheticSource(600, 23);
    const tree = await s.source.listTree();
    const lockedTop = tree[0].relPath;
    const lockedReads: string[] = [];
    const source = {
      listTree: s.source.listTree,
      readNote: async (p: string) => {
        if (p === lockedTop || p.startsWith(`${lockedTop}/`)) lockedReads.push(p);
        return s.source.readNote(p);
      },
    };
    const search = createEllieVaultSearch(async () => ({ settings: enabled, locked: [lockedTop] }), source);
    const hits = await search('dragon', 50);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.some((h) => h.relPath.startsWith(`${lockedTop}/`))).toBe(false);
    expect(lockedReads).toEqual([]);

    const allowedOnly = createEllieVaultSearch(
      async () => ({ settings: { ...enabled, allowedFolders: ['Dossier-inexistant'] }, locked: [] }),
      source,
    );
    expect(await allowedOnly('dragon', 10)).toEqual([]);
  }, 60000);
});
