// ✒️ 123ECRITURE — lib/editor/canvas.ts — logique du module Canvas (cartes + connexions + historique)
//////////////////////////////////////////////////////////////////////////////
//
// Logique PURE du module Canvas (JSON Canvas / Obsidian Canvas,
// https://jsoncanvas.org) — séparée du rendu pour rester testable.
//
// Invariants du fichier :
//   • Champs alignés sur JSON Canvas : types 'text' | 'file' | 'link' | 'group',
//     arêtes en fromNode/toNode avec fromSide/toSide, fromEnd/toEnd, label, color.
//   • Aucune perte de champs inconnus : les mises à jour font un spread propre.
//   • Jamais d'arête pendante : supprimer un ou plusieurs nœuds retire toute
//     arête qui les référence.
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Constantes ////////////////////////////////////////////////////////

export const DEFAULT_NODE_WIDTH = 240;
export const DEFAULT_NODE_HEIGHT = 130;
export const DEFAULT_LINK_WIDTH = 260;
export const DEFAULT_LINK_HEIGHT = 130;
export const DEFAULT_GROUP_WIDTH = 420;
export const DEFAULT_GROUP_HEIGHT = 280;

export const MIN_NODE_WIDTH = 140;
export const MIN_NODE_HEIGHT = 80;
export const MIN_GROUP_WIDTH = 200;
export const MIN_GROUP_HEIGHT = 140;

export const WORLD_SIZE = 4000;
export const WORLD_CENTER = WORLD_SIZE / 2;

export const CANVAS_COLOR_KEYS = ['1', '2', '3', '4', '5', '6'] as const;

export type EdgeDirection = 'forward' | 'backward' | 'both' | 'none';

//////// 2. Création des nœuds ////////////////////////////////////////////////

export function createTextNode(id: string, x: number, y: number, text = ''): CanvasNode {
  return { id, type: 'text', x, y, width: DEFAULT_NODE_WIDTH, height: DEFAULT_NODE_HEIGHT, text };
}

export function createFileNode(id: string, x: number, y: number, file: string, title: string): CanvasNode {
  return { id, type: 'file', x, y, width: DEFAULT_NODE_WIDTH, height: DEFAULT_NODE_HEIGHT, file, title };
}

export function createLinkNode(id: string, x: number, y: number, url: string): CanvasNode {
  return { id, type: 'link', x, y, width: DEFAULT_LINK_WIDTH, height: DEFAULT_LINK_HEIGHT, url: normalizeWebUrl(url) };
}

export function createGroupNode(id: string, x: number, y: number, label = 'Groupe'): CanvasNode {
  return { id, type: 'group', x, y, width: DEFAULT_GROUP_WIDTH, height: DEFAULT_GROUP_HEIGHT, label };
}

export function normalizeWebUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

const IMAGE_EXT_RE = /.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const MEDIA_EXT_RE = /.(png|jpe?g|gif|webp|svg|bmp|avif|mp4|webm|mov|mp3|wav|ogg|pdf)$/i;

export function isImageFile(relPath: string): boolean {
  return IMAGE_EXT_RE.test(relPath);
}

export function isMediaFile(relPath: string): boolean {
  return MEDIA_EXT_RE.test(relPath);
}

//////// 3. Suppression, déplacement, redimensionnement, duplication /////////

export function removeNodeCascade(data: CanvasData, nodeId: string): CanvasData {
  return removeNodesCascade(data, [nodeId]);
}

export function removeNodesCascade(data: CanvasData, nodeIds: readonly string[]): CanvasData {
  if (nodeIds.length === 0) return data;
  const set = new Set(nodeIds);
  return {
    nodes: data.nodes.filter((n) => !set.has(n.id)),
    edges: data.edges.filter((e) => !set.has(e.fromNode) && !set.has(e.toNode)),
  };
}

export function removeEdge(data: CanvasData, edgeId: string): CanvasData {
  return { ...data, edges: data.edges.filter((e) => e.id !== edgeId) };
}

export function addEdgeIfNew(
  data: CanvasData,
  edgeId: string,
  fromNode: string,
  toNode: string,
  fromSide: CanvasEdgeSide = 'right',
  toSide: CanvasEdgeSide = 'left',
): CanvasData {
  if (fromNode === toNode) return data;
  const alreadyConnected = data.edges.some(
    (e) => (e.fromNode === fromNode && e.toNode === toNode) || (e.fromNode === toNode && e.toNode === fromNode),
  );
  if (alreadyConnected) return data;
  return {
    ...data,
    edges: [...data.edges, { id: edgeId, fromNode, fromSide, toNode, toSide, fromEnd: 'none', toEnd: 'arrow' }],
  };
}

