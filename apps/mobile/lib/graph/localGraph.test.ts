import { describe, expect, it } from 'vitest';

import { normalizeGraphSettings, withLocalGraph, captureView, applyView, withSavedView } from './graphSettings';
import {
  attachmentNodeId,
  computeLocalSubgraph,
  extractAttachmentTargets,
  layoutLocalGraph,
  normalizeLocalGraphSettings,
  patchLocalGraphSettings,
  resolveLocalGraphOptions,
  tagNodeId,
  type LocalGraphData,
  type LocalNoteMeta,
} from './localGraph';
import { buildLinkIndex } from './linkIndex';

// Chaîne A–B–C–D–E (A→B, C→B, C→D, E→D) ; F isolée ; H lié à A ET à E.
function dataOf(
  links: Record<string, string[]>,
  meta: Record<string, Partial<LocalNoteMeta>> = {},
): LocalGraphData {
  const names = Object.keys(links);
  const index = buildLinkIndex(
    names.map((n) => ({ relPath: `${n}.md`, name: n })),
    new Map(names.map((n) => [`${n}.md`, links[n]])),
  );
  const metaMap = new Map<string, LocalNoteMeta>();
  for (const n of names) metaMap.set(`${n}.md`, { tags: [], attachments: [], group: -1, shape: null, ...meta[n] });
  return { index, meta: metaMap, unreadNotes: 0 };
}

const chain = () => dataOf({ A: ['B'], B: [], C: ['B', 'D'], D: [], E: ['D'], F: [], H: ['A', 'E'] });
const ids = (nodes: { id: string }[]) => nodes.map((n) => n.id).sort();
const opts = { depth: 1, tags: false, attachments: false };

describe('computeLocalSubgraph — profondeur', () => {
  it('profondeur 1 : la note, ses liens sortants ET ses rétroliens', () => {
    const sub = computeLocalSubgraph(chain(), 'B.md', opts);
    expect(sub?.centerId).toBe('B.md');
    // A→B et C→B : B n'a aucun lien sortant, mais A et C la citent.
    expect(ids(sub?.nodes ?? [])).toEqual(['A.md', 'B.md', 'C.md']);
    expect(sub?.nodes.find((n) => n.id === 'B.md')?.depth).toBe(0);
    expect(sub?.nodes.find((n) => n.id === 'A.md')?.depth).toBe(1);
  });

  it('profondeur 2 et 3 : une couche de plus à chaque niveau', () => {
    const data = chain();
    expect(ids(computeLocalSubgraph(data, 'B.md', { ...opts, depth: 2 })?.nodes ?? [])).toEqual(['A.md', 'B.md', 'C.md', 'D.md', 'H.md']);
    const d3 = computeLocalSubgraph(data, 'B.md', { ...opts, depth: 3 });
    expect(ids(d3?.nodes ?? [])).toEqual(['A.md', 'B.md', 'C.md', 'D.md', 'E.md', 'H.md']);
    expect(d3?.nodes.find((n) => n.id === 'E.md')?.depth).toBe(3);
  });

  it('une profondeur hors bornes est ramenée à 1–3 ; une note isolée est seule', () => {
    const data = chain();
    expect(computeLocalSubgraph(data, 'B.md', { ...opts, depth: 99 })?.nodes).toHaveLength(6);
    expect(computeLocalSubgraph(data, 'B.md', { ...opts, depth: 0 })?.nodes).toHaveLength(3);
    const alone = computeLocalSubgraph(data, 'F.md', { ...opts, depth: 3 });
    expect(alone?.nodes.map((n) => n.id)).toEqual(['F.md']);
    expect(alone?.edges).toEqual([]);
  });

  it('une note inconnue de l’index donne null', () => {
    expect(computeLocalSubgraph(chain(), 'Z.md', opts)).toBeNull();
  });

  it('une arête par paire, quel que soit le sens, et seulement entre notes affichées', () => {
    const data = dataOf({ A: ['B'], B: ['A', 'C'], C: [] });
    const sub = computeLocalSubgraph(data, 'A.md', opts);
    expect(sub?.edges).toEqual([{ source: 'A.md', target: 'B.md', type: 'link' }]);
    const deeper = computeLocalSubgraph(data, 'A.md', { ...opts, depth: 2 });
    expect(deeper?.edges).toHaveLength(2);
  });

  it('inclut les liens entre deux voisins du même niveau', () => {
    const data = dataOf({ A: ['B', 'C'], B: ['C'], C: [] });
    const sub = computeLocalSubgraph(data, 'A.md', opts);
    expect(sub?.edges).toHaveLength(3);
  });

  it('au-delà du plafond de notes : les plus connectées d’abord, et on le signale', () => {
    // Hub lié à 5 notes ; C1 est elle-même très liée, donc gardée en premier.
    const data = dataOf({ Hub: ['C1', 'C2', 'C3', 'C4', 'C5'], C1: ['C2'], C2: [], C3: [], C4: [], C5: [] });
    const sub = computeLocalSubgraph(data, 'Hub.md', { ...opts, maxNotes: 3 });
    expect(sub?.truncated).toBe(true);
    expect(ids(sub?.nodes ?? [])).toEqual(['C1.md', 'C2.md', 'Hub.md']);
    expect(computeLocalSubgraph(data, 'Hub.md', opts)?.truncated).toBe(false);
  });
});

