// ✒️ 123ECRITURE — lib/graph/graphRender.ts — préparation du dessin du graphe (culling, arêtes groupées, étiquettes)
//////////////////////////////////////////////////////////////////////////////
//
// Fonctions PURES qui réduisent ce que la vue graphique (GraphView.tsx)
// donne à dessiner à react-native-svg — le coût du dessin y est surtout le
// NOMBRE d'éléments (chacun est une vue native sur Android) :
//   • culling : on ne dessine que ce qui touche l'écran (plus une marge) ;
//   • arêtes groupées : toutes les arêtes de même épaisseur et même opacité
//     tiennent dans UN seul <Path> (« M x y L x y » …) au lieu d'une <Line>
//     chacune — quelques éléments au lieu de milliers ;
//   • étiquettes : au plus un budget de noms à l'écran, les nœuds les plus
//     liés d'abord. Dézoomer met plus de nœuds à l'écran : les petits
//     perdent leur nom, comme dans Obsidian.
//
// SOMMAIRE :
//   1. Culling
//   2. Arêtes groupées (SVG natif) et dessin par lots sur canvas (web)
//   3. Budget d'étiquettes
//   4. Positions en cache (par coffre)
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Culling ///////////////////////////////////////////////////////////

export type ScreenRect = { minX: number; minY: number; maxX: number; maxY: number };

// Marge (px) autour de l'écran : un nœud ou une étiquette à cheval reste
// dessiné, rien ne « saute » au bord pendant un glisser.
export const CULL_MARGIN = 60;

export function screenRect(width: number, height: number, margin = CULL_MARGIN): ScreenRect {
  return { minX: -margin, minY: -margin, maxX: width + margin, maxY: height + margin };
}

export function pointInRect(x: number, y: number, r: ScreenRect): boolean {
  return x >= r.minX && x <= r.maxX && y >= r.minY && y <= r.maxY;
}

// Segment visible si sa boîte englobante touche le rectangle (test large,
// suffisant : un segment rejeté à tort est impossible, un accepté de trop
// est rare et sans conséquence).
export function segmentInRect(x1: number, y1: number, x2: number, y2: number, r: ScreenRect): boolean {
  return Math.max(x1, x2) >= r.minX && Math.min(x1, x2) <= r.maxX && Math.max(y1, y2) >= r.minY && Math.min(y1, y2) <= r.maxY;
}

//////// 2. Arêtes groupées ///////////////////////////////////////////////////

export type EdgeSegment = { x1: number; y1: number; x2: number; y2: number; width: number; opacity: number };
export type EdgeBatch = { key: string; width: number; opacity: number; d: string };

const round1 = (v: number) => Math.round(v * 10) / 10;

// Regroupe les segments VISIBLES par (épaisseur, opacité) ; un chemin SVG
// par groupe. Coordonnées arrondies au dixième de pixel (chaînes courtes).
export function batchEdges(segments: Iterable<EdgeSegment>, rect: ScreenRect | null): EdgeBatch[] {
  const parts = new Map<string, { width: number; opacity: number; d: string[] }>();
  for (const s of segments) {
    if (rect && !segmentInRect(s.x1, s.y1, s.x2, s.y2, rect)) continue;
    const width = round1(s.width);
    const key = `${width}|${s.opacity}`;
    let batch = parts.get(key);
    if (!batch) {
      batch = { width, opacity: s.opacity, d: [] };
      parts.set(key, batch);
    }
    batch.d.push(`M${round1(s.x1)} ${round1(s.y1)}L${round1(s.x2)} ${round1(s.y2)}`);
  }
  return [...parts].map(([key, b]) => ({ key, width: b.width, opacity: b.opacity, d: b.d.join('') }));
}

// WEB (Electron) : les arêtes sont dessinées dans un <canvas> 2D
// (components/editors/graph/GraphEdgesCanvas.tsx) et non dans un <Path> SVG.
// Mesure du 12/12/2026 (2000 notes, ~24 000 liens, Chrome) : pendant le
// placement, le fil principal n'était occupé qu'à ~15 %, mais les fils de
// RASTÉRISATION étaient saturés (4 fils × 100 %) — un <Path> SVG de 24 000
// segments couvre tout le cadre : chaque tuile de 256 px rejoue le chemin
// entier, à chaque image (toutes les 50 ms). Résultat : 2 à 4 images/s,
// frappe et clics affichés avec 0,3 à 1,5 s de retard, « gel » de ~25 s.
// Sur canvas, le tracé est fait UNE fois par image (un stroke par lot
// épaisseur/opacité), sans chaîne « M…L… » à construire ni à analyser.
// Même culling, mêmes lots, même couleur que la version SVG : rendu
// identique (à l'anticrénelage près).
export type EdgeCanvasContext = {
  beginPath: () => void;
  moveTo: (x: number, y: number) => void;
  lineTo: (x: number, y: number) => void;
  stroke: () => void;
  lineWidth: number;
  globalAlpha: number;
  strokeStyle: unknown;
};

