import { describe, expect, it } from 'vitest';

import { applyPins, applyView, captureView, edgeLabelKey, getEdgeLabel, isActiveViewModified, MAX_EDGE_LABEL_LENGTH, newViewId, normalizeGraphSettings, resolveNodeShape, withEdgeLabel, withGlobalShape, withNoteShape, withFilter, withFocus, withLinkTypeHidden, withPin, withoutPins, withSavedView, type GraphSettings } from './graphSettings';

describe('normalizeGraphSettings', () => {
  it('lecture tolérante', () => {
    expect(normalizeGraphSettings(undefined)).toEqual({});
    expect(normalizeGraphSettings('x')).toEqual({});
    expect(normalizeGraphSettings([])).toEqual({});
    expect(
      normalizeGraphSettings({ shape: 'star', noteShapes: { 'A.md': 'square', 'B.md': 'pentagone', '': 'star', 'C.md': 3 }, autre: 1 }),
    ).toEqual({ shape: 'star', noteShapes: { 'A.md': 'square' } });
  });

  it('forme par défaut (cercle) et tables vides ne sont pas conservées', () => {
    expect(normalizeGraphSettings({ shape: 'circle', noteShapes: {} })).toEqual({});
    expect(normalizeGraphSettings({ noteShapes: { 'A.md': 'zzz' } })).toEqual({});
  });
});

describe('priorité des formes', () => {
  it('note > propriété > groupe > global > cercle', () => {
    expect(resolveNodeShape({ note: 'star', property: 'square', group: 'hexagon', global: 'triangle' })).toBe('star');
    expect(resolveNodeShape({ property: 'square', group: 'hexagon', global: 'triangle' })).toBe('square');
    expect(resolveNodeShape({ group: 'hexagon', global: 'triangle' })).toBe('hexagon');
    expect(resolveNodeShape({ global: 'triangle' })).toBe('triangle');
    expect(resolveNodeShape({})).toBe('circle');
    expect(resolveNodeShape({ note: null, property: null, group: null, global: null })).toBe('circle');
  });
});

describe('modifications', () => {
  it('forme globale : le cercle retire la clé', () => {
    const s = withGlobalShape({}, 'diamond');
    expect(s).toEqual({ shape: 'diamond' });
    expect(withGlobalShape(s, 'circle')).toEqual({});
  });

  it('forme d’une note : ajout, remplacement, retrait, table vide supprimée, entrée non modifiée', () => {
    const base = {};
    const a = withNoteShape(base, 'N.md', 'star');
    expect(a).toEqual({ noteShapes: { 'N.md': 'star' } });
    expect(base).toEqual({});
    const b = withNoteShape(a, 'M.md', 'square');
    expect(Object.keys(b.noteShapes ?? {})).toEqual(['N.md', 'M.md']);
    expect(a.noteShapes).toEqual({ 'N.md': 'star' });
    expect(withNoteShape(withNoteShape(b, 'N.md', null), 'M.md', null)).toEqual({});
  });
});

describe('épingles', () => {
  it('lecture tolérante : nombres finis seulement, bornés, arrondis au dixième', () => {
    const s = normalizeGraphSettings({
      pins: {
        'A.md': { x: 10.123, y: -5.55 },
        'B.md': { x: 'a', y: 1 },
        'C.md': { x: Infinity, y: 1 },
        'D.md': null,
        'E.md': { x: 1e9, y: -1e9 },
        '': { x: 1, y: 1 },
      },
    });
    expect(s.pins).toEqual({ 'A.md': { x: 10.1, y: -5.5 }, 'E.md': { x: 100000, y: -100000 } });
  });

  it('table vide ou absente : pas de clé', () => {
    expect(normalizeGraphSettings({ pins: {} })).toEqual({});
    expect(normalizeGraphSettings({ pins: [] })).toEqual({});
  });

  it('withPin / withoutPins : immuables, table vide retirée', () => {
    const base = { shape: 'star' as const };
    const a = withPin(base, 'N.md', { x: 1, y: 2 });
    expect(a).toEqual({ shape: 'star', pins: { 'N.md': { x: 1, y: 2 } } });
    expect(base).toEqual({ shape: 'star' });
    const b = withPin(a, 'M.md', { x: 3, y: 4 });
    expect(Object.keys(b.pins ?? {})).toEqual(['N.md', 'M.md']);
    expect(withPin(withPin(b, 'N.md', null), 'M.md', null)).toEqual({ shape: 'star' });
    expect(withoutPins(b)).toEqual({ shape: 'star' });
  });

  it('applyPins fixe les nœuds épinglés, libère les autres, ignore les notes absentes', () => {
    const nodes = [
      { id: 'A.md', x: 0, y: 0, vx: 5, vy: 5 },
      { id: 'B.md', x: 9, y: 9, vx: 0, vy: 0, pinned: true },
      { id: 'C.md', x: 1, y: 1, vx: 0, vy: 0 },
    ];
    const n = applyPins(nodes, { 'A.md': { x: 40, y: 50 }, 'Absente.md': { x: 1, y: 1 } });
    expect(n).toBe(1);
    expect(nodes[0]).toMatchObject({ x: 40, y: 50, vx: 0, vy: 0, pinned: true });
    expect(nodes[1].pinned).toBe(false);
    expect(nodes[2].pinned).toBeUndefined();
    expect(nodes[1]).toMatchObject({ x: 9, y: 9 });
    expect(applyPins(nodes, undefined)).toBe(0);
    expect(nodes[0].pinned).toBe(false);
  });
});

