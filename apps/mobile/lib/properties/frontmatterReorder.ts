import { replaceFrontmatterData, splitFrontmatter, type FrontmatterData } from './frontmatter';

// ✒️ 123ECRITURE — lib/properties/frontmatterReorder.ts — réordonner les propriétés SANS reformater le YAML
//////////////////////////////////////////////////////////////////////////////
//
// Glisser-déposer des propriétés (PropertiesBlock.tsx) : le nouvel ordre des
// lignes devient l'ordre des clés du frontmatter. Contrairement à
// `reorderFrontmatterData` + `replaceFrontmatterData` (qui re-sérialisent
// tout le bloc avec js-yaml : commentaires perdus, guillemets, `007`,
// listes en ligne `[a, b]` et lignes vides réécrits), cette fonction
// DÉPLACE les morceaux de texte d'origine : chaque clé de premier niveau
// emporte ses lignes de continuation (listes, blocs `|`/`>`), ainsi que les
// commentaires et lignes vides qui la précèdent. Rien d'autre ne change.
//
// Invariants du fichier :
//   • Ordre inchangé, ou moins de deux clés → contenu rendu IDENTIQUE.
//   • Les clés absentes de `orderedNames` (masquées dans le bloc : `_formules`,
//     doublon `modified`) restent à leur place dans le fichier ; les clés
//     demandées sont replacées dans les emplacements qu'occupaient les clés
//     demandées, dans le nouvel ordre.
//   • Une clé demandée absente du fichier est ignorée ; jamais de perte.
//   • Repli : si le découpage en morceaux ne redonne pas exactement les clés
//     lues par js-yaml (YAML « flow » `{a: 1, b: 2}`, clé explicite `? a`,
//     ancre en tête…), on retombe sur la re-sérialisation classique —
//     l'ordre est juste, le formatage peut changer.
//   • Le résultat est VÉRIFIÉ : mêmes clés dans l'ordre voulu, mêmes valeurs
//     (comparaison JSON après parsing), même corps. Sinon contenu d'origine.
//
// SOMMAIRE :
//   1. Découpage du bloc en morceaux (un par clé de premier niveau)
//   2. reorderFrontmatterContent — point d'entrée
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Découpage du bloc en morceaux ////////////////////////////////////

type Chunk = {
  key: string;
  // Lignes du morceau, fins de ligne comprises (commentaires/vides d'avant inclus).
  lines: string[];
};

// Clé de premier niveau : en colonne 0, éventuellement entre guillemets.
const KEY_PATTERN = /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)'|([^\s#'"\[{?*&!:][^:]*?))\s*:(?:\s|$)/;

function keyOfLine(line: string): string | null {
  const m = KEY_PATTERN.exec(line);
  if (!m) return null;
  if (m[1] !== undefined) {
    try {
      return JSON.parse(`"${m[1]}"`) as string;
    } catch {
      return m[1];
    }
  }
  if (m[2] !== undefined) return m[2].replace(/''/g, "'");
  return (m[3] ?? '').trimEnd();
}

const isCommentOrBlank = (line: string) => /^\s*(#.*)?[\r\n]*$/.test(line);
const isIndented = (line: string) => /^[ \t]/.test(line);
// Élément de liste en colonne 0 (`- a`), continuation de la clé précédente.
const isTopListItem = (line: string) => /^-(?:\s|$)/.test(line);

function splitChunks(lines: string[]): { head: string[]; chunks: Chunk[]; tail: string[] } | null {
  const head: string[] = [];
  const chunks: Chunk[] = [];
  let pending: string[] = [];
  for (const line of lines) {
    if (isCommentOrBlank(line) && !isIndented(line)) {
      pending.push(line);
      continue;
    }
    if (/^\.\.\./.test(line)) return null;
    const key = !isIndented(line) ? keyOfLine(line) : null;
    if (key !== null) {
      if (chunks.length === 0) head.push(...pending);
      chunks.push({ key, lines: chunks.length === 0 ? [line] : [...pending, line] });
      pending = [];
      continue;
    }
    const current = chunks[chunks.length - 1];
    if (!current) return null; // contenu avant toute clé (flow, scalaire…)
    if (pending.length > 0) {
      // Commentaires/vides entre deux lignes d'une même valeur : restent avec elle.
      current.lines.push(...pending);
      pending = [];
    }
    if (isIndented(line) || isTopListItem(line)) {
      current.lines.push(line);
      continue;
    }
    // Ligne en colonne 0 non reconnue (scalaire multi-ligne nu, flow…) : repli.
    return null;
  }
  return { head, chunks, tail: pending };
}

const normalize = (v: unknown): unknown => {
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(normalize);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = normalize(x);
    return out;
  }
  return v;
};
const sameJson = (a: unknown, b: unknown) => JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));

//////// 2. reorderFrontmatterContent — point d'entrée ///////////////////////