// `widthCap` : épaisseur maximale (traits fins pendant le placement, voir
// GraphView `placing`) ; absent = épaisseurs réelles.
export function drawEdgeSegments(
  ctx: EdgeCanvasContext,
  segments: Iterable<EdgeSegment>,
  rect: ScreenRect | null,
  color: string,
  widthCap?: number,
): number {
  const parts = new Map<string, { width: number; opacity: number; list: EdgeSegment[] }>();
  for (const s of segments) {
    if (rect && !segmentInRect(s.x1, s.y1, s.x2, s.y2, rect)) continue;
    const width = round1(widthCap !== undefined ? Math.min(s.width, widthCap) : s.width);
    const key = `${width}|${s.opacity}`;
    let batch = parts.get(key);
    if (!batch) {
      batch = { width, opacity: s.opacity, list: [] };
      parts.set(key, batch);
    }
    batch.list.push(s);
  }
  let drawn = 0;
  ctx.strokeStyle = color;
  for (const batch of parts.values()) {
    ctx.lineWidth = batch.width;
    ctx.globalAlpha = batch.opacity;
    ctx.beginPath();
    for (const s of batch.list) {
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
    }
    ctx.stroke();
    drawn += batch.list.length;
  }
  ctx.globalAlpha = 1;
  return drawn;
}

// BUDGET DE DESSIN ADAPTATIF : pendant le placement, la simulation demande
// un dessin toutes les PUBLISH_MS (50 ms). Si un dessin (rendu React +
// mise à jour du DOM / des vues natives) coûte plus que le tiers de cet
// intervalle, on espace les dessins pour qu'il ne prenne jamais plus
// d'environ 1/RENDER_BUDGET_FACTOR du fil principal : la frappe, les clics
// et l'indexation gardent le reste. La simulation, elle, continue à chaque
// image ; seul l'affichage intermédiaire est moins fréquent, et l'image
// FINALE (simulation stable) est toujours dessinée.
export const PUBLISH_MIN_MS = 50;
export const PUBLISH_MAX_MS = 500;
export const RENDER_BUDGET_FACTOR = 3;

export function publishInterval(renderMs: number): number {
  if (!Number.isFinite(renderMs) || renderMs <= 0) return PUBLISH_MIN_MS;
  return Math.min(PUBLISH_MAX_MS, Math.max(PUBLISH_MIN_MS, Math.round(renderMs * RENDER_BUDGET_FACTOR)));
}

// Moyenne glissante du coût d'un dessin (un dessin isolé lent — premier
// rendu, ramasse-miettes — ne doit pas ralentir tout le reste du placement).
export function smoothRenderMs(previous: number, sample: number): number {
  if (!Number.isFinite(sample) || sample < 0) return previous;
  return previous > 0 ? previous * 0.6 + sample * 0.4 : sample;
}

//////// 3. Budget d'étiquettes ///////////////////////////////////////////////

// Nombre maximal de noms affichés en même temps (hors noms imposés : note
// active, focus, résultat de recherche).
export const LABEL_BUDGET = 120;

// Parmi les candidats (déjà à l'écran et éligibles), garde les `budget`
// plus liés. Tri stable : à liens égaux, l'ordre d'entrée décide.
export function pickLabels(candidates: readonly { id: string; links: number }[], budget = LABEL_BUDGET): Set<string> {
  if (candidates.length <= budget) return new Set(candidates.map((c) => c.id));
  const sorted = candidates.map((c, i) => ({ c, i })).sort((a, b) => b.c.links - a.c.links || a.i - b.i);
  return new Set(sorted.slice(0, budget).map((e) => e.c.id));
}

//////// 4. Positions en cache (par coffre) //////////////////////////////////

// Format compact : { v: 1, p: { chemin: [x, y] } }, coordonnées arrondies.
export function serializePositions(nodes: readonly { id: string; x: number; y: number }[]): string {
  const p: Record<string, [number, number]> = {};
  for (const n of nodes) if (Number.isFinite(n.x) && Number.isFinite(n.y)) p[n.id] = [Math.round(n.x), Math.round(n.y)];
  return JSON.stringify({ v: 1, p });
}

// Pose les positions connues sur les nœuds (en place) ; renvoie le nombre
// de nœuds placés. Cache illisible ou d'une autre version : 0, rien posé.
export function applyCachedPositions(nodes: { id: string; x: number; y: number }[], json: string): number {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return 0;
  }
  if (!parsed || typeof parsed !== 'object' || (parsed as { v?: unknown }).v !== 1) return 0;
  const p = (parsed as { p?: unknown }).p;
  if (!p || typeof p !== 'object') return 0;
  const table = p as Record<string, unknown>;
  let placed = 0;
  for (const n of nodes) {
    const pos = table[n.id];
    if (!Array.isArray(pos) || !Number.isFinite(pos[0]) || !Number.isFinite(pos[1])) continue;
    n.x = pos[0] as number;
    n.y = pos[1] as number;
    placed += 1;
  }
  return placed;
}
