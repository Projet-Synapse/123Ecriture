// ✒️ 123ECRITURE — lib/supertags/supertagTable.ts — notes d'un supertag, en lignes de tableau (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Lit l'INDEX DES LIENS (lib/linkIndex, tags + propriétés de chaque note)
// au lieu de relire le coffre : instantané même sur un gros coffre.
// Un supertag inclut les notes de ses descendants (`#mage` est aussi un
// `#personnage`). Tri et filtre sont faits ici, testés dans
// supertags.test.ts.
//
// Limite connue : l'index ne garde pas des propriétés trop volumineuses
// (MAX_PROPS_JSON) ; la note apparaît alors avec des cellules vides.
//
//////////////////////////////////////////////////////////////////////////////

import { descendantIds, fieldKeyIn, findSupertag, foldTag, resolveFields, type ResolvedField, type Supertag } from './supertags';

export type TableEntry = { tags: readonly string[]; data: Record<string, unknown> };

export type SupertagRow = {
  relPath: string;
  title: string;
  // Supertag effectivement porté (lui-même ou un descendant).
  via: string;
  cells: Record<string, string>;
};

export function cellText(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (Array.isArray(value)) return value.map(cellText).filter(Boolean).join(', ');
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'boolean') return value ? '✓' : '✗';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function titleOf(relPath: string): string {
  const file = relPath.split('/').pop() ?? relPath;
  return file.replace(/\.(md|mdx|markdown)$/i, '');
}

export function supertagRows(
  supertags: readonly Supertag[],
  id: string,
  entries: Iterable<[string, TableEntry]>,
): { fields: ResolvedField[]; rows: SupertagRow[] } {
  const tag = findSupertag(supertags, id);
  if (!tag) return { fields: [], rows: [] };
  const fields = resolveFields(supertags, id);
  const names = new Map<string, string>();
  for (const tid of [id, ...descendantIds(supertags, id)]) {
    const t = findSupertag(supertags, tid);
    if (t) names.set(foldTag(t.name), t.name);
  }
  const rows: SupertagRow[] = [];
  for (const [relPath, entry] of entries) {
    const hit = entry.tags.map(foldTag).find((t) => names.has(t));
    if (hit === undefined) continue;
    const cells: Record<string, string> = {};
    for (const f of fields) {
      const key = fieldKeyIn(entry.data, f.name);
      cells[f.id] = key === null ? '' : cellText(entry.data[key]);
    }
    rows.push({ relPath, title: titleOf(relPath), via: names.get(hit) ?? hit, cells });
  }
  rows.sort((a, b) => a.title.localeCompare(b.title, 'fr'));
  return { fields, rows };
}

// Colonne de tri : 'title' ou l'id d'un champ. Les nombres sont comparés
// comme des nombres, les cellules vides vont toujours à la fin.
export function sortRows(rows: readonly SupertagRow[], column: string, direction: 'asc' | 'desc'): SupertagRow[] {
  const get = (r: SupertagRow) => (column === 'title' ? r.title : (r.cells[column] ?? ''));
  const sign = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = get(a);
    const y = get(b);
    if (!x && !y) return 0;
    if (!x) return 1;
    if (!y) return -1;
    const nx = Number(x);
    const ny = Number(y);
    if (Number.isFinite(nx) && Number.isFinite(ny)) return (nx - ny) * sign;
    return x.localeCompare(y, 'fr', { numeric: true, sensitivity: 'base' }) * sign;
  });
}

// Filtre texte : tous les mots doivent apparaître dans le titre ou une
// cellule (sans casse ni accents).
export function filterRows(rows: readonly SupertagRow[], query: string): SupertagRow[] {
  const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...rows];
  return rows.filter((r) => {
    const hay = fold([r.title, r.via, ...Object.values(r.cells)].join(' '));
    return words.every((w) => hay.includes(w));
  });
}