describe('computeLocalSubgraph — tags et pièces jointes', () => {
  const tagged = () =>
    dataOf(
      { A: ['B'], B: ['C'], C: [], D: [] },
      {
        A: { tags: ['perso', 'idée'] },
        B: { tags: ['perso'] },
        C: { tags: ['loin'], attachments: ['img/plan.png'] },
        D: { tags: ['perso'] },
      },
    );

  it('sans l’option, aucun tag ni pièce jointe', () => {
    const sub = computeLocalSubgraph(tagged(), 'A.md', { ...opts, depth: 2 });
    expect(sub?.nodes.every((n) => n.type === 'note')).toBe(true);
  });

  it('avec les tags : feuilles à la distance de la note + 1, reliées à toutes les notes affichées qui les portent', () => {
    const sub = computeLocalSubgraph(tagged(), 'A.md', { ...opts, depth: 1, tags: true });
    const tags = sub?.nodes.filter((n) => n.type === 'tag') ?? [];
    expect(tags.map((t) => t.id).sort()).toEqual([tagNodeId('idée'), tagNodeId('perso')]);
    expect(tags.find((t) => t.id === tagNodeId('perso'))?.label).toBe('#perso');
    expect(tags.every((t) => t.depth === 1)).toBe(true);
    const perso = sub?.edges.filter((e) => e.target === tagNodeId('perso')).map((e) => e.source).sort();
    // A et B portent #perso ; D (non affichée) n'est pas reliée.
    expect(perso).toEqual(['A.md', 'B.md']);
    expect(sub?.edges.every((e) => e.type === 'link' || e.type === 'tag')).toBe(true);
  });

  it('un tag trop loin pour la profondeur n’apparaît pas ; il apparaît quand elle suffit', () => {
    // C est à la distance 2 de A : #loin serait à 3.
    expect(computeLocalSubgraph(tagged(), 'A.md', { ...opts, depth: 2, tags: true })?.nodes.some((n) => n.id === tagNodeId('loin'))).toBe(false);
    const d3 = computeLocalSubgraph(tagged(), 'A.md', { ...opts, depth: 3, tags: true });
    expect(d3?.nodes.find((n) => n.id === tagNodeId('loin'))?.depth).toBe(3);
  });

  it('un tag ne fait pas atteindre d’autres notes (D reste hors du graphe)', () => {
    const sub = computeLocalSubgraph(tagged(), 'A.md', { ...opts, depth: 3, tags: true });
    expect(sub?.nodes.some((n) => n.id === 'D.md')).toBe(false);
  });

  it('avec les pièces jointes : nœud nommé d’après le fichier, relié à la note qui l’embarque', () => {
    const sub = computeLocalSubgraph(tagged(), 'C.md', { ...opts, attachments: true });
    const att = sub?.nodes.find((n) => n.type === 'attachment');
    expect(att).toMatchObject({ id: attachmentNodeId('img/plan.png'), label: 'plan.png', depth: 1, degree: 1 });
    expect(sub?.edges).toContainEqual({ source: 'C.md', target: att?.id, type: 'attachment' });
  });

  it('une pièce jointe partagée par deux notes affichées est un seul nœud', () => {
    const data = dataOf({ A: ['B'], B: [] }, { A: { attachments: ['x.pdf'] }, B: { attachments: ['X.PDF'] } });
    const sub = computeLocalSubgraph(data, 'A.md', { ...opts, attachments: true });
    const atts = sub?.nodes.filter((n) => n.type === 'attachment') ?? [];
    expect(atts).toHaveLength(1);
    expect(atts[0].degree).toBe(2);
  });

  it('plafond de feuilles : les plus partagées d’abord, et on le signale', () => {
    const data = dataOf({ A: [] }, { A: { tags: ['a', 'b', 'c'] } });
    const sub = computeLocalSubgraph(data, 'A.md', { ...opts, tags: true, maxLeaves: 2 });
    expect(sub?.nodes.filter((n) => n.type === 'tag')).toHaveLength(2);
    expect(sub?.truncated).toBe(true);
  });

  it('reprend le groupe et la forme de la note pour le style', () => {
    const data = dataOf({ A: [] }, { A: { group: 2, shape: 'star' } });
    expect(computeLocalSubgraph(data, 'A.md', opts)?.nodes[0]).toMatchObject({ group: 2, shape: 'star' });
  });
});

