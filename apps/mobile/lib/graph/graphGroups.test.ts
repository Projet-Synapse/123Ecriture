import { describe, expect, it } from 'vitest';

import { generateSyntheticVault } from '../search/syntheticVault';

import {
  GRAPH_GROUP_COLORS,
  appendQueryToken,
  classifyGraphEntry,
  compileGroupQuery,
  computeGroupMatches,
  fillGroupMatchCache,
  type GroupMatchCache,
  createGraphDocResolver,
  createGraphGroup,
  moveGraphGroup,
  normalizeGraphGroups,
  propertyQueryToken,
  orderedGroupDisplayEntries,
  resolveGroupColors,
  resolveGroupHierarchy,
  resolveGroupIndex,
  sanitizeGroupParentIds,
  wouldCreateGroupCycle,
  tagQueryToken,
  type GraphGroup,
  type GraphGroupEntry,
} from './graphGroups';

const entry = (relPath: string, kind: GraphGroupEntry['kind'] = 'markdown'): GraphGroupEntry => {
  const fileName = relPath.split('/').pop() ?? relPath;
  return { relPath, name: fileName.replace(/\.[^.]+$/, ''), fileName, kind };
};

const entries = [
  entry("L'ENCHANTERESSE/Personnages/Kyani.md"),
  entry("L'ENCHANTERESSE/Lieux/Luméville.md"),
  entry('Journal/2026-11-28.md'),
  entry('Divers/Idée.md'),
];

const contents: Record<string, string> = {
  "L'ENCHANTERESSE/Personnages/Kyani.md": '---\nstatut: brouillon\n---\nKyani parle aux dragons. #perso',
  "L'ENCHANTERESSE/Lieux/Luméville.md": 'Une ville. #lieu',
  'Journal/2026-11-28.md': 'Journée calme.',
  // Divers/Idée.md absent : au-delà de la limite de lecture du graphe.
};

const g = (id: string, query: string, color: string): GraphGroup => ({ id, query, color });

function matches(queries: string[]) {
  return computeGroupMatches(entries, queries, createGraphDocResolver(contents));
}

describe('computeGroupMatches', () => {
  it('path: et file: se résolvent sans lire le contenu', () => {
    let reads = 0;
    const m = computeGroupMatches(entries, ["path:L'ENCHANTERESSE", 'file:Idée'], () => {
      reads += 1;
      throw new Error('contenu lu');
    });
    expect(reads).toBe(0);
    expect([...(m[0] ?? [])].sort()).toEqual([
      "L'ENCHANTERESSE/Lieux/Luméville.md",
      "L'ENCHANTERESSE/Personnages/Kyani.md",
    ]);
    expect([...(m[1] ?? [])]).toEqual(['Divers/Idée.md']);
  });

  it('tag: et [propriété] lisent le contenu', () => {
    const m = matches(['tag:#perso', '[statut]', '[statut:brouillon]', '[statut:fini]']);
    expect([...(m[0] ?? [])]).toEqual(["L'ENCHANTERESSE/Personnages/Kyani.md"]);
    expect([...(m[1] ?? [])]).toEqual(["L'ENCHANTERESSE/Personnages/Kyani.md"]);
    expect([...(m[2] ?? [])]).toEqual(["L'ENCHANTERESSE/Personnages/Kyani.md"]);
    expect(m[3]?.size).toBe(0);
  });

  it('ET, OR, exclusion et accents ignorés', () => {
    const m = matches(['path:Journal OR tag:#lieu', 'path:enchanteresse -tag:#lieu', 'luméville', 'lumeville']);
    expect([...(m[0] ?? [])].sort()).toEqual(['Journal/2026-11-28.md', "L'ENCHANTERESSE/Lieux/Luméville.md"]);
    expect([...(m[1] ?? [])]).toEqual(["L'ENCHANTERESSE/Personnages/Kyani.md"]);
    expect(m[2]?.size).toBe(1);
    expect(m[3]?.size).toBe(1);
  });

  it('une note non lue ne correspond jamais à un critère de contenu', () => {
    const m = matches(['tag:#perso OR [statut]', 'dragons']);
    expect(m[0]?.has('Divers/Idée.md')).toBe(false);
    expect(m[1]?.has('Divers/Idée.md')).toBe(false);
  });

  it('requête vide ou incomplète : aucun nœud, aucune exception', () => {
    const queries = ['', '   ', 'path:', 'tag:', '[', '"ouvert', '(', ')', 'OR', '-', 'line:(', 'section:"'];
    const m = matches(queries);
    expect(m).toHaveLength(queries.length);
    expect(m[0]).toBeNull();
    expect(m[1]).toBeNull();
    for (const set of m) expect(set === null || set instanceof Set).toBe(true);
  });
});

