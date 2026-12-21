// Non-régression ET performance du moteur de recherche dans le contenu
// (Android, Assistant, web) : résultats identiques à ceux de la v0.5.5, sans gel.
import crypto from 'crypto';

import { beforeEach, describe, expect, it } from 'vitest';

import reference from './__fixtures__/recherche-reference.json';
import { buildSyntheticSource as buildSource } from './syntheticVault';
import { clearVaultSearchCache, findAllFolded, findFolded, foldWithMap, searchVault, type VaultSearchSource } from './vaultSearch';
import { SearchAbortedError } from './yieldToEventLoop';

//////// Repli de texte : équivalence avec l'ancienne implémentation ////////////

// Copie CONFORME de foldWithMap avant la v0.5.6 (caractère par caractère).
function referenceFoldWithMap(text: string, caseSensitive = false): { folded: string; map: number[] } {
  let folded = '';
  const map: number[] = [];
  let i = 0;
  for (const ch of text) {
    let f = ch
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[\u2018\u2019\u02bc]/g, "'");
    if (!caseSensitive) f = f.toLowerCase();
    for (let k = 0; k < f.length; k += 1) map.push(i);
    folded += f;
    i += ch.length;
  }
  map.push(i);
  return { folded, map };
}

describe('repli de texte rapide = ancienne implémentation', () => {
  const POOL = [
    ...'abcXYZ019 \n\t.,;:!?-_/#[]()"\'',
    'é', 'è', 'ê', 'ë', 'à', 'ù', 'ç', 'ô', 'î', 'ï', 'É', 'È', 'À', 'Ç', 'Œ', 'œ', 'ß', 'İ', 'ı', 'Σ', 'ς', 'ñ', 'Ö',
    '\u0301', '\u0300', '\u0327', 'e\u0301', 'A\u030a', '’', '‘', 'ʼ', '⚙️', '👋', '🌍', '\ud83d', '\ude00', '\u00a0', '—', '…', '日本',
  ];
  function rand(seed: number): () => number {
    let a = seed;
    return () => {
      a = (a * 1664525 + 1013904223) >>> 0;
      return a / 4294967296;
    };
  }

  it('2 000 chaînes aléatoires (accents, NFD, emoji, substituts) : même texte, même table de positions', () => {
    const r = rand(42);
    for (let n = 0; n < 2000; n += 1) {
      const len = Math.floor(r() * 60);
      let text = '';
      for (let k = 0; k < len; k += 1) text += POOL[Math.floor(r() * POOL.length)];
      for (const cs of [false, true]) {
        const got = foldWithMap(text, { caseSensitive: cs });
        const want = referenceFoldWithMap(text, cs);
        expect(got.folded).toBe(want.folded);
        expect(got.map).toEqual(want.map);
      }
    }
  });

  it('textes longs (> 64 caractères, mémoïsés) : identiques aussi, et résultats de recherche inchangés', () => {
    const base = "L’été des élèves : Œuvre ÉCONOMIE d'Éléonore — ⚙️ 👋🌍 e\u0301cole. ".repeat(40);
    for (let pass = 0; pass < 2; pass += 1) {
      expect(foldWithMap(base).folded).toBe(referenceFoldWithMap(base).folded);
    }
    expect(findFolded(base, 'economie')).toEqual(
      (() => {
        const { folded, map } = referenceFoldWithMap(base);
        const at = folded.indexOf('economie');
        return { index: map[at], length: map[at + 8] - map[at] };
      })(),
    );
    expect(findAllFolded('Dragon dragon DRAGON', 'dragon')).toEqual([
      { index: 0, length: 6 },
      { index: 7, length: 6 },
      { index: 14, length: 6 },
    ]);
  });
});

beforeEach(() => clearVaultSearchCache());

//////// Équivalence avec les résultats de référence (v0.5.5) ///////////////

describe('searchVault — mêmes résultats que la v0.5.5', () => {
  it('38 requêtes (opérateurs, casse, accents, tâches, évènements) donnent exactement la référence', async () => {
    const s = buildSource(100, 7);
    s.folderOf(['Monde 1']).children.push({ type: 'note', relPath: 'Monde 1/carte.canvas', name: 'carte', kind: 'canvas', modifiedAt: 1 });
    const source: VaultSearchSource = {
      ...s.source,
      listTasks: async () => [{ id: 't1', listId: 'l1', text: 'Écrire le chapitre dragon', description: 'voir fiche elfe', dueDate: '2026-12-25' } as unknown as Task],
      listEvents: async () => [{ id: 'e1', title: 'Atelier écriture', date: '2026-12-10', notes: 'dragon' } as unknown as CalendarEvent],
    };
    const queries = Object.keys(reference as Record<string, unknown>);
    expect(queries.length).toBe(38);
    for (const key of queries) {
      const sep = key.lastIndexOf('|');
      const q = key.slice(0, sep);
      const caseSensitive = key.slice(sep + 1) === 'Aa';
      const got = (await searchVault(source, q, { caseSensitive })).map((x) => [
        x.kind,
        x.relPath || x.taskId || x.eventId,
        x.matchType,
        x.matchCount,
        x.offset ?? null,
        x.snippet ? crypto.createHash('sha1').update(x.snippet).digest('hex').slice(0, 8) : null,
      ]);
      expect(got, `requête « ${key} »`).toEqual((reference as Record<string, unknown[]>)[key]);
    }
  });
});