// Place les clés demandées dans le nouvel ordre, en laissant les autres à
// leur place. Renvoie null si rien ne change.
function targetOrder(keys: string[], orderedNames: string[]): string[] | null {
  const wanted = orderedNames.filter((name, i) => keys.includes(name) && orderedNames.indexOf(name) === i);
  if (wanted.length < 2) return null;
  const slots: number[] = [];
  keys.forEach((k, i) => {
    if (wanted.includes(k)) slots.push(i);
  });
  const next = [...keys];
  slots.forEach((slot, j) => {
    const name = wanted[j];
    if (name !== undefined) next[slot] = name;
  });
  return next.every((k, i) => k === keys[i]) ? null : next;
}

export function reorderFrontmatterContent(content: string, orderedNames: string[]): string {
  const split = splitFrontmatter(content);
  if (!split.block) return content;
  const keys = Object.keys(split.data);
  const target = targetOrder(keys, orderedNames);
  if (!target) return content;

  const eol = split.eol;
  const block = split.block;
  const openEnd = block.indexOf('\n') + 1;
  const blockLines = block.slice(openEnd).split(/(?<=\n)/);
  let closeIndex = -1;
  for (let i = blockLines.length - 1; i >= 0; i--) {
    if (/^---[ \t]*(\r?\n)?$/.test(blockLines[i] ?? '')) {
      closeIndex = i;
      break;
    }
  }
  if (closeIndex < 0) return content;
  const yamlLines = blockLines.slice(0, closeIndex);
  const closing = blockLines.slice(closeIndex).join('');

  const parts = splitChunks(yamlLines);
  let next: string | null = null;
  if (parts && parts.chunks.length === keys.length && parts.chunks.every((c, i) => c.key === keys[i])) {
    const byKey = new Map(parts.chunks.map((c) => [c.key, c]));
    if (byKey.size === parts.chunks.length) {
      const lastLine = yamlLines[yamlLines.length - 1] ?? '';
      const lastHadEol = /\n$/.test(lastLine);
      const pieces = target.map((k) => byKey.get(k)?.lines.join('') ?? '');
      // Tout morceau suivi d'une autre ligne doit finir par une fin de ligne.
      for (let i = 0; i < pieces.length; i++) {
        const piece = pieces[i] ?? '';
        const isLast = i === pieces.length - 1 && parts.tail.length === 0;
        if (!isLast && !/\n$/.test(piece)) pieces[i] = piece + eol;
        if (isLast && !lastHadEol) pieces[i] = piece.replace(/\r?\n$/, '');
        if (isLast && lastHadEol && !/\n$/.test(piece)) pieces[i] = piece + eol;
      }
      next =
        
        block.slice(0, openEnd) +
        parts.head.join('') +
        pieces.join('') +
        parts.tail.join('') +
        closing +
        split.body;
    }
  }

  if (next === null) {
    // Repli : re-sérialisation (formatage non préservé).
    const data: FrontmatterData = {};
    for (const k of target) data[k] = split.data[k];
    next = replaceFrontmatterData(content, data);
  }

  // Vérification : clés dans l'ordre voulu, mêmes valeurs, même corps.
  const after = splitFrontmatter(next);
  if (!after.block || !sameJson(Object.keys(after.data), target)) return content;
  for (const k of keys) if (!sameJson(after.data[k], split.data[k])) return content;
  if (after.body !== split.body) return content;
  return next;
}

//////// 3. rewriteFrontmatterPreserving — réécrire des valeurs sans reformater //

