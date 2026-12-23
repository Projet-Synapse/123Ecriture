// ✒️ 123ECRITURE — lib/graph/groupBubbles.test.ts — bulles d'hémisphères, attraction O(N) et groupes masqués
//////////////////////////////////////////////////////////////////////////////

import { describe, expect, it } from 'vitest';

import {
  applyGroupAttraction,
  bubbleInRect,
  buildGroupForceConfig,
  computeGroupAnchors,
  computeGroupBubbles,
  drawGroupBubbles,
  groupAssignmentSignature,
  projectGroupBubbles,
  type BubbleCanvasContext,
} from './groupBubbles';
import { buildGraphSvg } from './graphExport';
import { resolveGroupColors, type GraphGroup } from './graphGroups';
import { createForceSimulation, DEFAULT_FORCES, runForceLayout, type GraphEdge, type GraphNode } from './graphModel';
import { screenRect } from './graphRender';

const grp = (id: string, query: string, color: string, hidden?: boolean): GraphGroup =>
  hidden ? { id, query, color, hidden: true } : { id, query, color };

const makeNode = (id: string, x: number, y: number, links = 0): GraphNode => ({
  id,
  name: id.replace(/\.md$/, ''),
  folder: id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : '',
  kind: 'markdown' as VaultEntryKind,
  links,
  x,
  y,
  vx: 0,
  vy: 0,
});

describe('computeGroupAnchors', () => {
  it('renvoie vide sans groupe actif ou quand tous les groupes sont vides/masqués', () => {
    expect(computeGroupAnchors([], [])).toEqual([]);
    expect(computeGroupAnchors([grp('g1', 'path:A', '#e5484d')], [0])).toEqual([]);
    expect(computeGroupAnchors([grp('g1', '   ', '#e5484d')], [5])).toEqual([]);
    expect(computeGroupAnchors([grp('g1', 'path:A', '#e5484d', true)], [5])).toEqual([]);
  });

  it('place 1 groupe au centre et 2 groupes symétriquement gauche/droite (hémisphères)', () => {
    const one = computeGroupAnchors([grp('g1', 'path:A', '#e5484d')], [10]);
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ groupIndex: 0, x: 0, y: 0, count: 10 });

    const two = computeGroupAnchors([grp('g1', 'path:A', '#e5484d'), grp('g2', 'path:B', '#3e8fd6')], [8, 12]);
    expect(two).toHaveLength(2);
    expect(two[0].y).toBe(0);
    expect(two[1].y).toBe(0);
    expect(two[0].x).toBeCloseTo(-two[1].x, 5);
    expect(two[1].x - two[0].x).toBeGreaterThanOrEqual(two[0].radius + two[1].radius);
  });

  it('garantit un espacement sans chevauchement pour 3, 5 et 8 groupes de tailles variées', () => {
    for (const countList of [
      [3, 15, 6],
      [1, 25, 4, 40, 10],
      [2, 5, 8, 12, 20, 3, 18, 7],
    ]) {
      const groups = countList.map((_, i) => grp(`g${i}`, `path:G${i}`, '#3e8fd6'));
      const anchors = computeGroupAnchors(groups, countList);
      expect(anchors).toHaveLength(countList.length);
      for (let i = 0; i < anchors.length; i++) {
        for (let j = i + 1; j < anchors.length; j++) {
          const d = Math.hypot(anchors[i].x - anchors[j].x, anchors[i].y - anchors[j].y);
          expect(d).toBeGreaterThanOrEqual(anchors[i].radius + anchors[j].radius + 89);
        }
      }
    }
  });

  it('exclut les groupes masqués du placement des ancres', () => {
    const groups = [
      grp('g0', 'path:A', '#e5484d'),
      grp('g1', 'path:B', '#f5a524', true),
      grp('g2', 'path:C', '#30a46c'),
    ];
    const anchors = computeGroupAnchors(groups, [5, 20, 7]);
    expect(anchors.map((a) => a.groupId)).toEqual(['g0', 'g2']);
    expect(anchors[0].y).toBe(0);
    expect(anchors[1].y).toBe(0);
  });
});