describe('filtre', () => {
  it('conservé normalisé, retiré quand vide', () => {
    expect(normalizeGraphSettings({ filter: { tags: ['#A'] } })).toEqual({ filter: { tags: ['a'] } });
    expect(normalizeGraphSettings({ filter: { tags: [] } })).toEqual({});
    const s = withFilter({}, { props: [{ key: 'statut', values: [] }] });
    expect(s).toEqual({ filter: { props: [{ key: 'statut', values: [] }] } });
    expect(withFilter(s, undefined)).toEqual({});
  });
});

describe('tailles statistiques', () => {
  it('valeurs connues conservées, défauts et inconnues retirés', () => {
    expect(normalizeGraphSettings({ nodeSize: 'pagerank', linkSize: 'count' })).toEqual({ nodeSize: 'pagerank', linkSize: 'count' });
    expect(normalizeGraphSettings({ nodeSize: 'degree', linkSize: 'uniform' })).toEqual({});
    expect(normalizeGraphSettings({ nodeSize: 'zzz', linkSize: 3 })).toEqual({});
  });
});

describe('focus', () => {
  it('conservé normalisé, retiré quand vide', () => {
    expect(normalizeGraphSettings({ focus: { ids: ['A.md'], depth: 2 } })).toEqual({ focus: { ids: ['A.md'], depth: 2, mode: 'dim' } });
    expect(withFocus({ focus: { ids: ['A.md'], depth: 1, mode: 'dim' } }, undefined)).toEqual({});
  });
});

describe('images sur les nœuds', () => {
  it('seulement true est conservé', () => {
    expect(normalizeGraphSettings({ images: true })).toEqual({ images: true });
    expect(normalizeGraphSettings({ images: false })).toEqual({});
    expect(normalizeGraphSettings({ images: 'oui' })).toEqual({});
  });
});

describe('types de liens masqués', () => {
  it('ajout, retrait, table vide retirée', () => {
    const a = withLinkTypeHidden({}, 'Ami', true);
    expect(a).toEqual({ hiddenLinkTypes: ['ami'] });
    expect(normalizeGraphSettings(a)).toEqual(a);
    expect(withLinkTypeHidden(a, 'ami', false)).toEqual({});
  });
});

