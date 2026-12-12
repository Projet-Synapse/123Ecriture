// ✒️ 123ECRITURE — lib/smartBlocks/rendu.ts — rendu Markdown lisible sous les blocs intelligents (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Pour les types dont le contenu est CALCULÉ (requête, sommaire…), l'appli
// écrit sous le bloc une version Markdown simple, lisible hors de l'appli
// (Obsidian, export, GitHub) :
//
//   <!-- 123-rendu:debut -->
//   - [Chapitre 1](#chapitre-1)
//   <!-- 123-rendu:fin empreinte=9f2c41ab -->
//
// L'EMPREINTE est celle du dernier rendu écrit par l'appli. Si le texte
// entre les marqueurs ne correspond plus à l'empreinte, il a été RETOUCHÉ
// à la main : refreshRendus ne l'écrase pas et le signale (l'interface
// propose Voir les différences / Remplacer / Garder mes retouches).
// « Garder » pose le drapeau « fige » sur le marqueur de fin : le rendu
// n'est plus mis à jour tant qu'on ne le régénère pas explicitement.
//
// Appelé sur événement (sauvegarde après pause, renommage, bouton ⟳,
// export), JAMAIS à chaque frappe ; renvoie null si rien ne change.
//
//////////////////////////////////////////////////////////////////////////////

import { findSmartBlocks, smartBlockType, type SmartBlockContext } from './smartBlocks';

export const RENDU_START = '<!-- 123-rendu:debut -->';
const END_RE = /^<!-- 123-rendu:fin((?:\s+[a-z]+(?:=[0-9a-f]+)?)*)\s*-->[ \t]*$/m;

// FNV-1a 32 bits, texte normalisé (fins de ligne, espaces de bord).
export function fingerprint(text: string): string {
  const norm = text.replace(/\r\n/g, '\n').trim();
  let h = 0x811c9dc5;
  for (let i = 0; i < norm.length; i++) {
    h ^= norm.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export type RenduMatch = { start: number; end: number; body: string; recorded: string | null; frozen: boolean };

// Rendu placé JUSTE après un bloc (lignes vides tolérées) — position
// « after » = fin du bloc dans « text ».
export function renduAfter(text: string, after: number): RenduMatch | null {
  const lead = /^(?:[ \t]*\r?\n)*/.exec(text.slice(after))?.[0] ?? '';
  const start = after + lead.length;
  if (!text.startsWith(RENDU_START, start)) return null;
  const rest = text.slice(start + RENDU_START.length);
  const m = END_RE.exec(rest);
  if (!m || m.index === undefined) return null;
  const body = rest.slice(0, m.index).replace(/^\r?\n/, '').replace(/\r?\n$/, '');
  const flags = m[1] ?? '';
  const fp = /empreinte=([0-9a-f]+)/.exec(flags);
  let end = start + RENDU_START.length + m.index + m[0].length;
  if (text[end] === '\r') end++;
  if (text[end] === '\n') end++;
  return { start, end, body, recorded: fp ? fp[1] : null, frozen: /\bfige\b/.test(flags) };
}

export function serializeRendu(markdown: string, opts: { frozen?: boolean } = {}): string {
  const body = markdown.replace(/\s+$/, '');
  return RENDU_START + '\n' + body + '\n<!-- 123-rendu:fin ' + (opts.frozen ? 'fige ' : '') + 'empreinte=' + fingerprint(body) + ' -->\n';
}

export function isEdited(r: RenduMatch): boolean {
  return r.recorded !== null && fingerprint(r.body) !== r.recorded;
}

export type RenduReport = { type: string; blockStart: number; state: 'edited' | 'frozen' };
export type RefreshOptions = {
  // Blocs (position de début) dont le rendu retouché ou figé doit être
  // REMPLACÉ (choix explicite « Remplacer » / ⟳).
  force?: ReadonlySet<number> | 'all';
  // Blocs dont on GARDE les retouches : le rendu est marqué figé.
  keep?: ReadonlySet<number>;
};

// Met à jour les rendus des blocs dont le type sait se rendre (render).
export function refreshRendus(text: string, ctx: SmartBlockContext, opts: RefreshOptions = {}): { text: string | null; reports: RenduReport[] } {
  const reports: RenduReport[] = [];
  let out = '';
  let last = 0;
  let changed = false;
  const forced = (at: number) => opts.force === 'all' || (opts.force instanceof Set && opts.force.has(at));
  for (const b of findSmartBlocks(text)) {
    const def = smartBlockType(b.type);
    if (!def?.render) continue;
    const existing = renduAfter(text, b.end);
    if (existing && opts.keep?.has(b.start)) {
      const frozenText = serializeRendu(existing.body, { frozen: true });
      if (text.slice(existing.start, existing.end) !== frozenText) {
        out += text.slice(last, existing.start) + frozenText;
        last = existing.end;
        changed = true;
      }
      continue;
    }
    if (existing && !forced(b.start)) {
      if (existing.frozen) { reports.push({ type: b.type, blockStart: b.start, state: 'frozen' }); continue; }
      if (isEdited(existing)) { reports.push({ type: b.type, blockStart: b.start, state: 'edited' }); continue; }
    }
    const md = def.render(def.parse(b.content), ctx);
    const next = serializeRendu(md);
    if (existing) {
      if (text.slice(existing.start, existing.end) === next) continue;
      out += text.slice(last, existing.start) + next;
      last = existing.end;
    } else {
      out += text.slice(last, b.end) + next;
      last = b.end;
    }
    changed = true;
  }
  return { text: changed ? out + text.slice(last) : null, reports };
}
