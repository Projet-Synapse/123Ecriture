import { describe, expect, it } from 'vitest';

import { buildNameIndex, matchSubsequence, nameEntriesFromTree, nameHitToResult, rangesToSegments, searchNames, type NameEntry } from './nameSearch';
import { generateSyntheticVault } from './syntheticVault';

function note(relPath: string, kind: SearchResultKind = 'markdown'): NameEntry {
  const fileName = relPath.split('/').pop() ?? relPath;
  const name = kind === 'folder' || kind === 'attachment' ? fileName : fileName.replace(/\.[^.]+$/, '');
  return { relPath, name, fileName, kind };
}

function names(entries: NameEntry[], query: string, limit?: number): string[] {
  return searchNames(buildNameIndex(entries), query, { limit }).hits.map((h) => h.entry.relPath);
}

describe('matchSubsequence', () => {
  it('trouve les lettres dans l’ordre, fenêtre la plus serrée', () => {
    expect(matchSubsequence('dragon rouge', 'drgn')).toEqual([0, 1, 3, 5]);
    // « ab » : la 1re fenêtre possible serait a(0)…b(5) ; on resserre sur a(4)b(5).
    expect(matchSubsequence('axxxab', 'ab')).toEqual([4, 5]);
    expect(matchSubsequence('abc', 'cba')).toBeNull();
    expect(matchSubsequence('abc', '')).toBeNull();
  });
});

describe('searchNames — classement', () => {
  const entries = [
    note('Monde/Le dragon rouge.mdx'),
    note('Monde/Dragon.mdx'),
    note('Monde/Dragon rouge.mdx'),
    note('Dragonnerie/Autre.mdx'),
    note('Monde/Dr agon.mdx'),
    note('Archives/dragon/Notes.mdx'),
    note('Monde/Drapeau gonflé.mdx'),
  ];

  it('nom exact > début de nom > sous-chaîne > chemin > lettres dans l’ordre', () => {
    const r = names(entries, 'dragon');
    expect(r[0]).toBe('Monde/Dragon.mdx'); // exact
    expect(r[1]).toBe('Monde/Dragon rouge.mdx'); // début de nom
    expect(r[2]).toBe('Monde/Le dragon rouge.mdx'); // sous-chaîne dans le nom
    expect(r[3]).toBe('Dragonnerie/Autre.mdx'); // sous-chaîne dans le CHEMIN (dossier)
    expect(r[3 + 1]).toBe('Archives/dragon/Notes.mdx');
    // « Drapeau gonflé » : d-r-a-g-o-n dans l'ordre mais pas contigu
    expect(r).toContain('Monde/Drapeau gonflé.mdx');
    expect(r.indexOf('Monde/Drapeau gonflé.mdx')).toBeGreaterThan(r.indexOf('Archives/dragon/Notes.mdx'));
  });

  it('lettres dans l’ordre : « drgn » trouve Dragon', () => {
    expect(names(entries, 'drgn')).toContain('Monde/Dragon.mdx');
    expect(names([note('Dragon.mdx')], 'ngrd')).toEqual([]); // pas dans l'ordre
  });

  it('insensible à la casse, aux accents et aux apostrophes', () => {
    const e = [note("Guide d’expertise.mdx"), note('École des élèves.mdx'), note('Œuvre.mdx')];
    expect(names(e, "GUIDE D'EXPERTISE")).toEqual(['Guide d’expertise.mdx']);
    expect(names(e, 'ecole eleves')).toContain('École des élèves.mdx');
    expect(names(e, 'ÉCOLE')[0]).toBe('École des élèves.mdx');
    expect(names(e, "d'exp")).toEqual(['Guide d’expertise.mdx']);
  });

  it('les espaces de la requête ne comptent pas pour les lettres dans l’ordre', () => {
    expect(names([note("Guide d'expertise.mdx")], 'gui exp')).toEqual(["Guide d'expertise.mdx"]);
  });

  it('requête vide ou espaces : aucun résultat', () => {
    expect(names(entries, '')).toEqual([]);
    expect(names(entries, '   ')).toEqual([]);
  });

  it('une lettre absente de tout le chemin écarte l’entrée', () => {
    expect(names(entries, 'zzz')).toEqual([]);
  });

  it('notes avant dossiers à qualité égale, plafond respecté et total exact', () => {
    const e = [note('A/Carte', 'folder'), note('A/Carte.canvas', 'canvas')];
    expect(names(e, 'carte')).toEqual(['A/Carte.canvas', 'A/Carte']);
    const many = Array.from({ length: 300 }, (_, i) => note(`Dossier/Note ${i}.mdx`));
    const res = searchNames(buildNameIndex(many), 'note', { limit: 25 });
    expect(res.hits).toHaveLength(25);
    expect(res.total).toBe(300);
  });

  it('le nom avec extension est cherchable', () => {
    expect(names([note('x/rapport.mdx'), note('y/autre.mdx')], 'rapport.mdx')).toEqual(['x/rapport.mdx']);
  });

  it('tâches et évènements : trouvés par titre, ordonnés après les fichiers', () => {
    const e: NameEntry[] = [
      { relPath: '', name: 'Écrire le dragon', fileName: '', kind: 'task', taskId: 't1', taskListId: 'l1' },
      note('Dragon.mdx'),
    ];
    const hits = searchNames(buildNameIndex(e), 'dragon').hits;
    expect(hits[0].entry.relPath).toBe('Dragon.mdx');
    expect(nameHitToResult(hits[1])).toMatchObject({ kind: 'task', taskId: 't1', taskListId: 'l1', matchType: 'title' });
  });
});

