// ✒️ 123ECRITURE — lib/supertags/requete.ts — bloc intelligent « 123-requete » (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Un bloc dans la note, contenu YAML à plat :
//   requete: tag:personnage [Faction:Ailés]
//   colonnes: [Âge, Faction]
//   tri: -Âge          (« - » = décroissant ; facultatif)
//   limite: 50         (facultatif, 100 par défaut, 500 au plus)
// Résultat : tableau calculé en direct depuis l'INDEX des liens (tags +
// données des fiches et frontmatters), même syntaxe que la recherche et les
// groupes du graphe (compileGroupQuery). Les critères qui lisent le texte
// des notes (mots du corps) ne sont pas pris en charge : l'index seul est lu,
// jamais le coffre entier.
// Premier consommateur du moteur « 123-rendu » (lib/smartBlocks/rendu) :
// render() donne le tableau Markdown lisible hors de l'appli.
//
//////////////////////////////////////////////////////////////////////////////

import { compileGroupQuery } from '../graph/graphGroups';
import { documentMatches, type SearchDoc } from '../search/queryMatch';
import { registerSmartBlockType } from '../smartBlocks/smartBlocks';
import { fieldKeyIn } from './supertags';

export type Requete = { requete: string; colonnes: string[]; tri: string; limite: number };
export type RequeteEntry = { tags: readonly string[]; data: Record<string, unknown> };
export type RequeteResult = { columns: string[]; rows: { relPath: string; title: string; cells: string[] }[]; total: number; error?: string };

const unquote = (s: string) => s.trim().replace(/^(["'])(.*)\1$/, '$2');

export function parseRequete(content: string): Requete {
  const out: Requete = { requete: '', colonnes: [], tri: '', limite: 100 };
  for (const line of content.split(/\r?\n/)) {
    const m = /^\s*([\p{L}_]+)\s*:\s*(.*)$/u.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const v = m[2].trim();
    if (key === 'requete' || key === 'requête') out.requete = unquote(v);
    else if (key === 'colonnes') out.colonnes = v.replace(/^\[|\]$/g, '').split(',').map(unquote).filter(Boolean);
    else if (key === 'tri') out.tri = unquote(v);
    else if (key === 'limite') { const n = Number(v); if (Number.isFinite(n) && n > 0) out.limite = Math.min(500, Math.floor(n)); }
  }
  return out;
}

const q = (s: string) => (/[,:#[\]{}"']/.test(s) ? JSON.stringify(s) : s);
export function serializeRequete(r: Requete): string {
  const lines = ['requete: ' + q(r.requete)];
  if (r.colonnes.length > 0) lines.push('colonnes: [' + r.colonnes.map(q).join(', ') + ']');
  if (r.tri) lines.push('tri: ' + q(r.tri));
  if (r.limite !== 100) lines.push('limite: ' + r.limite);
  return lines.join('\n');
}

export function cellText(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (Array.isArray(value)) return value.map(cellText).filter(Boolean).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

// Un terme sans champ (mot libre, phrase) lirait le texte des notes.
function readsText(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false;
  const n = node as Record<string, unknown>;
  if (n.type === 'term' && !['tag', 'path', 'file'].includes(String(n.field))) return true;
  return Object.values(n).some((v) => (Array.isArray(v) ? v.some(readsText) : typeof v === 'object' && readsText(v)));
}

const titleOf = (relPath: string) => (relPath.split('/').pop() ?? relPath).replace(/\.(md|mdx|markdown)$/i, '');

export function runRequete(r: Requete, entries: Iterable<[string, RequeteEntry]>, selfPath = ''): RequeteResult {
  const columns = r.colonnes;
  if (!r.requete.trim()) return { columns, rows: [], total: 0, error: 'Requête vide (ex. requete: tag:personnage).' };
  const compiled = compileGroupQuery(r.requete);
  if (!compiled) return { columns, rows: [], total: 0, error: 'Requête illisible.' };
  if (readsText(compiled.ast)) return { columns, rows: [], total: 0, error: 'Les critères sur le texte des notes ne sont pas pris en charge ici (tags et champs seulement).' };
  const rows: RequeteResult['rows'] = [];
  for (const [relPath, e] of entries) {
    if (relPath === selfPath) continue;
    const name = titleOf(relPath);
    // Corps synthétique : les seuls #tags (tag: lit le texte), pas le fichier.
    const doc: SearchDoc = { relPath, name, fileName: relPath.split('/').pop() ?? relPath, kind: 'markdown', body: e.tags.map((t) => '#' + t).join(' '), properties: { ...e.data, tags: [...e.tags] } };
    if (!documentMatches(doc, compiled.ast)) continue;
    rows.push({ relPath, title: name, cells: columns.map((c) => { const k = fieldKeyIn(e.data, c); return k === null ? '' : cellText(e.data[k]); }) });
  }
  const desc = r.tri.startsWith('-');
  const sortCol = columns.findIndex((c) => c.toLowerCase() === r.tri.replace(/^-/, '').trim().toLowerCase());
  const val = (row: RequeteResult['rows'][number]) => (sortCol >= 0 ? row.cells[sortCol] : row.title);
  rows.sort((a, b) => {
    const x = val(a), y = val(b);
    const nx = Number(x), ny = Number(y);
    const c = x !== '' && y !== '' && Number.isFinite(nx) && Number.isFinite(ny) ? nx - ny : x.localeCompare(y, 'fr', { numeric: true });
    return (desc ? -c : c) || a.title.localeCompare(b.title, 'fr');
  });
  return { columns, rows: rows.slice(0, r.limite), total: rows.length };
}

const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
export function requeteMarkdown(res: RequeteResult): string {
  if (res.error) return '_' + res.error + '_';
  if (res.rows.length === 0) return '_Aucune note ne correspond._';
  const head = ['Note', ...res.columns];
  const lines = ['| ' + head.map(esc).join(' | ') + ' |', '|' + head.map(() => ' --- |').join('')];
  for (const row of res.rows) lines.push('| ' + ['[[' + row.title + ']]', ...row.cells].map(esc).join(' | ') + ' |');
  if (res.total > res.rows.length) lines.push('', '_' + res.rows.length + ' sur ' + res.total + ' notes._');
  return lines.join('\n');
}

// Source des entrées pour render() (le moteur 123-rendu ne passe que la
// note) : l'appli y branche l'index des liens courant.
let source: () => Iterable<[string, RequeteEntry]> = () => [];
export function setRequeteSource(get: () => Iterable<[string, RequeteEntry]>): void {
  source = get;
}

export const REQUETE_TYPE = registerSmartBlockType<Requete>({
  type: 'requete',
  label: 'Requête',
  placement: 'anywhere',
  parse: parseRequete,
  serialize: serializeRequete,
  render: (value, ctx) => requeteMarkdown(runRequete(value, source(), ctx.relPath)),
});