describe('extractAttachmentTargets', () => {
  it('embeds Obsidian : alias/taille, ancre, dossier, sans doublon', () => {
    expect(extractAttachmentTargets('![[photo.png]] ![[img/plan.pdf#page=2]] ![[photo.PNG|200]] ![[audio.m4a|alias]]')).toEqual([
      'photo.png',
      'img/plan.pdf',
      'audio.m4a',
    ]);
  });

  it('images Markdown locales (espaces encodés ou entre <>), pas les URL', () => {
    expect(
      extractAttachmentTargets('![a](./dessin%20final.jpg) ![b](<mon image.png> "titre") ![c](https://x.fr/p.png) ![d](data:image/png;base64,AAA)'),
    ).toEqual(['dessin final.jpg', 'mon image.png']);
  });

  it('ignore les liens simples, les embeds de notes et les cibles sans extension', () => {
    expect(extractAttachmentTargets('[[Note]] ![[Autre note]] ![[Page.md]] ![[Toile.canvas]] [lien](fichier.pdf) ![[x.]]')).toEqual([]);
  });
});

describe('layoutLocalGraph', () => {
  it('place la note centrale au centre, déterministe, sans position invalide', () => {
    const sub = computeLocalSubgraph(chain(), 'B.md', { ...opts, depth: 3, tags: true });
    const a = layoutLocalGraph(sub!);
    const b = layoutLocalGraph(sub!);
    expect(a.positions.get('B.md')).toEqual({ x: 0, y: 0 });
    expect([...a.positions]).toEqual([...b.positions]);
    for (const p of a.positions.values()) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    expect(a.bounds.maxX).toBeGreaterThanOrEqual(a.bounds.minX);
  });

  it('une seule note : un seul point', () => {
    const sub = computeLocalSubgraph(chain(), 'F.md', opts);
    expect(layoutLocalGraph(sub!).positions.size).toBe(1);
  });
});

describe('réglages du graphe local', () => {
  it('valeurs par défaut : rien d’enregistré', () => {
    expect(normalizeLocalGraphSettings(undefined)).toBeUndefined();
    expect(normalizeLocalGraphSettings({ open: false, depth: 1, tags: false })).toBeUndefined();
    expect(resolveLocalGraphOptions(undefined)).toEqual({ open: false, depth: 1, tags: false, attachments: false });
  });

  it('lecture tolérante : profondeur 1–3, booléens stricts, objet corrompu ignoré', () => {
    expect(normalizeLocalGraphSettings({ open: true, depth: 9, tags: 'oui', attachments: true })).toEqual({ open: true, depth: 3, attachments: true });
    expect(normalizeLocalGraphSettings({ depth: -4 })).toBeUndefined();
    expect(normalizeLocalGraphSettings('x')).toBeUndefined();
    expect(normalizeLocalGraphSettings([1])).toBeUndefined();
  });

  it('modification partielle : le reste est conservé, le retour aux défauts efface', () => {
    const open = patchLocalGraphSettings(undefined, { open: true });
    const deep = patchLocalGraphSettings(open, { depth: 2, tags: true });
    expect(deep).toEqual({ open: true, depth: 2, tags: true });
    expect(patchLocalGraphSettings(deep, { open: false, depth: 1, tags: false })).toBeUndefined();
  });

  it('s’intègre à graphSettings (normalisation, withLocalGraph) sans toucher aux autres réglages', () => {
    const base = normalizeGraphSettings({ shape: 'square', localGraph: { open: true, depth: 2 } });
    expect(base).toEqual({ shape: 'square', localGraph: { open: true, depth: 2 } });
    expect(withLocalGraph(base, { attachments: true }).localGraph).toEqual({ open: true, depth: 2, attachments: true });
    expect(withLocalGraph(base, { open: false, depth: 1 })).toEqual({ shape: 'square' });
  });

  it('ne fait pas partie d’une vue nommée : ni copié, ni écrasé en choisissant une vue', () => {
    const settings = normalizeGraphSettings({ shape: 'square', localGraph: { open: true, depth: 3 } });
    const view = captureView(settings, [], 'Ma vue');
    expect(view.settings.localGraph).toBeUndefined();
    const saved = withSavedView({ ...settings, shape: 'star' }, 'v1', view);
    const applied = applyView(saved, 'v1');
    expect(applied?.shape).toBe('square');
    expect(applied?.localGraph).toEqual({ open: true, depth: 3 });
  });
});