describe('searchNames — surlignage', () => {
  it('surligne la sous-chaîne dans le texte ORIGINAL (accents conservés)', () => {
    const [hit] = searchNames(buildNameIndex([note('Monde/Élève brillant.mdx')]), 'eleve').hits;
    expect(rangesToSegments(hit.entry.name, hit.nameRanges)).toEqual([
      { text: 'Élève', isMatch: true },
      { text: ' brillant', isMatch: false },
    ]);
  });

  it('surligne chaque lettre d’une correspondance dans l’ordre', () => {
    const [hit] = searchNames(buildNameIndex([note('Dragon rouge.mdx')]), 'drgn').hits;
    const marked = rangesToSegments(hit.entry.name, hit.nameRanges).filter((s) => s.isMatch).map((s) => s.text);
    expect(marked.join('')).toBe('drgn'.replace('d', 'D'));
  });

  it('répartit le surlignage entre dossier et nom pour une correspondance de chemin', () => {
    const [hit] = searchNames(buildNameIndex([note('Monde/Dragon.mdx')]), 'monde/dra').hits;
    expect(hit.tier).toBe(3);
    expect(rangesToSegments('Monde', hit.folderRanges).filter((s) => s.isMatch).map((s) => s.text)).toEqual(['Monde']);
    expect(rangesToSegments(hit.entry.name, hit.nameRanges).filter((s) => s.isMatch).map((s) => s.text)).toEqual(['Dra']);
  });

  it('un dossier seul correspond via le chemin, sans surligner le nom', () => {
    const [hit] = searchNames(buildNameIndex([note('Archives/Notes.mdx')]), 'archi').hits;
    expect(hit.nameRanges).toEqual([]);
    expect(rangesToSegments('Archives', hit.folderRanges)[0]).toEqual({ text: 'Archi', isMatch: true });
  });
});

describe('nameEntriesFromTree', () => {
  it('aplatit l’arbre, ignore les entrées cachées', () => {
    const tree: VaultTreeNode[] = [
      {
        type: 'folder',
        relPath: 'Monde',
        name: 'Monde',
        children: [
          { type: 'note', relPath: 'Monde/Carte.canvas', name: 'Carte', kind: 'canvas', modifiedAt: 1 },
          { type: 'note', relPath: 'Monde/.cache.mdx', name: '.cache', kind: 'markdown', modifiedAt: 1 },
        ],
      },
      { type: 'folder', relPath: '.git', name: '.git', children: [] },
    ];
    expect(nameEntriesFromTree(tree).map((e) => [e.relPath, e.kind])).toEqual([
      ['Monde', 'folder'],
      ['Monde/Carte.canvas', 'canvas'],
    ]);
  });
});

describe('searchNames — perf sur grand coffre', () => {
  it('3 000 et 10 000 notes : index puis requêtes en quelques millisecondes', () => {
    for (const count of [3000, 10000]) {
      const notes = generateSyntheticVault(count);
      const entries = notes.map((n) => note(n.relPath));
      const t0 = performance.now();
      const index = buildNameIndex(entries);
      const buildMs = performance.now() - t0;
      let worst = 0;
      for (const q of ['d', 'dr', 'dra', 'drag', 'dragon', 'guide d expertise', 'zzzz', 'e', 'scene elfe']) {
        const t = performance.now();
        const res = searchNames(index, q, { limit: 100 });
        worst = Math.max(worst, performance.now() - t);
        expect(res.hits.length).toBeLessThanOrEqual(100);
      }
      // Marges très larges pour ne pas être fragile en CI ; en pratique : index < 150 ms, requête < 15 ms.
      expect(buildMs).toBeLessThan(2000);
      expect(worst).toBeLessThan(250);
    }
  });
});