describe('compileGroupQuery', () => {
  it('signale les requêtes qui ont besoin du contenu', () => {
    expect(compileGroupQuery('path:Journal')?.needsContent).toBe(false);
    expect(compileGroupQuery('file:Idée')?.needsContent).toBe(false);
    expect(compileGroupQuery('tag:#a')?.needsContent).toBe(true);
    expect(compileGroupQuery('[statut]')?.needsContent).toBe(true);
    expect(compileGroupQuery('')).toBeNull();
  });
});

describe('priorité : le premier groupe qui correspond gagne', () => {
  const groups = [g('1', 'tag:#perso', '#ff0000'), g('2', "path:L'ENCHANTERESSE", '#00ff00'), g('3', 'path:Journal', '#0000ff')];

  it('résout le rang et la couleur', () => {
    const m = matches(groups.map((x) => x.query));
    expect(resolveGroupIndex("L'ENCHANTERESSE/Personnages/Kyani.md", m)).toBe(0);
    expect(resolveGroupIndex("L'ENCHANTERESSE/Lieux/Luméville.md", m)).toBe(1);
    expect(resolveGroupIndex('Journal/2026-11-28.md', m)).toBe(2);
    expect(resolveGroupIndex('Divers/Idée.md', m)).toBe(-1);
    const { colorByPath, counts } = resolveGroupColors(
      entries.map((e) => e.relPath),
      groups,
      m,
    );
    expect(colorByPath.get("L'ENCHANTERESSE/Personnages/Kyani.md")).toBe('#ff0000');
    expect(colorByPath.get("L'ENCHANTERESSE/Lieux/Luméville.md")).toBe('#00ff00');
    expect(colorByPath.get('Journal/2026-11-28.md')).toBe('#0000ff');
    expect(colorByPath.has('Divers/Idée.md')).toBe(false);
    expect(counts).toEqual([1, 1, 1]);
  });

  it('réordonner change le gagnant à profondeur égale, mais un sous-groupe plus profond garde la couleur du nœud', () => {
    const m = matches(groups.map((x) => x.query));
    // tag:#perso ({Kyani}) ⊂ path:L'ENCHANTERESSE ({Kyani, Luméville}) : même si le parent est en premier,
    // le sous-groupe plus spécifique conserve la couleur de Kyani.
    const reordered = moveGraphGroup(groups, 1, -1);
    const mm = reordered.map((r) => m[groups.findIndex((x) => x.id === r.id)]);
    const nested = resolveGroupColors(
      entries.map((e) => e.relPath),
      reordered,
      mm,
    );
    expect(nested.colorByPath.get("L'ENCHANTERESSE/Personnages/Kyani.md")).toBe('#ff0000');
    expect(nested.counts).toEqual([1, 1, 1]);
    expect(nested.memberCounts).toEqual([2, 1, 1]);
    expect(nested.groupIndicesByPath.get("L'ENCHANTERESSE/Personnages/Kyani.md")).toEqual([0, 1]);

    // À profondeur égale (chevauchement sans inclusion), réordonner change bien le gagnant.
    const peerA: GraphGroup = { id: 'pA', query: 'a', color: '#111111' };
    const peerB: GraphGroup = { id: 'pB', query: 'b', color: '#222222' };
    const peerMatches = [new Set(['N1', 'N2']), new Set(['N2', 'N3'])];
    expect(resolveGroupColors(['N1', 'N2', 'N3'], [peerA, peerB], peerMatches).colorByPath.get('N2')).toBe('#111111');
    expect(resolveGroupColors(['N1', 'N2', 'N3'], [peerB, peerA], [peerMatches[1], peerMatches[0]]).colorByPath.get('N2')).toBe('#222222');
  });

  it('une requête vide ne masque pas les suivantes', () => {
    const m = matches(['', 'path:Journal']);
    expect(resolveGroupIndex('Journal/2026-11-28.md', m)).toBe(1);
  });
});

