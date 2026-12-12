// ✒️ 123ECRITURE — lib/supertags/templates.ts — gabarits multiples des supertags (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Un supertag peut porter plusieurs gabarits (squelette de texte : titres,
// sections). Choisi à l'ajout du supertag ou à la création d'une note
// depuis la section Supertags. Les valeurs par défaut des champs vont dans
// la fiche (lib/supertags/dataBlock), et le LIEN note → gabarit y est
// toujours écrit (clé « gabarit » : id + version) — base des « smart
// templates » (propagation de structure, docs/SMART-INTERFACES.md).
//
// Invariant : appliquer un gabarit n'efface JAMAIS de texte. Corps vide →
// squelette complet ; sinon seules les sections (titres) absentes sont
// ajoutées à la fin.
//
//////////////////////////////////////////////////////////////////////////////

import { findSupertag, type Supertag, type SupertagsFile } from './supertags';

export type SupertagTemplate = { id: string; name: string; body: string; version: number };
export type TemplateLink = { id: string; version: number };

export function normalizeTemplates(raw: unknown): SupertagTemplate[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: SupertagTemplate[] = [];
  const seen = new Set<string>();
  for (const t of raw) {
    if (!t || typeof t !== 'object') continue;
    const o = t as Record<string, unknown>;
    if (typeof o.id !== 'string' || !o.id || seen.has(o.id)) continue;
    seen.add(o.id);
    out.push({
      id: o.id,
      name: typeof o.name === 'string' && o.name.trim() ? o.name.trim() : 'Gabarit',
      body: typeof o.body === 'string' ? o.body : '',
      version: typeof o.version === 'number' && o.version > 0 ? Math.floor(o.version) : 1,
    });
  }
  return out.length > 0 ? out : undefined;
}

// Gabarits proposés pour un supertag : les siens puis ceux de ses ancêtres.
export function templatesForTag(supertags: readonly Supertag[], id: string): { tag: Supertag; template: SupertagTemplate }[] {
  const out: { tag: Supertag; template: SupertagTemplate }[] = [];
  const seen = new Set<string>();
  let cur = findSupertag(supertags, id);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    for (const template of cur.templates ?? []) out.push({ tag: cur, template });
    cur = findSupertag(supertags, cur.extends);
  }
  return out;
}

export function findTemplate(supertags: readonly Supertag[], templateId: string): SupertagTemplate | undefined {
  for (const t of supertags) for (const tpl of t.templates ?? []) if (tpl.id === templateId) return tpl;
  return undefined;
}

export function setTemplates(file: SupertagsFile, tagId: string, templates: SupertagTemplate[], now: string): SupertagsFile {
  return {
    ...file,
    supertags: file.supertags.map((t) => {
      if (t.id !== tagId) return t;
      const next: Supertag = { ...t, updatedAt: now };
      if (templates.length > 0) next.templates = templates;
      else delete next.templates;
      return next;
    }),
  };
}

// Patch d'un gabarit : la version augmente quand le squelette change.
export function patchTemplate(list: readonly SupertagTemplate[], id: string, patch: Partial<Pick<SupertagTemplate, 'name' | 'body'>>): SupertagTemplate[] {
  return list.map((t) => {
    if (t.id !== id) return t;
    const next = { ...t, ...patch };
    if (patch.body !== undefined && patch.body !== t.body) next.version = t.version + 1;
    return next;
  });
}

const HEADING = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/;
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();

export function headingsOf(text: string): string[] {
  const out: string[] = [];
  let fence = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;
    const m = HEADING.exec(line);
    if (m) out.push(fold(m[2]));
  }
  return out;
}

// Sections du gabarit (titre + texte jusqu'au titre suivant).
function sectionsOf(text: string): { title: string | null; text: string }[] {
  const lines = text.split(/\r?\n/);
  const out: { title: string | null; text: string[] }[] = [{ title: null, text: [] }];
  for (const line of lines) {
    const m = HEADING.exec(line);
    if (m) out.push({ title: fold(m[2]), text: [line] });
    else out[out.length - 1].text.push(line);
  }
  return out.map((s) => ({ title: s.title, text: s.text.join('\n') }));
}

// Corps (sans fiche) après application d'un gabarit : jamais de suppression.
export function applyTemplateToBody(rest: string, templateBody: string): string {
  const tpl = templateBody.replace(/\s+$/, '');
  if (!tpl) return rest;
  if (rest.trim() === '') return tpl + '\n';
  const have = new Set(headingsOf(rest));
  const missing = sectionsOf(tpl).filter((s) => s.title !== null && !have.has(s.title)).map((s) => s.text.replace(/\s+$/, ''));
  if (missing.length === 0) return rest;
  return rest.replace(/\s+$/, '') + '\n\n' + missing.join('\n\n') + '\n';
}