export function updateEdge(data: CanvasData, edgeId: string, patch: Partial<Omit<CanvasEdge, 'id'>>): CanvasData {
  return {
    ...data,
    edges: data.edges.map((e) => {
      if (e.id !== edgeId) return e;
      const next: CanvasEdge = { ...e, ...patch };
      if (patch.color === undefined && 'color' in patch) delete next.color;
      if (patch.label === undefined && 'label' in patch) delete next.label;
      return next;
    }),
  };
}

export function getEdgeDirection(edge: Pick<CanvasEdge, 'fromEnd' | 'toEnd'>): EdgeDirection {
  const fromArrow = edge.fromEnd === 'arrow';
  const toArrow = (edge.toEnd ?? 'arrow') === 'arrow';
  if (fromArrow && toArrow) return 'both';
  if (fromArrow) return 'backward';
  if (toArrow) return 'forward';
  return 'none';
}

export function setEdgeDirection(data: CanvasData, edgeId: string, direction: EdgeDirection): CanvasData {
  const patch: Partial<CanvasEdge> =
    direction === 'forward'
      ? { fromEnd: 'none', toEnd: 'arrow' }
      : direction === 'backward'
        ? { fromEnd: 'arrow', toEnd: 'none' }
        : direction === 'both'
          ? { fromEnd: 'arrow', toEnd: 'arrow' }
          : { fromEnd: 'none', toEnd: 'none' };
  return updateEdge(data, edgeId, patch);
}

export function updateNodesColor(data: CanvasData, nodeIds: readonly string[], color: string | undefined): CanvasData {
  if (nodeIds.length === 0) return data;
  const set = new Set(nodeIds);
  return {
    ...data,
    nodes: data.nodes.map((n) => {
      if (!set.has(n.id)) return n;
      if (!color) {
        const copy = { ...n };
        delete copy.color;
        return copy;
      }
      return { ...n, color };
    }),
  };
}

export function resizeNode(data: CanvasData, nodeId: string, width: number, height: number): CanvasData {
  return {
    ...data,
    nodes: data.nodes.map((n) => {
      if (n.id !== nodeId) return n;
      const minW = n.type === 'group' ? MIN_GROUP_WIDTH : MIN_NODE_WIDTH;
      const minH = n.type === 'group' ? MIN_GROUP_HEIGHT : MIN_NODE_HEIGHT;
      return {
        ...n,
        width: Math.max(minW, Math.round(width)),
        height: Math.max(minH, Math.round(height)),
      };
    }),
  };
}

export function moveNodes(data: CanvasData, nodeIds: readonly string[], dx: number, dy: number): CanvasData {
  if (nodeIds.length === 0 || (dx === 0 && dy === 0)) return data;
  const set = new Set(nodeIds);
  return {
    ...data,
    nodes: data.nodes.map((n) => (set.has(n.id) ? { ...n, x: Math.round(n.x + dx), y: Math.round(n.y + dy) } : n)),
  };
}

export function duplicateNodes(
  data: CanvasData,
  nodeIds: readonly string[],
  makeId: () => string,
  offset = 32,
): { data: CanvasData; newIds: string[] } {
  const selected = new Set(nodeIds);
  const idMap = new Map<string, string>();
  const newNodes: CanvasNode[] = [];
  for (const n of data.nodes) {
    if (!selected.has(n.id)) continue;
    const newId = makeId();
    idMap.set(n.id, newId);
    newNodes.push({ ...n, id: newId, x: Math.round(n.x + offset), y: Math.round(n.y + offset) });
  }
  if (newNodes.length === 0) return { data, newIds: [] };
  const newEdges: CanvasEdge[] = [];
  for (const e of data.edges) {
    const from = idMap.get(e.fromNode);
    const to = idMap.get(e.toNode);
    if (from && to) {
      newEdges.push({ ...e, id: makeId(), fromNode: from, toNode: to });
    }
  }
  return {
    data: {
      nodes: [...data.nodes, ...newNodes],
      edges: [...data.edges, ...newEdges],
    },
    newIds: newNodes.map((n) => n.id),
  };
}

export type WorldRect = { x: number; y: number; width: number; height: number };

export function normalizeRect(x1: number, y1: number, x2: number, y2: number): WorldRect {
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}

export function nodesInRect(nodes: readonly CanvasNode[], rect: WorldRect): string[] {
  const rx2 = rect.x + rect.width;
  const ry2 = rect.y + rect.height;
  return nodes
    .filter((n) => n.x < rx2 && n.x + n.width > rect.x && n.y < ry2 && n.y + n.height > rect.y)
    .map((n) => n.id);
}

//////// 4. Historique Annuler / Rétablir (pur, borné) ////////////////////////

export const MAX_CANVAS_HISTORY = 50;