describe('computeGroupBubbles', () => {
  const groups = [grp('g0', 'path:Persos', '#e5484d'), grp('g1', 'path:Lieux', '#3e8fd6')];

  it('gère 0 nœud, 1 nœud et N nœuds en englobant chaque membre avec marge', () => {
    expect(computeGroupBubbles([], groups, new Map())).toEqual([]);

    const single = [makeNode('Persos/A.md', 42, -18)];
    const singleMap = new Map([['Persos/A.md', 0]]);
    const b1 = computeGroupBubbles(single, groups, singleMap);
    expect(b1).toHaveLength(1);
    expect(b1[0]).toMatchObject({ groupId: 'g0', x: 42, y: -18, count: 1, label: 'path:Persos' });
    expect(b1[0].radius).toBeGreaterThanOrEqual(36);

    const many = [
      makeNode('Persos/A.md', 0, 0),
      makeNode('Persos/B.md', 100, 0),
      makeNode('Persos/C.md', 50, 80),
      makeNode('Lieux/Tour.md', -200, -100),
      makeNode('Libre.md', 500, 500),
    ];
    const map = new Map<string, number>([
      ['Persos/A.md', 0],
      ['Persos/B.md', 0],
      ['Persos/C.md', 0],
      ['Lieux/Tour.md', 1],
    ]);
    const bubbles = computeGroupBubbles(many, groups, map);
    expect(bubbles).toHaveLength(2);
    expect(bubbles[0].x).toBeCloseTo(50, 5);
    expect(bubbles[0].y).toBeCloseTo(80 / 3, 5);
    for (const n of many.slice(0, 3)) {
      const dist = Math.hypot(n.x - bubbles[0].x, n.y - bubbles[0].y);
      expect(dist + 6).toBeLessThan(bubbles[0].radius);
    }
  });

  it('respecte la priorité du premier groupe et exclut les groupes masqués', () => {
    const withHidden = [grp('g0', 'path:Persos', '#e5484d', true), grp('g1', 'path:Lieux', '#3e8fd6')];
    const relPaths = ['Persos/A.md', 'Lieux/Tour.md'];
    const matches = [new Set(['Persos/A.md']), new Set(['Persos/A.md', 'Lieux/Tour.md'])];
    const resolved = resolveGroupColors(relPaths, withHidden, matches);
    // Persos/A.md appartient au groupe 0 (premier gagnant), qui est masqué.
    expect(resolved.groupIndexByPath.get('Persos/A.md')).toBe(0);
    expect(resolved.hiddenPaths.has('Persos/A.md')).toBe(true);
    expect(resolved.hiddenPaths.has('Lieux/Tour.md')).toBe(false);

    const nodes = [makeNode('Persos/A.md', 0, 0), makeNode('Lieux/Tour.md', 100, 0)];
    const bubbles = computeGroupBubbles(nodes, withHidden, resolved.groupIndexByPath);
    expect(bubbles.map((b) => b.groupId)).toEqual(['g1']);
  });
});