describe('moveGraphGroup / createGraphGroup / normalizeGraphGroups', () => {
  const list = [g('a', 'x', '#111111'), g('b', 'y', '#222222'), g('c', 'z', '#333333')];

  it('déplace dans les bornes, sinon renvoie une copie inchangée', () => {
    expect(moveGraphGroup(list, 2, -1).map((x) => x.id)).toEqual(['a', 'c', 'b']);
    expect(moveGraphGroup(list, 0, 1).map((x) => x.id)).toEqual(['b', 'a', 'c']);
    expect(moveGraphGroup(list, 0, -1).map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(moveGraphGroup(list, 2, 1).map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(moveGraphGroup(list, 5, -1)).toEqual(list);
  });

  it('un nouveau groupe est vide, a un id unique et la couleur suivante du cycle', () => {
    const created = createGraphGroup(list);
    expect(created.query).toBe('');
    expect(list.some((x) => x.id === created.id)).toBe(false);
    expect(created.color).toBe(GRAPH_GROUP_COLORS[3]);
  });

  it('normalise les préférences tolérantes', () => {
    expect(normalizeGraphGroups(undefined)).toEqual([]);
    expect(normalizeGraphGroups('x')).toEqual([]);
    const out = normalizeGraphGroups([
      { id: 'a', query: 'path:A', color: '#abc' },
      { id: 'a', query: 'path:B', color: 'rouge' },
      null,
      42,
      { query: 7, color: '#00ff00' },
    ]);
    expect(out).toHaveLength(3);
    expect(new Set(out.map((x) => x.id)).size).toBe(3);
    expect(out[0]).toEqual({ id: 'a', query: 'path:A', color: '#abc' });
    expect(out[1].color).toBe(GRAPH_GROUP_COLORS[1]);
    expect(out[2].query).toBe('');
    expect(normalizeGraphGroups(Array.from({ length: 80 }, () => ({ query: 'a', color: '#fff' })))).toHaveLength(30);
  });

  it('conserve hidden: true et omet hidden quand false ou absent (rétrocompatibilité)', () => {
    const out = normalizeGraphGroups([
      { id: 'a', query: 'path:A', color: '#abc', hidden: true },
      { id: 'b', query: 'path:B', color: '#def', hidden: false },
      { id: 'c', query: 'path:C', color: '#123', hidden: 'yes' },
    ]);
    expect(out[0]).toEqual({ id: 'a', query: 'path:A', color: '#abc', hidden: true });
    expect(out[1]).toEqual({ id: 'b', query: 'path:B', color: '#def' });
    expect('hidden' in out[1]).toBe(false);
    expect(out[2]).toEqual({ id: 'c', query: 'path:C', color: '#123' });
  });
});

describe('createGraphDocResolver', () => {
  it('analyse le frontmatter une seule fois par note', () => {
    const resolve = createGraphDocResolver(contents);
    const e = entries[0];
    const first = resolve(e);
    expect(first.properties).toEqual({ statut: 'brouillon' });
    expect(first.body).toContain('Kyani parle');
    expect(resolve(e)).toBe(first);
    expect(resolve(entries[3]).body).toBeUndefined();
  });
});

describe('classifyGraphEntry (une note à la fois)', () => {
  const queries = ['path:Persos', 'tag:#magie', '', 'dragon'];
  const compiled = queries.map((q) => compileGroupQuery(q));

  it('donne le même rang que computeGroupMatches / resolveGroupIndex', () => {
    const texts: Record<string, string> = {
      'Persos/Aelis.md': 'Aelis',
      'Lieux/Tour.md': 'Une tour #magie',
      'Lieux/Grotte.md': 'Le dragon dort',
      'Idées/Vrac.md': 'rien',
    };
    const all = Object.keys(texts).map((p) => entry(p));
    const expected = computeGroupMatches(all, queries, createGraphDocResolver(texts));
    for (const e of all) {
      expect(classifyGraphEntry(e, texts[e.relPath], compiled)).toBe(resolveGroupIndex(e.relPath, expected));
    }
    expect(classifyGraphEntry(entry('Lieux/Tour.md'), texts['Lieux/Tour.md'], compiled)).toBe(1);
  });

  it('contenu illisible : un critère de contenu ne reconnaît pas la note', () => {
    expect(classifyGraphEntry(entry('Lieux/Grotte.md'), undefined, compiled)).toBe(-1);
    expect(classifyGraphEntry(entry('Persos/X.md'), undefined, compiled)).toBe(0);
  });
});

//////// Gel à la frappe du nom d'un groupe (reproduction) ///////////////////

// Coffre réaliste : 500 notes accentuées, avec emoji, ~30 Ko chacune
// (romancière : notes longues). Avant le correctif, CHAQUE pause de frappe
// évaluait toutes les requêtes sur le fil de l'interface, en listant toutes
// les occurrences de chaque terme : de 0,4 s (une lettre) à plus de 1,7 s
// (plusieurs mots) d'interface figée, à chaque pause.
function bigVault(count = 500) {
  const notes = generateSyntheticVault(count, 7);
  const text: Record<string, string> = {};
  for (const n of notes) text[n.relPath] = `${n.content}\n`.repeat(10);
  const all = notes.map((n) => entry(n.relPath));
  return { text, all };
}

// La séquence de frappe d'un nom de groupe (requêtes partielles comprises).
const TYPING = ['e', 'er', 'ert', 'tag:', 'tag:#', 'tag:#mag', 'path:', 'path:Pers', '[', '[statut', '[statut:', '"dra', '(', '(dragon', 'line:(', 'e e e e e e'];

describe('frappe du nom d’un groupe sur un grand coffre', () => {
  it('ne fige jamais : une pause de frappe rend la main à la boucle d’évènements', async () => {
    const { text, all } = bigVault();
    const cache: GroupMatchCache = new Map();
    let done = false;
    const run = fillGroupMatchCache(all, ['dragon élève cœur'], createGraphDocResolver(text), cache).then(() => {
      done = true;
    });
    // Un traitement synchrone aurait déjà tout terminé ici : on laisse passer
    // une macro-tâche (évènement clavier / rendu) AVANT la fin du calcul.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(done).toBe(false);
    await run;
    expect(cache.get('dragon élève cœur')).toBeInstanceOf(Set);
  }, 30_000);

  it('toutes les requêtes partielles de la frappe se terminent sans exception', async () => {
    const { text, all } = bigVault(120);
    const docOf = createGraphDocResolver(text);
    for (const q of TYPING) {
      const cache: GroupMatchCache = new Map();
      await fillGroupMatchCache(all, [q], docOf, cache);
      const set = cache.get(q);
      expect(set === null || set instanceof Set, q).toBe(true);
    }
  }, 60_000);

  it('même résultat que l’évaluation synchrone', async () => {
    const { text, all } = bigVault(80);
    const docOf = createGraphDocResolver(text);
    const queries = ['dragon', 'tag:#magie', 'path:Monde', '[statut:fini]', 'dragon -elfe', 'line:(roi couronne)', ''];
    const cache: GroupMatchCache = new Map();
    await fillGroupMatchCache(all, queries, docOf, cache);
    const sync = computeGroupMatches(all, queries, createGraphDocResolver(text));
    queries.forEach((q, i) => {
      expect(cache.get(q) ? [...(cache.get(q) as Set<string>)].sort() : cache.get(q)).toEqual(sync[i] ? [...sync[i]!].sort() : sync[i]);
    });
  }, 60_000);

  it('n’évalue que la requête modifiée : les autres groupes gardent leur résultat', async () => {
    const { text, all } = bigVault(60);
    let reads = 0;
    const base = createGraphDocResolver(text);
    const docOf = (e: GraphGroupEntry) => {
      reads += 1;
      return base(e);
    };
    const cache: GroupMatchCache = new Map();
    await fillGroupMatchCache(all, ['dragon', 'tag:#magie'], docOf, cache);
    expect(reads).toBe(120);
    const firstSet = cache.get('dragon');
    reads = 0;
    await fillGroupMatchCache(all, ['dragon', 'tag:#magie', 'tag:#lieu'], docOf, cache);
    expect(reads).toBe(60);
    expect(cache.get('dragon')).toBe(firstSet);
    // Un groupe supprimé est purgé du cache (mémoire bornée).
    await fillGroupMatchCache(all, ['dragon'], docOf, cache);
    expect([...cache.keys()]).toEqual(['dragon']);
  });

  it('un calcul périmé (la frappe continue) est abandonné et ne laisse pas de résultat partiel', async () => {
    const { text, all } = bigVault(200);
    const cache: GroupMatchCache = new Map();
    const control = new AbortController();
    const run = fillGroupMatchCache(all, ['dragon élève cœur'], createGraphDocResolver(text), cache, { signal: control.signal });
    await new Promise((resolve) => setTimeout(resolve, 0));
    control.abort();
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
    expect(cache.has('dragon élève cœur')).toBe(false);
  }, 30_000);
});

describe("forme d'un groupe", () => {
  it('conservée à la normalisation, ignorée si inconnue', () => {
    const out = normalizeGraphGroups([
      { id: 'a', query: 'x', color: '#e5484d', shape: 'star' },
      { id: 'b', query: 'y', color: '#e5484d', shape: 'pentagone' },
      { id: 'c', query: 'z', color: '#e5484d' },
    ]);
    expect(out.map((grp) => grp.shape)).toEqual(['star', undefined, undefined]);
    expect('shape' in out[1]).toBe(false);
  });

  it('la forme vient du même groupe que la couleur (le premier gagnant)', () => {
    const groups = [
      { id: 'a', query: 'a', color: '#111111', shape: 'square' as const },
      { id: 'b', query: 'b', color: '#222222', shape: 'star' as const },
      { id: 'c', query: 'c', color: '#333333' },
    ];
    const sets = [new Set(['N1']), new Set(['N1', 'N2']), new Set(['N3'])];
    const { colorByPath, shapeByPath } = resolveGroupColors(['N1', 'N2', 'N3', 'N4'], groups, sets);
    expect(colorByPath.get('N1')).toBe('#111111');
    expect(shapeByPath.get('N1')).toBe('square');
    expect(shapeByPath.get('N2')).toBe('star');
    expect(colorByPath.get('N3')).toBe('#333333');
    expect(shapeByPath.has('N3')).toBe(false); // groupe sans forme : forme globale
    expect(shapeByPath.has('N4')).toBe(false);
  });
});

//////// Évaluateur complet (syntaxe d'Obsidian) ///////////////////////////////

describe('évaluateur de groupes — tags et propriétés du frontmatter', () => {
  const vault: Record<string, string> = {
    'Personnages/Kyani.md': '---\ntags: [perso, Héros]\nstatut: Brouillon\nrôle: ["mage", "guide"]\n---\n# Kyani\nElle parle aux dragons.',
    'Personnages/Prénom.md': '---\nprénom: Léa\ntags: personnage\n---\nTexte #perso/secondaire en bas.',
    'Lieux/Luméville.md': '---\ntag: "#lieu, ville"\nécrit: 2026-12-10\nstatut: fini\n---\nLa ville du cœur.\n## Marché\nLe marché ouvre à l’aube.',
    'Journal/Jour 1.md': 'Pas de frontmatter. #journal\n\n# Bilan\nrien à dire',
    'Divers/Idée.md': '---\ntags:\n  - idée\n---\n',
  };
  const list = Object.keys(vault).map((p) => entry(p));
  const run = (query: string, source: Record<string, string> = vault) =>
    [...(computeGroupMatches(list, [query], createGraphDocResolver(source))[0] ?? [])].sort();

  it('tag: lit les tags du frontmatter (liste, texte, avec # ou non, clé tag)', () => {
    expect(run('tag:perso')).toEqual(['Personnages/Kyani.md', 'Personnages/Prénom.md']);
    expect(run('tag:#perso')).toEqual(['Personnages/Kyani.md', 'Personnages/Prénom.md']);
    expect(run('#lieu')).toEqual(['Lieux/Luméville.md']);
    expect(run('tag:ville')).toEqual(['Lieux/Luméville.md']);
    expect(run('tag:idée')).toEqual(['Divers/Idée.md']);
  });

  it('tag: est exact (casse et accents ignorés) et reconnaît les sous-tags', () => {
    expect(run('tag:héros')).toEqual(['Personnages/Kyani.md']);
    expect(run('tag:HEROS')).toEqual(['Personnages/Kyani.md']);
    // « perso » ne reconnaît pas « personnage » (frontmatter de Prénom.md)…
    expect(run('tag:perso -path:Kyani')).toEqual(['Personnages/Prénom.md']); // …mais #perso/secondaire (texte)
    expect(run('tag:personnage')).toEqual(['Personnages/Prénom.md']);
    expect(run('tag:perso/secondaire')).toEqual(['Personnages/Prénom.md']);
    expect(run('tag:perso/sec')).toEqual([]);
    expect(run('tag:per')).toEqual([]);
  });

  it('[propriété] : clé exacte, [propriété:valeur] insensible à la casse/accents, listes, dates', () => {
    expect(run('[statut]')).toEqual(['Lieux/Luméville.md', 'Personnages/Kyani.md']);
    expect(run('[statut:brouillon]')).toEqual(['Personnages/Kyani.md']);
    expect(run('[STATUT:FINI]')).toEqual(['Lieux/Luméville.md']);
    expect(run('[nom]')).toEqual([]); // « prénom » n'est pas « nom »
    expect(run('[prenom:lea]')).toEqual(['Personnages/Prénom.md']);
    expect(run('[rôle:guide]')).toEqual(['Personnages/Kyani.md']);
    expect(run('[role]')).toEqual(['Personnages/Kyani.md']);
    expect(run('[écrit:2026-12-10]')).toEqual(['Lieux/Luméville.md']);
    expect(run('[tags:heros]')).toEqual(['Personnages/Kyani.md']);
    expect(run('[statut:ouillon]')).toEqual(['Personnages/Kyani.md']); // la valeur est cherchée partiellement
  });

  it('combinaisons : ET implicite, OR, négation, parenthèses', () => {
    expect(run('tag:perso [statut:brouillon]')).toEqual(['Personnages/Kyani.md']);
    expect(run('tag:perso [statut:fini]')).toEqual([]);
    expect(run('tag:lieu OR tag:journal')).toEqual(['Journal/Jour 1.md', 'Lieux/Luméville.md']);
    expect(run('path:Personnages -[statut]')).toEqual(['Personnages/Prénom.md']);
    expect(run('(tag:lieu OR tag:perso) -path:Personnages')).toEqual(['Lieux/Luméville.md']);
    expect(run('-path:Personnages -path:Lieux -path:Divers')).toEqual(['Journal/Jour 1.md']);
  });

  it('path:, file:, texte libre, guillemets, casse, accents, apostrophes', () => {
    const apo = [entry("L'ENCHANTERESSE DES TÉNÈBRES/Chapitre 1.md"), entry('Autre/Note.md')];
    const run2 = (q: string) => [...(computeGroupMatches(apo, [q], createGraphDocResolver({}))[0] ?? [])];
    expect(run2("path:L'ENCHANTERESSE")).toHaveLength(1);
    expect(run2('path:l’enchanteresse')).toHaveLength(1); // apostrophe typographique, casse
    expect(run2('path:"l\'enchanteresse des tenebres"')).toHaveLength(1); // guillemets, accents
    expect(run2("path:L'ENCHANTERESSE DES TÉNÈBRES")).toHaveLength(1); // espaces sans guillemets
    expect(run2('file:"chapitre 1"')).toHaveLength(1);
    expect(run2('file:chapitre1')).toHaveLength(0);
    expect(run2('chapitre')).toHaveLength(1);
    expect(run2('path:autre OR path:enchanteresse')).toHaveLength(2);
  });

  it('line: et section: lisent le texte', () => {
    expect(run('line:(ville cœur)')).toEqual(['Lieux/Luméville.md']);
    expect(run('line:(ville marché)')).toEqual([]);
    expect(run('section:(marché aube)')).toEqual(['Lieux/Luméville.md']);
    expect(run('section:(bilan dire)')).toEqual(['Journal/Jour 1.md']);
    expect(run('"parle aux dragons"')).toEqual(['Personnages/Kyani.md']);
  });

  it('note sans contenu chargé : path:/file: oui, tag:/propriétés non, sans exception', () => {
    expect(run('path:Lieux', {})).toEqual(['Lieux/Luméville.md']);
    expect(run('file:kyani', {})).toEqual(['Personnages/Kyani.md']);
    expect(run('tag:perso', {})).toEqual([]);
    expect(run('[statut]', {})).toEqual([]);
    // Frontmatter illisible : le texte compte comme corps, pas d'exception.
    expect(run('tag:journal', { 'Journal/Jour 1.md': '---\n: [oups\n---\n#journal' })).toEqual(['Journal/Jour 1.md']);
  });

  it('classifyGraphEntry donne le même verdict que computeGroupMatches', () => {
    const queries = ['tag:perso', '[statut:fini]', 'path:Journal', 'section:(marché aube)', '-path:Personnages'];
    const compiled = queries.map(compileGroupQuery);
    const sets = computeGroupMatches(list, queries, createGraphDocResolver(vault));
    for (const e of list) {
      expect(classifyGraphEntry(e, vault[e.relPath], compiled), e.relPath).toBe(resolveGroupIndex(e.relPath, sets));
    }
  });

  it('le premier groupe qui correspond gagne, avec les tags du frontmatter', () => {
    const groups = [g('a', 'tag:perso', '#111111'), g('b', 'path:Personnages', '#222222'), g('c', '[statut]', '#333333')];
    const sets = computeGroupMatches(list, groups.map((x) => x.query), createGraphDocResolver(vault));
    const { colorByPath } = resolveGroupColors(Object.keys(vault), groups, sets);
    expect(colorByPath.get('Personnages/Kyani.md')).toBe('#111111');
    expect(colorByPath.get('Personnages/Prénom.md')).toBe('#111111');
    expect(colorByPath.get('Lieux/Luméville.md')).toBe('#333333');
    expect(colorByPath.has('Journal/Jour 1.md')).toBe(false);
  });
});

describe('morceaux de requête proposés par l’éditeur', () => {
  it('tagQueryToken et propertyQueryToken', () => {
    expect(tagQueryToken('perso')).toBe('tag:perso');
    expect(tagQueryToken('#perso')).toBe('tag:perso');
    expect(tagQueryToken('mon tag')).toBe('tag:"mon tag"');
    expect(propertyQueryToken('statut')).toBe('[statut]');
    expect(propertyQueryToken('mon champ', 'à faire')).toBe('[mon champ:à faire]');
  });

  it('les jetons produits se relisent comme prévu par le parseur', () => {
    expect(compileGroupQuery(tagQueryToken('mon tag'))?.ast).toEqual({ type: 'term', value: 'mon tag', phrase: true, field: 'tag' });
    expect(compileGroupQuery(propertyQueryToken('statut', 'fini'))?.ast).toEqual({ type: 'property', name: 'statut', value: 'fini' });
  });

  it('appendQueryToken ajoute en ET et remplace un opérateur resté vide', () => {
    expect(appendQueryToken('', 'tag:a')).toBe('tag:a');
    expect(appendQueryToken('path:Lieux', 'tag:a')).toBe('path:Lieux tag:a');
    expect(appendQueryToken('path:Lieux ', '[statut]')).toBe('path:Lieux [statut]');
    expect(appendQueryToken('path:Lieux tag:', 'tag:a')).toBe('path:Lieux tag:a');
    expect(appendQueryToken('[', '[statut]')).toBe('[statut]');
    expect(appendQueryToken('[sta', '[statut]')).toBe('[statut]');
    expect(appendQueryToken('tag:', 'tag:a')).toBe('tag:a');
  });
});


describe('hiérarchie d’imbrication, parentId et anti-cycle', () => {
  it('assainit parentId (référence absente, auto-référence, cycles 2 et 3)', () => {
    const raw = [
      { id: 'a', query: 'tag:a', color: '#e5484d', parentId: 'b' },
      { id: 'b', query: 'tag:b', color: '#f5a524', parentId: 'a' },
      { id: 'c', query: 'tag:c', color: '#30a46c', parentId: 'c' },
      { id: 'd', query: 'tag:d', color: '#3e8fd6', parentId: 'inexistant' },
    ];
    const clean = normalizeGraphGroups(raw);
    expect(clean.find((item) => item.id === 'c')?.parentId).toBeUndefined();
    expect(clean.find((item) => item.id === 'd')?.parentId).toBeUndefined();
    // Le cycle a <-> b est brisé
    const aP = clean.find((item) => item.id === 'a')?.parentId;
    const bP = clean.find((item) => item.id === 'b')?.parentId;
    expect(Boolean(aP && bP)).toBe(false);

    const tri: GraphGroup[] = [
      { id: 'x', query: 'tag:x', color: '#e5484d', parentId: 'y' },
      { id: 'y', query: 'tag:y', color: '#f5a524', parentId: 'z' },
      { id: 'z', query: 'tag:z', color: '#30a46c', parentId: 'x' },
    ];
    const triClean = sanitizeGroupParentIds(tri);
    expect(triClean.filter((item) => item.parentId).length).toBeLessThan(3);
  });

  it('wouldCreateGroupCycle détecte auto-référence et ancêtres indirects', () => {
    const list: GraphGroup[] = [
      { id: 'gp', query: 'tag:gp', color: '#e5484d' },
      { id: 'p', query: 'tag:p', color: '#f5a524', parentId: 'gp' },
      { id: 'c', query: 'tag:c', color: '#30a46c', parentId: 'p' },
    ];
    expect(wouldCreateGroupCycle(list, 'gp', 'gp')).toBe(true);
    expect(wouldCreateGroupCycle(list, 'gp', 'p')).toBe(true);
    expect(wouldCreateGroupCycle(list, 'gp', 'c')).toBe(true);
    expect(wouldCreateGroupCycle(list, 'c', 'gp')).toBe(false);
    expect(orderedGroupDisplayEntries(list)).toEqual([
      { index: 0, depth: 0 },
      { index: 1, depth: 1 },
      { index: 2, depth: 2 },
    ]);
  });

  it('détecte automatiquement l’imbrication multi-niveaux tous filtres confondus (tag:, [prop], file:)', () => {
    const groups: GraphGroup[] = [
      { id: 'all', query: 'tag:monde', color: '#e5484d' },
      { id: 'mid', query: '[faction:nord]', color: '#f5a524' },
      { id: 'leaf', query: 'file:Kyani', color: '#30a46c' },
    ];
    const sets = [
      new Set(['A.md', 'B.md', 'C.md', 'Kyani.md']),
      new Set(['A.md', 'Kyani.md']),
      new Set(['Kyani.md']),
    ];
    const h = resolveGroupHierarchy(groups, sets);
    expect(h.parentByGroup).toEqual([null, 0, 1]);
    expect(h.depthByGroup).toEqual([0, 1, 2]);
    const resolved = resolveGroupColors(['A.md', 'B.md', 'C.md', 'Kyani.md'], groups, sets);
    expect(resolved.groupIndicesByPath.get('Kyani.md')).toEqual([0, 1, 2]);
    expect(resolved.colorByPath.get('Kyani.md')).toBe('#30a46c');
    expect(resolved.colorByPath.get('A.md')).toBe('#f5a524');
    expect(resolved.colorByPath.get('B.md')).toBe('#e5484d');
  });

  it('masquer un groupe parent masque de façon cohérente ses enfants explicites', () => {
    const groups: GraphGroup[] = [
      { id: 'p', query: 'tag:p', color: '#e5484d', hidden: true },
      { id: 'c', query: 'tag:c', color: '#30a46c', parentId: 'p' },
      { id: 'other', query: 'tag:o', color: '#3e8fd6' },
    ];
    const sets = [new Set(['A.md']), new Set(['B.md']), new Set(['C.md'])];
    const resolved = resolveGroupColors(['A.md', 'B.md', 'C.md'], groups, sets);
    expect(resolved.hierarchy.effectivelyHidden).toEqual([true, true, false]);
    expect(resolved.hiddenPaths.has('A.md')).toBe(true);
    expect(resolved.hiddenPaths.has('B.md')).toBe(true);
    expect(resolved.hiddenPaths.has('C.md')).toBe(false);
  });
});
