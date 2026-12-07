// Moteur de recherche dans le contenu du process main (desktop) — testé ici
// (vitest ne tourne que dans apps/mobile) sur un VRAI coffre sur disque.
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { clearNoteCache, listTags, runContentSearch, walkAll } from '../../../desktop/electron/searchEngine';
import reference from './__fixtures__/recherche-reference.json';
import { generateSyntheticVault } from './syntheticVault';
import { SearchAbortedError } from './yieldToEventLoop';

const tmpDirs: string[] = [];
function makeVault(count: number, seed: number): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecr-recherche-'));
  tmpDirs.push(dir);
  for (const n of generateSyntheticVault(count, seed)) {
    const full = path.join(dir, n.relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, n.content);
  }
  return dir;
}

const NO_EXTRAS = { tasks: [], events: [] };

beforeEach(() => clearNoteCache());
afterAll(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

describe('runContentSearch (desktop) — mêmes résultats que la v0.5.5', () => {
  let vault: string;
  beforeAll(() => {
    vault = makeVault(100, 7);
    fs.writeFileSync(path.join(vault, 'Monde 1', 'carte.canvas'), '{}');
    fs.mkdirSync(path.join(vault, '.123ecriture'), { recursive: true });
    fs.writeFileSync(path.join(vault, '.123ecriture', 'secret.md'), 'dragon caché');
    fs.writeFileSync(path.join(vault, 'image.png'), 'x');
  });

  it('mêmes correspondances que la référence (même ensemble, en ignorant l’ordre du disque)', async () => {
    const extras = {
      tasks: [{ id: 't1', listId: 'l1', text: 'Écrire le chapitre dragon', description: 'voir fiche elfe', dueDate: '2026-12-25' }],
      events: [{ id: 'e1', title: 'Atelier écriture', date: '2026-12-10', notes: 'dragon' }],
    } as unknown as Parameters<typeof runContentSearch>[3];
    // Tâches/évènements : le moteur desktop n'a jamais renvoyé d'`offset` (rien
    // à ouvrir dans un fichier) alors que le moteur du renderer renvoie 0 —
    // écart historique sans effet, neutralisé ici.
    const asKey = (row: unknown[]) =>
      JSON.stringify(row[0] === 'task' || row[0] === 'calendar-event' ? [...row.slice(0, 4), null, row[5]] : row);
    for (const key of Object.keys(reference as Record<string, unknown>)) {
      const sep = key.lastIndexOf('|');
      const q = key.slice(0, sep);
      const caseSensitive = key.slice(sep + 1) === 'Aa';
      const got = (await runContentSearch(vault, q, { caseSensitive }, extras))
        // La pièce jointe (image.png) n'existe pas dans l'arbre de référence.
        .filter((x) => x.kind !== 'attachment')
        .map((x) =>
          asKey([
            x.kind,
            x.relPath || x.taskId || x.eventId,
            x.matchType,
            x.matchCount,
            x.offset ?? null,
            x.snippet ? crypto.createHash('sha1').update(x.snippet).digest('hex').slice(0, 8) : null,
          ]),
        )
        .sort();
      const want = ((reference as Record<string, unknown[][]>)[key] ?? []).map(asKey).sort();
      expect(got, `requête « ${key} »`).toEqual(want);
    }
  });

  it('les entrées cachées sont ignorées ; les pièces jointes sont trouvées par leur nom', async () => {
    const hits = await runContentSearch(vault, 'image', undefined, NO_EXTRAS);
    expect(hits.map((h) => [h.kind, h.relPath])).toEqual([['attachment', 'image.png']]);
    const secret = await runContentSearch(vault, 'caché', undefined, NO_EXTRAS);
    expect(secret.find((h) => h.relPath.includes('secret'))).toBeUndefined();
  });

  it('ordre : titre, puis mot-clé, puis contenu (stable)', async () => {
    const hits = await runContentSearch(vault, 'magie', undefined, NO_EXTRAS);
    const rank = { title: 0, tag: 1, content: 2, property: 3 } as const;
    const ranks = hits.map((h) => rank[h.matchType]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });
});

describe('runContentSearch (desktop) — annulation, plafond, cache', () => {
  it('annulée : lève SearchAbortedError', async () => {
    const vault = makeVault(500, 3);
    const controller = new AbortController();
    const promise = runContentSearch(vault, 'dragon', undefined, NO_EXTRAS, { signal: controller.signal });
    setTimeout(() => controller.abort(), 3);
    await expect(promise).rejects.toBeInstanceOf(SearchAbortedError);
  });

  it('plafond : N premiers résultats', async () => {
    const vault = makeVault(200, 5);
    const all = await runContentSearch(vault, 'dragon', undefined, NO_EXTRAS);
    const top = await runContentSearch(vault, 'dragon', undefined, NO_EXTRAS, { limit: 7 });
    expect(top).toEqual(all.slice(0, 7));
  });

  it('cache : une note modifiée sur disque est relue (date/taille), les autres non', async () => {
    const vault = makeVault(40, 9);
    const first = await runContentSearch(vault, 'licorne', undefined, NO_EXTRAS);
    expect(first).toHaveLength(0);
    const entries = await walkAll(vault, vault);
    const target = entries.find((e) => e.kind === 'markdown');
    expect(target).toBeDefined();
    fs.writeFileSync(target!.fullPath, 'Une licorne apparaît ici.');
    const second = await runContentSearch(vault, 'licorne', undefined, NO_EXTRAS);
    expect(second.map((r) => r.relPath)).toEqual([target!.relPath]);
    // Plus de licorne → disparaît (même taille impossible, la date change).
    fs.writeFileSync(target!.fullPath, 'Plus rien.');
    const third = await runContentSearch(vault, 'licorne', undefined, NO_EXTRAS);
    expect(third).toHaveLength(0);
  });
});

describe('listTags (desktop)', () => {
  it('regroupe les notes par #mot-clé, trié', async () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'ecr-tags-'));
    tmpDirs.push(vault);
    fs.writeFileSync(path.join(vault, 'a.md'), 'Texte #Magie et #idée');
    fs.writeFileSync(path.join(vault, 'b.mdx'), '---\ntitre: x\n---\n#magie ici');
    fs.writeFileSync(path.join(vault, 'c.md'), 'pas de tag# ici');
    const tags = await listTags(vault);
    expect(tags.map((t) => t.tag)).toEqual(['idée', 'magie']);
    expect(tags.find((t) => t.tag === 'magie')?.notes.map((n) => n.relPath).sort()).toEqual(['a.md', 'b.mdx']);
  });
});

//////// Performance sur un coffre de 3 000 notes ////////////////////////////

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

describe('runContentSearch (desktop) — grand coffre (3 000 notes sur disque)', () => {
  it('le process main reste réactif et les requêtes répétées sont servies par le cache', async () => {
    const vault = makeVault(3000, 11);
    const cold = await maxBlock(() => runContentSearch(vault, 'dragon', undefined, NO_EXTRAS));
    const warm = await maxBlock(() => runContentSearch(vault, "guide d'expertise", undefined, NO_EXTRAS));
    const capped = await maxBlock(() => runContentSearch(vault, 'dragon', undefined, NO_EXTRAS, { limit: 300 }));
    expect(cold.result.length).toBeGreaterThan(1000);
    expect(capped.result).toHaveLength(300);
    expect(cold.maxBlockMs).toBeLessThan(250);
    expect(warm.maxBlockMs).toBeLessThan(250);
    expect(capped.maxBlockMs).toBeLessThan(250);
  }, 120000);
});