describe('attraction O(N) et simulation par hémisphères', () => {
  it('applyGroupAttraction rapproche chaque nœud groupé de son ancre et ignore les épinglés', () => {
    const a = makeNode('A.md', 0, 0);
    const pinned = { ...makeNode('P.md', 0, 0), pinned: true };
    const free = makeNode('Free.md', 0, 0);
    applyGroupAttraction(
      [a, pinned, free],
      { nodeGroupById: new Map([['A.md', 0], ['P.md', 0]]), anchors: new Map([[0, { x: 200, y: -100 }]]) },
      1,
    );
    expect(a.vx).toBeGreaterThan(0);
    expect(a.vy).toBeLessThan(0);
    expect(pinned.vx).toBe(0);
    expect(free.vx).toBe(0);
  });

  it('regroupe 2 groupes en deux bulles distinctes sans écraser les neurones', () => {
    const groups = [grp('g0', 'path:Alpha', '#e5484d'), grp('g1', 'path:Beta', '#3e8fd6')];
    const nodes: GraphNode[] = [
      makeNode('Alpha/1.md', 5, 10),
      makeNode('Alpha/2.md', -10, 20),
      makeNode('Alpha/3.md', 15, -5),
      makeNode('Alpha/4.md', -20, -15),
      makeNode('Beta/1.md', 8, -12),
      makeNode('Beta/2.md', -14, 18),
      makeNode('Beta/3.md', 22, 6),
      makeNode('Beta/4.md', -6, -24),
      makeNode('Libre.md', 0, 30),
    ];
    const edges: GraphEdge[] = [
      { source: 'Alpha/1.md', target: 'Alpha/2.md' },
      { source: 'Beta/1.md', target: 'Beta/2.md' },
      { source: 'Alpha/1.md', target: 'Beta/1.md' },
    ];
    const groupIndexByPath = new Map<string, number>([
      ['Alpha/1.md', 0],
      ['Alpha/2.md', 0],
      ['Alpha/3.md', 0],
      ['Alpha/4.md', 0],
      ['Beta/1.md', 1],
      ['Beta/2.md', 1],
      ['Beta/3.md', 1],
      ['Beta/4.md', 1],
    ]);
    const forceCfg = buildGroupForceConfig(groups, [4, 4], groupIndexByPath);
    expect(forceCfg).not.toBeNull();

    const sim = createForceSimulation(nodes, () => edges, DEFAULT_FORCES, 250, () => 0, 1, () => forceCfg);
    while (!sim.step(100));

    const bubbles = computeGroupBubbles(nodes, groups, groupIndexByPath);
    expect(bubbles).toHaveLength(2);
    // Les deux hémisphères sont bien séparés (Alpha à gauche, Beta à droite).
    expect(bubbles[0].x).toBeLessThan(bubbles[1].x - 100);
    // Les neurones dans un même groupe restent lisibles (non collés sur un seul pixel).
    const alphaNodes = nodes.slice(0, 4);
    let minPairDist = Infinity;
    for (let i = 0; i < alphaNodes.length; i++) {
      for (let j = i + 1; j < alphaNodes.length; j++) {
        minPairDist = Math.min(minPairDist, Math.hypot(alphaNodes[i].x - alphaNodes[j].x, alphaNodes[i].y - alphaNodes[j].y));
      }
    }
    expect(minPairDist).toBeGreaterThan(10);
  });

  it('sans groupe actif, la simulation reste strictement identique au comportement de base', () => {
    const baseNodes = [makeNode('A.md', -30, 15), makeNode('B.md', 40, -25), makeNode('C.md', 5, 50)];
    const cloneNodes = baseNodes.map((n) => ({ ...n }));
    const edges: GraphEdge[] = [{ source: 'A.md', target: 'B.md' }];
    runForceLayout(baseNodes, edges, DEFAULT_FORCES, 100);
    runForceLayout(cloneNodes, edges, DEFAULT_FORCES, 100, null);
    expect(cloneNodes).toEqual(baseNodes);
  });
});

describe('masquage de groupe : nœuds, liens incidents et restauration', () => {
  it('masque les nœuds du groupe caché ET tous leurs liens (internes et inter-groupes), puis restaure tout', () => {
    const groupsHidden = [grp('g0', 'path:Secret', '#e5484d', true), grp('g1', 'path:Public', '#30a46c')];
    const allNodes = [
      makeNode('Secret/1.md', 0, 0),
      makeNode('Secret/2.md', 10, 0),
      makeNode('Public/1.md', 100, 0),
      makeNode('Libre.md', 200, 0),
    ];
    const allEdges: GraphEdge[] = [
      { source: 'Secret/1.md', target: 'Secret/2.md' }, // interne au groupe masqué
      { source: 'Secret/1.md', target: 'Public/1.md' }, // lien entre masqué et visible
      { source: 'Secret/2.md', target: 'Libre.md' }, // lien entre masqué et hors-groupe
      { source: 'Public/1.md', target: 'Libre.md' }, // lien entièrement visible
    ];
    const matches = [new Set(['Secret/1.md', 'Secret/2.md']), new Set(['Public/1.md'])];
    const relPaths = allNodes.map((n) => n.id);

    const resHidden = resolveGroupColors(relPaths, groupsHidden, matches);
    const visHidden = allNodes.filter((n) => !resHidden.hiddenPaths.has(n.id));
    const visByIdHidden = new Map(visHidden.map((n) => [n.id, n]));
    const edgesHidden = allEdges.filter((e) => visByIdHidden.has(e.source) && visByIdHidden.has(e.target));

    expect(visHidden.map((n) => n.id)).toEqual(['Public/1.md', 'Libre.md']);
    expect(edgesHidden).toEqual([{ source: 'Public/1.md', target: 'Libre.md' }]);
    expect(computeGroupAnchors(groupsHidden, resHidden.counts).map((a) => a.groupId)).toEqual(['g1']);
    expect(computeGroupBubbles(visHidden, groupsHidden, resHidden.groupIndexByPath).map((b) => b.groupId)).toEqual(['g1']);

    // Réaffichage immédiat : nœuds, liens, ancres et bulles reviennent.
    const groupsShown = groupsHidden.map((g) => ({ ...g, hidden: undefined }));
    const resShown = resolveGroupColors(relPaths, groupsShown, matches);
    const visShown = allNodes.filter((n) => !resShown.hiddenPaths.has(n.id));
    const visByIdShown = new Map(visShown.map((n) => [n.id, n]));
    const edgesShown = allEdges.filter((e) => visByIdShown.has(e.source) && visByIdShown.has(e.target));

    expect(visShown).toHaveLength(4);
    expect(edgesShown).toHaveLength(4);
    expect(computeGroupAnchors(groupsShown, resShown.counts).map((a) => a.groupId)).toEqual(['g0', 'g1']);
    expect(computeGroupBubbles(visShown, groupsShown, resShown.groupIndexByPath).map((b) => b.groupId)).toEqual(['g0', 'g1']);
  });
});

