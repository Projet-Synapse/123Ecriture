// ✒️ 123ECRITURE — lib/supertags/propagation.ts — smart templates : propager la structure d'un gabarit (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Une note liée à un gabarit (fiche → gabarits: [{id, version}]) reçoit la
// structure de la version courante : sections manquantes AJOUTÉES à leur
// place, sections existantes REMISES dans l'ordre du gabarit (avec tout leur
// contenu et les sections personnelles qui les suivent). Jamais de
// suppression ni de modification du texte de l'autrice : une vérification
// finale compare les lignes avant/après et refuse tout plan qui perdrait
// une ligne. Cas ambigus (titre en double dans la note…) → conflit signalé,
// seules les sections manquantes sont ajoutées à la fin.
//
//////////////////////////////////////////////////////////////////////////////

import { replaceDataBlock, parseDataBlock } from './dataBlock';
import { joinFrontmatter, splitFrontmatter } from '../properties/frontmatter';

const HEADING = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/;
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();

type Section = { key: string | null; text: string };

function split(text: string): Section[] {
  const out: Section[] = [{ key: null, text: '' }];
  let fence = false;
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const m = fence ? null : HEADING.exec(line);
    if (m) out.push({ key: fold(m[2]), text: line });
    else out[out.length - 1].text += (out[out.length - 1].text === '' && out.length > 1 ? '\n' : out[out.length - 1].text === '' ? '' : '\n') + line;
  }
  return out;
}

function lines(text: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of text.split('\n')) if (l.trim()) m.set(l, (m.get(l) ?? 0) + 1);
  return m;
}

export function keepsAllLines(before: string, after: string): boolean {
  const a = lines(after);
  for (const [l, n] of lines(before)) if ((a.get(l) ?? 0) < n) return false;
  return true;
}

export type PropagationPlan = { body: string; added: string[]; moved: string[]; conflicts: string[] };

// Corps (sans fiche) → corps propagé.
export function propagateBody(body: string, templateBody: string): PropagationPlan {
  const tpl = split(templateBody.replace(/\s+$/, '')).filter((s) => s.key !== null);
  const order = tpl.map((s) => s.key as string);
  const known = new Set(order);
  const secs = split(body.replace(/\s+$/, ''));
  const conflicts: string[] = [];
  const seen = new Map<string, number>();
  for (const s of secs) if (s.key && known.has(s.key)) seen.set(s.key, (seen.get(s.key) ?? 0) + 1);
  for (const [k, n] of seen) if (n > 1) conflicts.push('Titre en double : « ' + (secs.find((s) => s.key === k)?.text.split('\n')[0].replace(/^#+\s*/, '') ?? k) + ' »');
  const missing = tpl.filter((s) => !seen.has(s.key as string));
  const added = missing.map((s) => s.text.split('\n')[0].replace(/^#+\s*/, ''));
  const trimmed = body.replace(/\s+$/, '');
  if (conflicts.length > 0) {
    const out = missing.length ? trimmed + '\n\n' + missing.map((s) => s.text.replace(/\s+$/, '')).join('\n\n') + '\n' : body;
    return { body: out, added, moved: [], conflicts };
  }
  // Groupes : section connue + sections personnelles qui la suivent.
  const head: Section[] = [];
  const groups = new Map<string, Section[]>();
  let cur: Section[] = head;
  for (const s of secs) {
    if (s.key && known.has(s.key)) { cur = [s]; groups.set(s.key, cur); }
    else cur.push(s);
  }
  const before = secs.filter((s) => s.key && known.has(s.key)).map((s) => s.key as string);
  const after = order.filter((k) => groups.has(k));
  const moved = after.filter((k, i) => before[i] !== k).map((k) => (groups.get(k)?.[0].text ?? k).split('\n')[0].replace(/^#+\s*/, ''));
  const parts: string[] = head.map((s) => s.text).filter((t, i) => i > 0 || t.trim() !== '');
  for (const s of tpl) {
    const g = groups.get(s.key as string);
    if (g) parts.push(...g.map((x) => x.text.replace(/\s+$/, '')));
    else parts.push(s.text.replace(/\s+$/, ''));
  }
  const out = parts.map((p) => p.replace(/\s+$/, '')).filter((p, i) => p !== '' || i === 0).join('\n\n') + '\n';
  if (!keepsAllLines(body, out)) {
    return { body: missing.length ? trimmed + '\n\n' + missing.map((s) => s.text.replace(/\s+$/, '')).join('\n\n') + '\n' : body, added, moved: [], conflicts: ['Réorganisation refusée : elle aurait perdu du texte'] };
  }
  return { body: moved.length === 0 && added.length === 0 ? body : out, added, moved, conflicts };
}

export type NotePropagation = PropagationPlan & { content: string; changed: boolean; linkedVersion: number };

// Note complète → plan (contenu propagé + lien mis à la version courante).
export function propagateNote(content: string, template: { id: string; version: number; body: string }): NotePropagation | null {
  const s = splitFrontmatter(content);
  const body = s.block ? s.body : s.body.slice(s.bom.length);
  const fiche = parseDataBlock(body);
  const link = fiche.templates.find((t) => t.id === template.id);
  if (!link) return null;
  const plan = propagateBody(fiche.rest, template.body);
  const newBody = fiche.raw + plan.body;
  let next = s.block ? joinFrontmatter(s.block, newBody) : s.bom + newBody;
  if (link.version !== template.version) {
    next = replaceDataBlock(next, fiche.data, fiche.tags, fiche.templates.map((t) => (t.id === template.id ? { id: t.id, version: template.version } : t)));
  }
  return { ...plan, content: next, changed: next !== content, linkedVersion: link.version };
}