// Sauvegarde : les dates système (`modified`, `Modifié`…) sont actualisées
// et le bloc était alors re-sérialisé par js-yaml (commentaires perdus,
// guillemets changés…). Quand le changement se limite à des VALEURS
// scalaires de clés existantes, on remplace seulement ces valeurs dans le
// texte d'origine. Sinon, repli sur replaceFrontmatterData.
export function rewriteFrontmatterPreserving(content: string, next: FrontmatterData): string {
  const split = splitFrontmatter(content);
  const fallback = () => replaceFrontmatterData(content, next);
  if (!split.block) return fallback();
  const keys = Object.keys(split.data);
  const nextKeys = Object.keys(next);
  // Clés restantes dans le même ordre relatif ; clés retirées (doublon
  // `modified`) ou ajoutées en fin (`modified`/`created` matérialisés) admises.
  const kept = nextKeys.filter((k) => keys.includes(k));
  const keptBefore = keys.filter((k) => nextKeys.includes(k));
  const added = nextKeys.filter((k) => !keys.includes(k));
  const removed = keys.filter((k) => !nextKeys.includes(k));
  if (!kept.every((k, i) => k === keptBefore[i])) return fallback();
  if (!added.every((k, i) => nextKeys[nextKeys.length - added.length + i] === k)) return fallback();
  const changed = kept.filter((k) => !sameJson(split.data[k], next[k]));
  if (changed.length === 0 && added.length === 0 && removed.length === 0) return content;
  const isScalar = (v: unknown): boolean =>
    v === null || v === undefined || ['string', 'number', 'boolean'].includes(typeof v) || v instanceof Date;
  if (!changed.every((k) => isScalar(split.data[k]) && isScalar(next[k]) && !Array.isArray(split.data[k]))) return fallback();

  const block = split.block;
  const openEnd = block.indexOf('\n') + 1;
  const blockLines = block.slice(openEnd).split(/(?<=\n)/);
  let closeIndex = -1;
  for (let i = blockLines.length - 1; i >= 0; i--) {
    if (/^---[ \t]*(\r?\n)?$/.test(blockLines[i] ?? '')) {
      closeIndex = i;
      break;
    }
  }
  if (closeIndex < 0) return fallback();
  const yamlLines = blockLines.slice(0, closeIndex);
  const parts = splitChunks(yamlLines);
  if (!parts || parts.chunks.length !== keys.length || !parts.chunks.every((c, i) => c.key === keys[i])) return fallback();
  const byKey = new Map(parts.chunks.map((c) => [c.key, c]));

  for (const k of removed) byKey.delete(k);
  const appended: string[] = [];
  for (const k of changed) {
    const chunk = byKey.get(k);
    if (!chunk) return fallback();
    // La ligne de la clé est la première ligne du morceau qui n'est ni commentaire ni vide.
    const li = chunk.lines.findIndex((l) => !(isCommentOrBlank(l) && !isIndented(l)));
    if (li < 0 || chunk.lines.length - li !== 1) return fallback(); // valeur multi-ligne : repli
    const line = chunk.lines[li] ?? '';
    const eolMatch = /(\r?\n)$/.exec(line);
    const lineEol = eolMatch ? eolMatch[1] : '';
    const bare = lineEol ? line.slice(0, -lineEol.length) : line;
    const colon = findColon(bare);
    if (colon < 0) return fallback();
    const rest = bare.slice(colon + 1);
    // Commentaire en ligne précédé d'un espace.
    const cm = /\s+#/.exec(rest);
    const valuePart = cm ? rest.slice(0, cm.index) : rest;
    const comment = cm ? rest.slice(cm.index) : '';
    const lead = /^\s*/.exec(valuePart)?.[0] || ' ';
    const oldRaw = valuePart.trim();
    if (oldRaw === '' || /^[|>]/.test(oldRaw)) return fallback();
    chunk.lines[li] = bare.slice(0, colon + 1) + lead + formatScalarLike(oldRaw, next[k]) + comment + lineEol;
  }
  const keptLines = keys.filter((k) => byKey.has(k)).map((k) => byKey.get(k)?.lines.join('') ?? '');
  // Clé ajoutée : après la dernière ligne, qui doit finir par une fin de ligne.
  if (added.length > 0 && keptLines.length + parts.tail.length > 0) {
    const all = [...parts.head, ...keptLines, ...parts.tail];
    const lastIdx = all.length - 1;
    if (lastIdx >= 0 && !/\n$/.test(all[lastIdx] ?? '')) {
      const fixed = (all[lastIdx] ?? '') + split.eol;
      if (parts.tail.length > 0) parts.tail[parts.tail.length - 1] = fixed;
      else if (keptLines.length > 0) keptLines[keptLines.length - 1] = fixed;
      else parts.head[parts.head.length - 1] = fixed;
    }
  }
  for (const k of added) appended.push(`${k}: ${formatScalarLike('', next[k])}${split.eol}`);
  if (added.some((k) => !isScalar(next[k]))) return fallback();
  const rebuilt =
    block.slice(0, openEnd) +
    parts.head.join('') +
    keptLines.join('') +
    parts.tail.join('') +
    appended.join('') +
    blockLines.slice(closeIndex).join('');
  const result = rebuilt + split.body;
  const after = splitFrontmatter(result);
  if (!after.block || !sameJson(Object.keys(after.data), nextKeys)) return fallback();
  for (const k of nextKeys) if (!sameJson(after.data[k], next[k])) return fallback();
  if (after.body !== split.body) return fallback();
  return result;
}

// Position du « : » séparateur clé/valeur (hors guillemets).
function findColon(line: string): number {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\' && quote === '"') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if ((ch === '"' || ch === "'") && i > 0) quote = ch;
    else if (ch === ':' && (i + 1 === line.length || /\s/.test(line[i + 1] ?? ''))) return i;
  }
  return -1;
}

// Écrit `value` en gardant le style de guillemets de l'ancienne valeur.
function formatScalarLike(oldRaw: string, value: unknown): string {
  const text = value instanceof Date ? value.toISOString() : value === null || value === undefined ? '' : String(value);
  const plainSafe =
    text !== '' &&
    !/^[\s]|[\s]$/.test(text) &&
    !/^[-?:,\[\]{}#&*!|>'"%@`]/.test(text) &&
    !/:\s|\s#/.test(text) &&
    !/^(true|false|null|~|yes|no|on|off)$/i.test(text) &&
    !(typeof value === 'string' && /^[-+]?[\d._]+$/.test(text) && !/^\d{4}-\d\d-\d\d/.test(text));
  if (typeof value === 'number' || typeof value === 'boolean') return text;
  if (oldRaw.startsWith("'")) return "'" + text.replace(/'/g, "''") + "'";
  if (oldRaw.startsWith('"')) return JSON.stringify(text);
  if (plainSafe) return text;
  return "'" + text.replace(/'/g, "''") + "'";
}