describe('projection, culling, canvas 2D, signature et export SVG', () => {
  it('projette, filtre au viewport et dessine sur un contexte canvas 2D', () => {
    const projected = projectGroupBubbles(
      [
        { groupIndex: 0, groupId: 'g0', x: 100, y: 100, radius: 50, count: 3, color: '#e5484d', label: 'path:A' , depth: 0 },
        { groupIndex: 1, groupId: 'g1', x: 2000, y: 2000, radius: 40, count: 2, color: '#3e8fd6', label: 'path:B' , depth: 0 },
      ],
      (x) => x,
      (y) => y,
      1,
      1,
    );
    const rect = screenRect(500, 400);
    expect(bubbleInRect(projected[0], rect)).toBe(true);
    expect(bubbleInRect(projected[1], rect)).toBe(false);

    const calls: string[] = [];
    const ctx: BubbleCanvasContext = {
      beginPath: () => calls.push('begin'),
      arc: () => calls.push('arc'),
      fill: () => calls.push('fill'),
      stroke: () => calls.push('stroke'),
      fillText: (t) => calls.push(`text:${t}`),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      globalAlpha: 1,
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
    };
    expect(drawGroupBubbles(ctx, projected, rect)).toBe(1);
    expect(calls).toEqual(['begin', 'arc', 'fill', 'stroke', 'text:path:A']);
    expect(ctx.globalAlpha).toBe(1);
  });

  it('groupAssignmentSignature ignore un changement de couleur mais détecte un changement de visibilité', () => {
    const map = new Map([['A.md', 0]]);
    const s1 = groupAssignmentSignature([grp('g0', 'path:A', '#e5484d')], map);
    const s2 = groupAssignmentSignature([grp('g0', 'path:A', '#3e8fd6')], map);
    const s3 = groupAssignmentSignature([grp('g0', 'path:A', '#3e8fd6', true)], map);
    expect(s1).toBe(s2);
    expect(s3).not.toBe(s2);
  });

  it('buildGraphSvg dessine les bulles derrière les arêtes et les nœuds', () => {
    const { svg } = buildGraphSvg({
      background: '#111',
      textColor: '#fff',
      bubbles: [{ x: 10, y: 10, r: 40, color: '#e5484d', label: 'path:A' }],
      edges: [{ x1: 0, y1: 0, x2: 20, y2: 20, width: 1, opacity: 0.5, color: '#999' }],
      nodes: [{ x: 10, y: 10, r: 6, shape: 'circle', fill: '#e5484d' }],
    });
    const bubblePos = svg.indexOf('fill-opacity=');
    const edgePos = svg.indexOf('<line ');
    const nodePos = svg.lastIndexOf('<circle ');
    expect(bubblePos).toBeGreaterThan(0);
    expect(bubblePos).toBeLessThan(edgePos);
    expect(edgePos).toBeLessThan(nodePos);
    expect(svg).toContain('path:A');
  });
});