//////// Contrôle : annulation, plafond, cache ///////////////////////////////

describe('searchVault — annulation, plafond, cache', () => {
  it('annulée en cours de route : lève SearchAbortedError et cesse de lire', async () => {
    const s = buildSource(400, 3);
    const controller = new AbortController();
    const promise = searchVault(s.source, 'dragon', undefined, { signal: controller.signal });
    setTimeout(() => controller.abort(), 5);
    await expect(promise).rejects.toBeInstanceOf(SearchAbortedError);
    expect(s.reads).toBeLessThan(400);
  });

  it('déjà annulée : ne lit rien', async () => {
    const s = buildSource(50, 3);
    const controller = new AbortController();
    controller.abort();
    await expect(searchVault(s.source, 'dragon', undefined, { signal: controller.signal })).rejects.toBeInstanceOf(SearchAbortedError);
    expect(s.reads).toBe(0);
  });

  it('plafond : ne renvoie que les N meilleurs, dans le même ordre', async () => {
    const s = buildSource(200, 5);
    const all = await searchVault(s.source, 'dragon');
    const top = await searchVault(s.source, 'dragon', undefined, { limit: 10 });
    expect(all.length).toBeGreaterThan(10);
    expect(top).toEqual(all.slice(0, 10));
  });

  it('cache : 2e recherche sans relecture ; note modifiée → relue et résultat à jour', async () => {
    const s = buildSource(60, 9);
    await searchVault(s.source, 'dragon');
    const firstReads = s.reads;
    expect(firstReads).toBe(60);
    await searchVault(s.source, 'elfe');
    expect(s.reads).toBe(firstReads);

    const [path] = [...s.files.keys()];
    s.files.set(path, 'Un texte tout neuf avec le mot licorne.');
    s.mtimes.set(path, 999999);
    const parts = path.split('/');
    // met à jour la date de modification dans l'arbre
    const visit = (nodes: VaultTreeNode[]) => {
      for (const n of nodes) {
        if (n.type === 'folder') visit(n.children);
        else if (n.relPath === path) n.modifiedAt = 999999;
      }
    };
    visit(await s.source.listTree());
    expect(parts.length).toBeGreaterThan(1);
    const found = await searchVault(s.source, 'licorne');
    expect(found.map((r) => r.relPath)).toEqual([path]);
    expect(s.reads).toBe(firstReads + 1);
  });
});

//////// Performance : plus aucun gel ////////////////////////////////////////

// Plus long intervalle pendant lequel la boucle d'évènements n'a PAS pu
// traiter autre chose (saisie, rendu…).
async function maxBlock<T>(fn: () => Promise<T>): Promise<{ result: T; maxBlockMs: number; totalMs: number }> {
  let last = performance.now();
  let max = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    max = Math.max(max, now - last - 2);
    last = now;
  }, 2);
  const t0 = performance.now();
  last = t0;
  const result = await fn();
  const totalMs = performance.now() - t0;
  max = Math.max(max, performance.now() - last - 2);
  clearInterval(timer);
  return { result, maxBlockMs: max, totalMs };
}

describe('searchVault — grand coffre (3 000 notes)', () => {
  it('ne bloque jamais la boucle d’évènements longtemps, à froid comme à chaud', async () => {
    const s = buildSource(3000, 11);
    const cold = await maxBlock(() => searchVault(s.source, 'dragon'));
    const warm = await maxBlock(() => searchVault(s.source, "guide d'expertise"));
    const typed = await maxBlock(async () => {
      for (const q of ['d', 'dr', 'dra', 'drag', 'drago', 'dragon']) await searchVault(s.source, q);
    });
    // Avant (v0.5.5) : 1 200 à 2 200 ms de blocage d'un seul tenant. Seuil
    // volontairement large pour ne pas être fragile en CI (mesuré : ~10-50 ms).
    expect(cold.maxBlockMs).toBeLessThan(250);
    expect(warm.maxBlockMs).toBeLessThan(250);
    expect(typed.maxBlockMs).toBeLessThan(250);
    expect(cold.result.length).toBeGreaterThan(1000);
  }, 60000);

  it('avec un plafond de résultats, la liste renvoyée est tronquée sans bloquer', async () => {
    const s = buildSource(3000, 11);
    await searchVault(s.source, 'dragon');
    const warm = await maxBlock(() => searchVault(s.source, 'dragon', undefined, { limit: 300 }));
    expect(warm.result).toHaveLength(300);
    expect(warm.maxBlockMs).toBeLessThan(250);
  }, 60000);
});
