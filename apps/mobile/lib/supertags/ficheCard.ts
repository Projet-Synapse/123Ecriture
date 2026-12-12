// ✒️ 123ECRITURE — lib/supertags/ficheCard.ts — la fiche vue comme carte (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Ce que la carte de la fiche montre et comment une saisie dans la carte
// réécrit le bloc ```123-fiche. Partagé par le widget CodeMirror (mode
// Intermédiaire : web, Electron, WebView Android — lib/editor/ficheWidget)
// et l'Aperçu (components/vault/NoteRenderer → FicheCardView).
//
// Invariants :
//   • Seul le CONTENU du bloc change ; supertags et liens de gabarits sont
//     conservés tels quels.
//   • Type conservé à la saisie : nombre reste nombre si la saisie est un
//     nombre, liste reste liste (séparée par des virgules), oui/non pour une
//     case. Saisie vide = clé retirée.
//
//////////////////////////////////////////////////////////////////////////////

import { splitFrontmatter } from '../properties/frontmatter';
import { leadingSmartBlock } from '../smartBlocks/smartBlocks';
import { DATA_BLOCK_TYPE, parseDataBlock, serializeDataBlock } from './dataBlock';
import { cellText } from './supertagTable';

export type FicheRow = { key: string; text: string; value: unknown };
export type FicheView = { tags: string[]; templateCount: number; rows: FicheRow[]; broken: boolean };

function wrap(content: string): string {
  return '```123-fiche\n' + content + '\n```\n';
}

export function ficheView(content: string): FicheView {
  const b = parseDataBlock(wrap(content));
  const broken = content.trim() !== '' && Object.keys(b.data).length === 0 && b.tags.length === 0 && b.templates.length === 0;
  return {
    tags: b.tags,
    templateCount: b.templates.length,
    rows: Object.entries(b.data).map(([key, value]) => ({ key, value, text: cellText(value) })),
    broken,
  };
}

export function coerceLike(previous: unknown, raw: string): unknown {
  const t = raw.trim();
  if (t === '') return undefined;
  if (Array.isArray(previous)) return t.split(/\s*,\s*/).filter(Boolean);
  if (typeof previous === 'boolean') return /^(oui|vrai|true|1|x|✓)$/i.test(t);
  if (typeof previous === 'number' || previous === undefined) {
    const n = Number(t.replace(',', '.'));
    if (/^-?\d+([.,]\d+)?$/.test(t) && Number.isFinite(n)) return n;
  }
  return t;
}

// Nouveau contenu (sans délimiteurs) après saisie de « key » (null = retirer).
export function ficheContentWith(content: string, key: string, raw: string | null): string {
  const b = parseDataBlock(wrap(content));
  const data: Record<string, unknown> = {};
  let found = false;
  for (const [k, v] of Object.entries(b.data)) {
    if (k.toLowerCase() !== key.toLowerCase()) { data[k] = v; continue; }
    found = true;
    const next = raw === null ? undefined : coerceLike(v, raw);
    if (next !== undefined) data[k] = next;
  }
  if (!found && raw !== null) {
    const next = coerceLike(undefined, raw);
    if (next !== undefined) data[key] = next;
  }
  const text = serializeDataBlock(data, b.tags, '\n', b.templates);
  return leadingSmartBlock(text, DATA_BLOCK_TYPE)?.content ?? '';
}

// Position du bloc dans un document d'éditeur (avec ou sans frontmatter) :
// de la ligne ```123-fiche jusqu'à la fin de la ligne ``` fermante. Seule
// la TÊTE du document est lue (coût constant).
export const FICHE_HEAD_CHARS = 20000;
export function ficheRangeIn(head: string): { from: number; to: number; content: string } | null {
  if (head.indexOf('```123-fiche') === -1) return null;
  const split = splitFrontmatter(head);
  const offset = split.block.length;
  const body = head.slice(offset);
  const m = leadingSmartBlock(body, DATA_BLOCK_TYPE);
  if (!m) return null;
  const start = m.raw.indexOf('```123-fiche');
  const core = m.raw.replace(/(?:[ \t]*\r?\n)+$/, '');
  return { from: offset + start, to: offset + core.length, content: m.content };
}