describe('bulles imbriquées multi-niveaux (tous filtres + parentId)', () => {
  it('place les ancres enfants à l’intérieur de la zone du parent sans chevauchement entre frères', () => {
    const groups: GraphGroup[] = [
      { id: 'root', query: 'tag:univers', color: '#e5484d' },
      { id: 'sub1', query: '[faction:nord]', color: '#f5a524', parentId: 'root' },
      { id: 'sub2', query: '[faction:sud]', color: '#30a46c', parentId: 'root' },
      { id: 'other', query: 'tag:meta', color: '#3e8fd6' },
    ];
    const anchors = computeGroupAnchors(groups, [20, 6, 8, 5]);
    const byId = new Map(anchors.map((a) => [a.groupId, a]));
    const rootA = byId.get('root')!;
    const sub1 = byId.get('sub1')!;
    const sub2 = byId.get('sub2')!;
    const other = byId.get('other')!;

    expect(rootA.depth).toBe(0);
    expect(sub1.depth).toBe(1);
    expect(sub2.depth).toBe(1);
    expect(sub1.parentGroupId).toBe('root');

    // Chaque enfant tient strictement dans le rayon du parent.
    expect(Math.hypot(sub1.x - rootA.x, sub1.y - rootA.y) + sub1.radius).toBeLessThan(rootA.radius);
    expect(Math.hypot(sub2.x - rootA.x, sub2.y - rootA.y) + sub2.radius).toBeLessThan(rootA.radius);

    // Les frères ne se chevauchent pas.
    expect(Math.hypot(sub1.x - sub2.x, sub1.y - sub2.y)).toBeGreaterThanOrEqual(sub1.radius + sub2.radius);

    // Les racines ne se chevauchent pas.
    expect(Math.hypot(rootA.x - other.x, rootA.y - other.y)).toBeGreaterThanOrEqual(rootA.radius + other.radius);
  });

  it('calcule les enveloppes bottom-up (grand-parent > parent > enfant) et les renvoie top-down', () => {
    const groups: GraphGroup[] = [
      { id: 'gp', query: 'tag:univers', color: '#e5484d' },
      { id: 'p', query: '[arc:1]', color: '#f5a524' },
      { id: 'c', query: 'tag:heros', color: '#30a46c' },
    ];
    const nodes = [
      makeNode('N1.md', 0, 0),
      makeNode('N2.md', 40, 0),
      makeNode('N3.md', 120, 40),
      makeNode('N4.md', -100, -60),
    ];
    const sets = [
      new Set(['N1.md', 'N2.md', 'N3.md', 'N4.md']),
      new Set(['N1.md', 'N2.md', 'N3.md']),
      new Set(['N1.md', 'N2.md']),
    ];
    const resolved = resolveGroupColors(nodes.map((n) => n.id), groups, sets);
    const bubbles = computeGroupBubbles(nodes, groups, resolved.groupIndicesByPath, { hierarchy: resolved.hierarchy });

    // Ordre top-down : profondeur 0 puis 1 puis 2.
    expect(bubbles.map((b) => [b.groupId, b.depth])).toEqual([
      ['gp', 0],
      ['p', 1],
      ['c', 2],
    ]);

    const [gp, p, c] = bubbles;
    // La bulle parente englobe entièrement la bulle enfant + marge.
    expect(Math.hypot(c.x - p.x, c.y - p.y) + c.radius).toBeLessThan(p.radius);
    expect(Math.hypot(p.x - gp.x, p.y - gp.y) + p.radius).toBeLessThan(gp.radius);

    // Les étiquettes projetées ne se recouvrent pas même si les centres sont proches.
    const screen = projectGroupBubbles(bubbles, (x) => x + 300, (y) => y + 300, 1, 1);
    expect(screen).toHaveLength(3);
    for (let i = 0; i < screen.length; i++) {
      for (let j = i + 1; j < screen.length; j++) {
        const dy = Math.abs(screen[i].labelY - screen[j].labelY);
        const dx = Math.abs(screen[i].labelX - screen[j].labelX);
        expect(dy >= 10 || dx >= 20).toBe(true);
      }
    }
  });

  it('export SVG dessine les bulles parentes avant les bulles filles', () => {
    const { svg } = buildGraphSvg({
      background: '#111111',
      textColor: '#ffffff',
      bubbles: [
        { x: 100, y: 100, r: 90, color: '#e5484d', label: 'tag:univers', depth: 0 },
        { x: 100, y: 100, r: 40, color: '#30a46c', label: 'tag:heros', depth: 1 },
      ],
      edges: [],
      nodes: [],
    });
    expect(svg.indexOf('tag:univers')).toBeGreaterThan(-1);
    expect(svg.indexOf('tag:heros')).toBeGreaterThan(svg.indexOf('tag:univers'));
  });
});

