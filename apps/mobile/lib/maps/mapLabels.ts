// ✒️ 123ECRITURE — lib/maps/mapLabels.ts — étiquettes lisibles sans chevauchement (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Repris d'Atlas (floor-plan.tsx, calcul des étiquettes) : les étiquettes
// importantes passent d'abord, une étiquette qui en chevauche une déjà
// placée est masquée. Ici, en coordonnées ÉCRAN (taille constante quel
// que soit le zoom) et avec une grille de cases : O(n) au lieu de O(n²),
// pour rester fluide avec des centaines d'épingles à chaque image.
//
//////////////////////////////////////////////////////////////////////////////

export type LabelBox = { id: string; x: number; y: number; w: number; h: number; priority: number };

const CELL = 64;

// Largeur estimée d'une étiquette (police système 11 px), bornée.
export function labelWidth(text: string, fontSize = 11): number {
  return Math.min(150, Math.round([...text].length * fontSize * 0.56 + 10));
}

export function placeLabels(boxes: readonly LabelBox[], pad = 3): Set<string> {
  const order = boxes.map((b, i) => ({ b, i })).sort((p, q) => q.b.priority - p.b.priority || p.i - q.i);
  const grid = new Map<string, LabelBox[]>();
  const shown = new Set<string>();
  for (const { b } of order) {
    const x0 = Math.floor((b.x - pad) / CELL);
    const x1 = Math.floor((b.x + b.w + pad) / CELL);
    const y0 = Math.floor((b.y - pad) / CELL);
    const y1 = Math.floor((b.y + b.h + pad) / CELL);
    let hit = false;
    for (let gx = x0; gx <= x1 && !hit; gx++)
      for (let gy = y0; gy <= y1 && !hit; gy++) {
        const cell = grid.get(gx + ':' + gy);
        if (!cell) continue;
        for (const o of cell)
          if (b.x - pad < o.x + o.w && b.x + b.w + pad > o.x && b.y - pad < o.y + o.h && b.y + b.h + pad > o.y) {
            hit = true;
            break;
          }
      }
    if (hit) continue;
    shown.add(b.id);
    for (let gx = x0; gx <= x1; gx++)
      for (let gy = y0; gy <= y1; gy++) {
        const k = gx + ':' + gy;
        const cell = grid.get(k);
        if (cell) cell.push(b);
        else grid.set(k, [b]);
      }
  }
  return shown;
}