export type CanvasHistory = {
  past: CanvasData[];
  future: CanvasData[];
};

export function createCanvasHistory(): CanvasHistory {
  return { past: [], future: [] };
}

export function pushCanvasHistory(history: CanvasHistory, snapshot: CanvasData): CanvasHistory {
  const nextPast = [...history.past, snapshot];
  if (nextPast.length > MAX_CANVAS_HISTORY) {
    nextPast.splice(0, nextPast.length - MAX_CANVAS_HISTORY);
  }
  return { past: nextPast, future: [] };
}

export function undoCanvasHistory(
  history: CanvasHistory,
  current: CanvasData,
): { history: CanvasHistory; data: CanvasData } | null {
  if (history.past.length === 0) return null;
  const previous = history.past[history.past.length - 1];
  return {
    data: previous,
    history: {
      past: history.past.slice(0, -1),
      future: [current, ...history.future].slice(0, MAX_CANVAS_HISTORY),
    },
  };
}

export function redoCanvasHistory(
  history: CanvasHistory,
  current: CanvasData,
): { history: CanvasHistory; data: CanvasData } | null {
  if (history.future.length === 0) return null;
  const [next, ...rest] = history.future;
  return {
    data: next,
    history: {
      past: [...history.past, current].slice(-MAX_CANVAS_HISTORY),
      future: rest,
    },
  };
}

//////// 5. Groupes repliables et couleurs libres /////////////////////////////

// Hauteur d'un groupe replié (bandeau du titre seulement).
export const COLLAPSED_GROUP_HEIGHT = 40;

type GroupLike = CanvasNode & { collapsed?: unknown; expandedHeight?: unknown };

export function isGroupCollapsed(node: CanvasNode): boolean {
  return node.type === 'group' && (node as GroupLike).collapsed === true;
}

// Cartes dont le centre est dans le groupe (appartenance spatiale, comme Obsidian).
export function nodesInsideGroup(data: CanvasData, groupId: string): string[] {
  const g = data.nodes.find((n) => n.id === groupId);
  if (!g || g.type !== 'group') return [];
  const full = expandedGroupRect(g);
  return data.nodes
    .filter((n) => n.id !== groupId)
    .filter((n) => {
      const cx = n.x + n.width / 2;
      const cy = n.y + n.height / 2;
      return cx >= full.x && cx <= full.x + full.width && cy >= full.y && cy <= full.y + full.height;
    })
    .map((n) => n.id);
}

export function expandedGroupRect(g: CanvasNode): { x: number; y: number; width: number; height: number } {
  const h = (g as GroupLike).expandedHeight;
  const height = isGroupCollapsed(g) && typeof h === 'number' && h > 0 ? h : g.height;
  return { x: g.x, y: g.y, width: g.width, height };
}

// Replie / déplie un groupe. L'état est rangé dans les champs supplémentaires
// « collapsed » et « expandedHeight » (ignorés par Obsidian).
export function toggleGroupCollapsed(data: CanvasData, groupId: string): CanvasData {
  return {
    ...data,
    nodes: data.nodes.map((n) => {
      if (n.id !== groupId || n.type !== 'group') return n;
      const g = { ...n } as GroupLike;
      if (isGroupCollapsed(n)) {
        const h = g.expandedHeight;
        if (typeof h === 'number' && h > 0) g.height = h;
        delete g.collapsed;
        delete g.expandedHeight;
      } else {
        g.expandedHeight = n.height;
        g.height = Math.min(n.height, COLLAPSED_GROUP_HEIGHT);
        g.collapsed = true;
      }
      return g;
    }),
  };
}

// Nœuds masqués : ceux contenus dans un groupe replié (groupes imbriqués compris).
export function hiddenByCollapsedGroups(data: CanvasData): Set<string> {
  const hidden = new Set<string>();
  for (const g of data.nodes) {
    if (!isGroupCollapsed(g)) continue;
    for (const id of nodesInsideGroup(data, g.id)) hidden.add(id);
  }
  return hidden;
}

// Déplace aussi le contenu des groupes déplacés (repliés ou non : comme Obsidian).
export function withGroupContents(data: CanvasData, nodeIds: readonly string[]): string[] {
  const set = new Set(nodeIds);
  for (const id of nodeIds) {
    const n = data.nodes.find((x) => x.id === id);
    if (n?.type === 'group') for (const inner of nodesInsideGroup(data, id)) set.add(inner);
  }
  return [...set];
}

// Couleur libre : « #rgb » ou « #rrggbb » normalisé en minuscules, sinon null.
export function normalizeHexColor(input: string): string | null {
  const t = input.trim().toLowerCase();
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(t);
  if (!m) return null;
  const hex = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  return `#${hex}`;
}