describe('placement et exclusion stricts dans les bulles imbriquées (régression 3 niveaux + frères + libres)', () => {
  // PRNG déterministe (LCG) pour initialiser les nœuds de manière reproductible.
  const makeRng = (seed: number) => {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(1664525, s) + 1013904223) >>> 0;
      return s / 0xffffffff;
    };
  };

  it('hiérarchie imbriquée à 3 niveaux à enfant unique (Outer ⊃ Middle ⊃ Inner, 12 nœuds/niveau + liens croisés)', () => {
    const groups: GraphGroup[] = [
      { id: 'outer', query: 'path:"1. L_ENCHANTERESSE"', color: '#46a758' },
      { id: 'middle', query: 'path:"1. L_ENCHANTERESSE/STORYTELLING"', color: '#2b7a4b' },
      { id: 'inner', query: 'path:"1. L_ENCHANTERESSE/STORYTELLING/PERSONNAGES/ENJEUX"', color: '#8e4ec6' },
    ];

    const rng = makeRng(42);
    const outerOnlyIds = Array.from({ length: 12 }, (_, i) => `1. L_ENCHANTERESSE/NoteO${i}.md`);
    const middleOnlyIds = Array.from({ length: 12 }, (_, i) => `1. L_ENCHANTERESSE/STORYTELLING/NoteM${i}.md`);
    const innerIds = Array.from({ length: 12 }, (_, i) => `1. L_ENCHANTERESSE/STORYTELLING/PERSONNAGES/ENJEUX/NoteI${i}.md`);
    const allIds = [...outerOnlyIds, ...middleOnlyIds, ...innerIds];

    // Tous les nœuds démarrent volontairement entassés près de (0, 0).
    const nodes = allIds.map((id) => makeNode(id, (rng() - 0.5) * 40, (rng() - 0.5) * 40));

    // Liens internes ET croisés entre les 3 niveaux (qui tiraient autrefois
    // les nœuds Outer/Middle dans Inner).
    const edges: GraphEdge[] = [
      { source: outerOnlyIds[0], target: innerIds[0] },
      { source: outerOnlyIds[1], target: middleOnlyIds[0] },
      { source: middleOnlyIds[1], target: innerIds[1] },
      { source: middleOnlyIds[2], target: innerIds[2] },
      { source: outerOnlyIds[2], target: innerIds[3] },
      { source: innerIds[0], target: innerIds[1] },
      { source: middleOnlyIds[0], target: middleOnlyIds[3] },
      { source: outerOnlyIds[0], target: outerOnlyIds[3] },
    ];

    const sets = [
      new Set(allIds),
      new Set([...middleOnlyIds, ...innerIds]),
      new Set(innerIds),
    ];

    const resolved = resolveGroupColors(allIds, groups, sets);
    expect(resolved.hierarchy.parentByGroup).toEqual([null, 0, 1]);

    // Les ancres directes des 3 niveaux doivent être distinctes (plus de repli à (0, 0)).
    const anchors = computeGroupAnchors(groups, resolved.memberCounts, {
      hierarchy: resolved.hierarchy,
      directCounts: resolved.counts,
    });
    const byAnchorId = new Map(anchors.map((a) => [a.groupId, a]));
    const aO = byAnchorId.get('outer')!;
    const aM = byAnchorId.get('middle')!;
    const aI = byAnchorId.get('inner')!;
    expect(Math.hypot(aO.directX - aM.x, aO.directY - aM.y)).toBeGreaterThanOrEqual(aO.directRadius + aM.radius);
    expect(Math.hypot(aM.directX - aI.x, aM.directY - aI.y)).toBeGreaterThanOrEqual(aM.directRadius + aI.radius);

    const forceCfg = buildGroupForceConfig(
      groups,
      resolved.memberCounts,
      resolved.groupIndexByPath,
      undefined,
      resolved.hierarchy,
      resolved.groupIndicesByPath,
    );
    expect(forceCfg).not.toBeNull();

    runForceLayout(nodes, edges, DEFAULT_FORCES, 250, forceCfg);

    const bubbles = computeGroupBubbles(nodes, groups, resolved.groupIndicesByPath, { hierarchy: resolved.hierarchy });
    const byId = new Map(bubbles.map((b) => [b.groupId, b]));
    const bOuter = byId.get('outer')!;
    const bMiddle = byId.get('middle')!;
    const bInner = byId.get('inner')!;

    // Emboîtement strict des enveloppes : Inner ⊂ Middle ⊂ Outer.
    expect(Math.hypot(bInner.x - bMiddle.x, bInner.y - bMiddle.y) + bInner.radius).toBeLessThan(bMiddle.radius);
    expect(Math.hypot(bMiddle.x - bOuter.x, bMiddle.y - bOuter.y) + bMiddle.radius).toBeLessThan(bOuter.radius);

    const nodeById = new Map(nodes.map((n) => [n.id, n]));

    // 1. Chaque nœud Inner est strictement dans Inner, Middle et Outer.
    for (const id of innerIds) {
      const n = nodeById.get(id)!;
      expect(Math.hypot(n.x - bInner.x, n.y - bInner.y)).toBeLessThan(bInner.radius);
      expect(Math.hypot(n.x - bMiddle.x, n.y - bMiddle.y)).toBeLessThan(bMiddle.radius);
      expect(Math.hypot(n.x - bOuter.x, n.y - bOuter.y)).toBeLessThan(bOuter.radius);
    }

    // 2. Chaque nœud Middle-only est strictement dans Middle et Outer, et STRICTEMENT HORS d'Inner.
    for (const id of middleOnlyIds) {
      const n = nodeById.get(id)!;
      expect(Math.hypot(n.x - bMiddle.x, n.y - bMiddle.y)).toBeLessThan(bMiddle.radius);
      expect(Math.hypot(n.x - bOuter.x, n.y - bOuter.y)).toBeLessThan(bOuter.radius);
      expect(Math.hypot(n.x - bInner.x, n.y - bInner.y)).toBeGreaterThan(bInner.radius);
    }

    // 3. Chaque nœud Outer-only est strictement dans Outer, et STRICTEMENT HORS de Middle et Inner.
    for (const id of outerOnlyIds) {
      const n = nodeById.get(id)!;
      expect(Math.hypot(n.x - bOuter.x, n.y - bOuter.y)).toBeLessThan(bOuter.radius);
      expect(Math.hypot(n.x - bMiddle.x, n.y - bMiddle.y)).toBeGreaterThan(bMiddle.radius);
      expect(Math.hypot(n.x - bInner.x, n.y - bInner.y)).toBeGreaterThan(bInner.radius);
    }

    // 4. Pas d'empilement dégénéré au centre : les nœuds s'étalent dans chaque niveau.
    for (const groupIds of [outerOnlyIds, middleOnlyIds, innerIds]) {
      let minDistSum = 0;
      for (let i = 0; i < groupIds.length; i++) {
        const a = nodeById.get(groupIds[i])!;
        let nearest = Infinity;
        for (let j = 0; j < groupIds.length; j++) {
          if (i === j) continue;
          const b = nodeById.get(groupIds[j])!;
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (d < nearest) nearest = d;
        }
        minDistSum += nearest;
      }
      expect(minDistSum / groupIds.length).toBeGreaterThan(10);
    }
  });

  it('parent avec plusieurs sous-bulles sœurs + nœuds directs : aucune fuite ni chevauchement entre frères', () => {
    const groups: GraphGroup[] = [
      { id: 'parent', query: 'path:Monde', color: '#46a758' },
      { id: 'c1', query: 'path:Monde/Nord', color: '#3e8fd6' },
      { id: 'c2', query: 'path:Monde/Sud', color: '#f5a524' },
      { id: 'c3', query: 'path:Monde/Est', color: '#8e4ec6' },
    ];

    const rng = makeRng(1337);
    const parentOnly = Array.from({ length: 8 }, (_, i) => `Monde/P${i}.md`);
    const c1Ids = Array.from({ length: 8 }, (_, i) => `Monde/Nord/N${i}.md`);
    const c2Ids = Array.from({ length: 8 }, (_, i) => `Monde/Sud/S${i}.md`);
    const c3Ids = Array.from({ length: 8 }, (_, i) => `Monde/Est/E${i}.md`);
    const allIds = [...parentOnly, ...c1Ids, ...c2Ids, ...c3Ids];

    const nodes = allIds.map((id) => makeNode(id, (rng() - 0.5) * 60, (rng() - 0.5) * 60));
    const edges: GraphEdge[] = [
      { source: c1Ids[0], target: c2Ids[0] },
      { source: c2Ids[1], target: c3Ids[1] },
      { source: parentOnly[0], target: c1Ids[1] },
      { source: parentOnly[1], target: c2Ids[2] },
      { source: parentOnly[2], target: c3Ids[2] },
    ];

    const sets = [
      new Set(allIds),
      new Set(c1Ids),
      new Set(c2Ids),
      new Set(c3Ids),
    ];

    const resolved = resolveGroupColors(allIds, groups, sets);
    const forceCfg = buildGroupForceConfig(
      groups,
      resolved.memberCounts,
      resolved.groupIndexByPath,
      undefined,
      resolved.hierarchy,
      resolved.groupIndicesByPath,
    );
    runForceLayout(nodes, edges, DEFAULT_FORCES, 250, forceCfg);

    const bubbles = computeGroupBubbles(nodes, groups, resolved.groupIndicesByPath, { hierarchy: resolved.hierarchy });
    const byId = new Map(bubbles.map((b) => [b.groupId, b]));
    const bParent = byId.get('parent')!;
    const bC1 = byId.get('c1')!;
    const bC2 = byId.get('c2')!;
    const bC3 = byId.get('c3')!;
    const children = [bC1, bC2, bC3];

    // Les sous-bulles sœurs ne se chevauchent pas entre elles.
    for (let i = 0; i < children.length; i++) {
      for (let j = i + 1; j < children.length; j++) {
        const d = Math.hypot(children[i].x - children[j].x, children[i].y - children[j].y);
        expect(d).toBeGreaterThanOrEqual(children[i].radius + children[j].radius);
      }
    }

    const nodeById = new Map(nodes.map((n) => [n.id, n]));

    // Nœuds directs du parent : dans parent, hors de TOUTES les sous-bulles.
    for (const id of parentOnly) {
      const n = nodeById.get(id)!;
      expect(Math.hypot(n.x - bParent.x, n.y - bParent.y)).toBeLessThan(bParent.radius);
      for (const cb of children) {
        expect(Math.hypot(n.x - cb.x, n.y - cb.y)).toBeGreaterThan(cb.radius);
      }
    }

    // Nœuds de chaque enfant : dans leur propre bulle et hors des bulles sœurs.
    const childSpecs: [string[], typeof bC1][] = [
      [c1Ids, bC1],
      [c2Ids, bC2],
      [c3Ids, bC3],
    ];
    for (const [ids, own] of childSpecs) {
      for (const id of ids) {
        const n = nodeById.get(id)!;
        expect(Math.hypot(n.x - own.x, n.y - own.y)).toBeLessThan(own.radius);
        expect(Math.hypot(n.x - bParent.x, n.y - bParent.y)).toBeLessThan(bParent.radius);
        for (const other of children) {
          if (other === own) continue;
          expect(Math.hypot(n.x - other.x, n.y - other.y)).toBeGreaterThan(other.radius);
        }
      }
    }
  });

  it('les nœuds non groupés restent strictement hors de toutes les bulles de groupes', () => {
    const groups: GraphGroup[] = [
      { id: 'outer', query: 'path:Projet', color: '#46a758' },
      { id: 'inner', query: 'path:Projet/Coeur', color: '#8e4ec6' },
      { id: 'other', query: 'path:Annexe', color: '#3e8fd6' },
    ];

    const rng = makeRng(2026);
    const outerOnly = Array.from({ length: 6 }, (_, i) => `Projet/O${i}.md`);
    const innerIds = Array.from({ length: 6 }, (_, i) => `Projet/Coeur/I${i}.md`);
    const otherIds = Array.from({ length: 6 }, (_, i) => `Annexe/A${i}.md`);
    const ungroupedIds = Array.from({ length: 8 }, (_, i) => `Libre/U${i}.md`);
    const allIds = [...outerOnly, ...innerIds, ...otherIds, ...ungroupedIds];

    const nodes = allIds.map((id) => makeNode(id, (rng() - 0.5) * 30, (rng() - 0.5) * 30));
    const edges: GraphEdge[] = [
      { source: ungroupedIds[0], target: innerIds[0] },
      { source: ungroupedIds[1], target: otherIds[0] },
      { source: ungroupedIds[2], target: outerOnly[0] },
    ];

    const sets = [
      new Set([...outerOnly, ...innerIds]),
      new Set(innerIds),
      new Set(otherIds),
    ];

    const resolved = resolveGroupColors(allIds, groups, sets);
    const forceCfg = buildGroupForceConfig(
      groups,
      resolved.memberCounts,
      resolved.groupIndexByPath,
      undefined,
      resolved.hierarchy,
      resolved.groupIndicesByPath,
    );
    runForceLayout(nodes, edges, DEFAULT_FORCES, 250, forceCfg);

    const bubbles = computeGroupBubbles(nodes, groups, resolved.groupIndicesByPath, { hierarchy: resolved.hierarchy });
    const nodeById = new Map(nodes.map((n) => [n.id, n]));

    for (const id of ungroupedIds) {
      const n = nodeById.get(id)!;
      for (const b of bubbles) {
        expect(Math.hypot(n.x - b.x, n.y - b.y)).toBeGreaterThan(b.radius);
      }
    }
  });
});