describe('vues nommées', () => {
  const groups = [{ id: 'g1', query: 'tag:#a', color: '#ff0000' }];
  const base: GraphSettings = { shape: 'square', nodeSize: 'pagerank', pins: { 'a.md': { x: 1, y: 2 } }, focus: { ids: ['a.md'], depth: 2, mode: 'hide' } };

  it('enregistre une vue (réglages + groupes) et la rend active', () => {
    const s = withSavedView(base, 'v1', captureView(base, groups, '  Personnages '));
    expect(s.activeView).toBe('v1');
    expect(s.views?.v1.name).toBe('Personnages');
    expect(s.views?.v1.settings.shape).toBe('square');
    expect(s.views?.v1.settings.pins).toEqual({ 'a.md': { x: 1, y: 2 } });
    expect(s.views?.v1.groups).toEqual(groups);
    expect(s.views?.v1.settings.views).toBeUndefined();
    expect(isActiveViewModified(s, groups)).toBe(false);
  });

  it('bascule d\'une vue à l\'autre sans perdre les autres', () => {
    let s = withSavedView(base, 'v1', captureView(base, groups, 'Un'));
    const other: GraphSettings = { ...s, shape: 'star', nodeSize: undefined, pins: undefined };
    s = withSavedView(other, 'v2', captureView(other, [], 'Deux'));
    const back = applyView(s, 'v1');
    expect(back?.shape).toBe('square');
    expect(back?.pins).toEqual({ 'a.md': { x: 1, y: 2 } });
    expect(back?.activeView).toBe('v1');
    expect(Object.keys(back?.views ?? {})).toEqual(['v1', 'v2']);
    const two = applyView(s, 'v2');
    expect(two?.shape).toBe('star');
    expect(two?.pins).toBeUndefined();
    expect(applyView(s, 'nope')).toBeNull();
  });

  it('détecte une modification de la vue active', () => {
    const s = withSavedView(base, 'v1', captureView(base, groups, 'Un'));
    expect(isActiveViewModified({ ...s, shape: 'star' }, groups)).toBe(true);
    expect(isActiveViewModified(s, [])).toBe(true);
  });

  it('supprime une vue et la désactive', () => {
    const s = withSavedView(withSavedView(base, 'v1', captureView(base, groups, 'Un')), 'v1', null);
    expect(s.views).toBeUndefined();
    expect(s.activeView).toBeUndefined();
  });

  it('lecture tolérante et identifiants uniques', () => {
    const s = normalizeGraphSettings({ views: { a: { name: '', settings: {} }, b: { name: 'B', settings: { shape: 'nope', views: { x: {} } }, groups: 'x' } }, activeView: 'a' });
    expect(Object.keys(s.views ?? {})).toEqual(['b']);
    expect(s.views?.b.settings).toEqual({});
    expect(s.views?.b.groups).toEqual([]);
    expect(s.activeView).toBeUndefined();
    expect(newViewId({ views: { [`v${(10).toString(36)}`]: { name: 'x', settings: {}, groups: [] } } }, 10)).toBe('va-2');
  });
});

describe('highlightActive', () => {
  it('n\'est gardé que désactivé', () => {
    expect(normalizeGraphSettings({ highlightActive: false }).highlightActive).toBe(false);
    expect(normalizeGraphSettings({ highlightActive: true }).highlightActive).toBeUndefined();
    expect(normalizeGraphSettings({ highlightActive: 'non' }).highlightActive).toBeUndefined();
  });
});

describe('highlightOpen / searchMode', () => {
  it('lecture tolérante', () => {
    expect(normalizeGraphSettings({ highlightOpen: false, searchMode: 'highlight' })).toEqual({ highlightOpen: false, searchMode: 'highlight' });
    expect(normalizeGraphSettings({ highlightOpen: true, searchMode: 'filter' })).toEqual({});
  });
});


describe('noms des fils de liaison (edgeLabels)', () => {
  it('produit une clé canonique indépendante de l’ordre source/target', () => {
    expect(edgeLabelKey('Persos/A.md', 'Persos/B.md')).toBe(edgeLabelKey('Persos/B.md', 'Persos/A.md'));
  });

  it('ajoute, modifie, normalise et supprime un nom de lien sans laisser d’objet vide', () => {
    let settings: GraphSettings = {};
    settings = withEdgeLabel(settings, 'B.md', 'A.md', '  frère de\n  ');
    expect(getEdgeLabel(settings, 'A.md', 'B.md')).toBe('frère de');
    expect(getEdgeLabel(settings, 'B.md', 'A.md')).toBe('frère de');

    // Édition + tronquage à MAX_EDGE_LABEL_LENGTH
    const longText = 'x'.repeat(MAX_EDGE_LABEL_LENGTH + 25);
    settings = withEdgeLabel(settings, 'A.md', 'B.md', longText);
    expect(getEdgeLabel(settings, 'A.md', 'B.md')?.length).toBe(MAX_EDGE_LABEL_LENGTH);

    // Persistance via normalizeGraphSettings (tolérant aux valeurs invalides)
    const reloaded = normalizeGraphSettings({
      edgeLabels: {
        ...settings.edgeLabels,
        'invalide': '   ',
        'nombre': 42,
      },
    });
    expect(getEdgeLabel(reloaded, 'A.md', 'B.md')?.length).toBe(MAX_EDGE_LABEL_LENGTH);
    expect(Object.keys(reloaded.edgeLabels ?? {})).toHaveLength(1);

    // Suppression nettoie edgeLabels quand vide
    const cleared = withEdgeLabel(reloaded, 'B.md', 'A.md', null);
    expect(cleared.edgeLabels).toBeUndefined();
  });
});
