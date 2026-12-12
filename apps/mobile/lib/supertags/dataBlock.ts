// ✒️ 123ECRITURE — lib/supertags/dataBlock.ts — bloc « fiche » des supertags dans le corps de la note (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Les valeurs des champs de supertags vivent dans UN BLOC en tête du corps,
// juste après le frontmatter (réservé aux informations techniques) :
//
//   ```123-fiche
//   supertags: [personnage]
//   Âge: 900
//   Faction: "[[Les Ailés]]"
//   ```
//
// Choix du format (docs/SUPERTAGS.md, docs/SMART-INTERFACES.md) : bloc de
// code délimité, langage « 123-fiche » (type « fiche » du socle
// lib/smartBlocks), contenu YAML à plat (une clé par ligne). Lisible tel quel dans
// Obsidian ou sur GitHub, une ligne par valeur → les fusions de synchro se
// font ligne par ligne, et l'analyse réutilise js-yaml (déjà là pour le
// frontmatter). Le bloc n'est reconnu QU'EN TÊTE du corps (lignes vides
// tolérées) : pas de recherche dans tout le texte, coût constant.
//
// Invariants :
//   • Lecture tolérante : YAML cassé → bloc ignoré (data vide), jamais
//     d'exception ; le texte reste intact.
//   • Écriture : seul le bloc est remplacé ; frontmatter brut et reste du
//     corps conservés à l'octet près. Bloc vide → bloc supprimé.
//   • Priorité : bloc > frontmatter (mergeFieldData) ; le frontmatter
//     reste lu en repli pour les anciennes notes.
//
//////////////////////////////////////////////////////////////////////////////

import { dump, load } from 'js-yaml';

import { leadingSmartBlock, registerSmartBlockType, serializeSmartBlock } from '../smartBlocks/smartBlocks';
import { applyTemplateToBody, type TemplateLink } from './templates';
import { joinFrontmatter, replaceFrontmatterData, splitFrontmatter, type FrontmatterData } from '../properties/frontmatter';

// Type d'interface intelligente (lib/smartBlocks) : bloc ```123-fiche.
export const DATA_BLOCK_TYPE = 'fiche';
// Clé du bloc qui porte les supertags ajoutés depuis l'appli.
export const DATA_BLOCK_TAGS_KEY = 'supertags';
// Clé du bloc qui lie la note à ses gabarits : [{ id, version }].
export const DATA_BLOCK_TEMPLATES_KEY = 'gabarits';

function templateLinks(value: unknown): TemplateLink[] {
  const out: TemplateLink[] = [];
  for (const v of Array.isArray(value) ? value : value ? [value] : []) {
    if (typeof v === 'string' && v) out.push({ id: v, version: 1 });
    else if (v && typeof v === 'object' && typeof (v as TemplateLink).id === 'string') {
      const ver = Number((v as TemplateLink).version);
      out.push({ id: (v as TemplateLink).id, version: Number.isFinite(ver) && ver > 0 ? ver : 1 });
    }
  }
  return out;
}


export type DataBlock = {
  // Valeurs des champs (sans la clé supertags).
  data: FrontmatterData;
  // Supertags déclarés dans le bloc.
  tags: string[];
  // Liens vers les gabarits d'origine (clé « gabarits », smart templates).
  templates: TemplateLink[];
  // Texte brut du bloc dans le corps ('' si absent) : body === raw + rest.
  raw: string;
  rest: string;
};

function tagList(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\s,]+/) : [];
  return list.map((v) => String(v ?? '').trim().replace(/^#/, '')).filter(Boolean);
}

// Bloc en tête d'un CORPS (sans frontmatter).
export function parseDataBlock(body: string): DataBlock {
  const none: DataBlock = { data: {}, tags: [], templates: [], raw: '', rest: body };
  const m = leadingSmartBlock(body, DATA_BLOCK_TYPE);
  if (!m) return none;
  const { raw, rest } = m;
  let parsed: unknown;
  try {
    parsed = m.content.trim() === '' ? {} : load(m.content);
  } catch {
    return { data: {}, tags: [], templates: [], raw, rest };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed instanceof Date) return { data: {}, tags: [], templates: [], raw, rest };
  const data: FrontmatterData = {};
  let tags: string[] = [];
  let templates: TemplateLink[] = [];
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (k.toLowerCase() === DATA_BLOCK_TAGS_KEY) tags = tagList(v);
    else if (k.toLowerCase() === DATA_BLOCK_TEMPLATES_KEY) templates = templateLinks(v);
    else data[k] = v;
  }
  return { data, tags, templates, raw, rest };
}

// Bloc d'une NOTE complète.
export function dataBlockOf(content: string): DataBlock {
  return parseDataBlock(splitFrontmatter(content).body);
}

export function serializeDataBlock(data: FrontmatterData, tags: readonly string[], eol: '\n' | '\r\n' = '\n', templates: readonly TemplateLink[] = []): string {
  const obj: Record<string, unknown> = {};
  if (tags.length > 0) obj[DATA_BLOCK_TAGS_KEY] = [...tags];
  if (templates.length > 0) obj[DATA_BLOCK_TEMPLATES_KEY] = templates.map((t) => ({ id: t.id, version: t.version }));
  for (const [k, v] of Object.entries(data)) if (v !== undefined) obj[k] = v;
  if (Object.keys(obj).length === 0) return '';
  return serializeSmartBlock(DATA_BLOCK_TYPE, dump(obj, { lineWidth: -1, flowLevel: 1 }).trimEnd(), eol);
}

// Remplace (ou crée, ou supprime si vide) le bloc d'une note.
// « templates » absent = liens actuels conservés.
export function replaceDataBlock(content: string, data: FrontmatterData, tags: readonly string[], templates?: readonly TemplateLink[]): string {
  const split = splitFrontmatter(content);
  const { block, eol, bom } = split;
  const body = block ? split.body : split.body.slice(bom.length);
  const current = parseDataBlock(body);
  const text = serializeDataBlock(data, tags, eol, templates ?? current.templates);
  const rest = current.raw ? current.rest : body.replace(/^(?:[ \t]*\r?\n)+/, '');
  const newBody = text ? (rest ? text + eol + rest : text) : rest;
  return block ? joinFrontmatter(block, newBody) : bom + newBody;
}

// Données vues par les supertags : frontmatter en repli, bloc prioritaire
// (comparaison des clés sans casse, comme fieldKeyIn).
export function mergeFieldData(frontmatter: FrontmatterData, block: FrontmatterData): FrontmatterData {
  const out: FrontmatterData = {};
  const blockKeys = new Set(Object.keys(block).map((k) => k.toLowerCase()));
  for (const [k, v] of Object.entries(frontmatter)) if (!blockKeys.has(k.toLowerCase())) out[k] = v;
  for (const [k, v] of Object.entries(block)) out[k] = v;
  return out;
}

// Clés techniques du frontmatter : jamais déplacées dans le bloc.
const TECHNICAL_KEYS = new Set([
  'tags', 'tag', 'aliases', 'alias', 'cssclasses', 'cssclass', 'created', 'modified', 'updated', 'date created', 'date modified',
  'publish', 'permalink', 'id', 'uid', 'banner', 'cover', 'image', '_formules', 'ailock', 'type',
]);
export function isTechnicalKey(key: string): boolean {
  const k = key.toLowerCase();
  return TECHNICAL_KEYS.has(k) || k.startsWith('_') || k.startsWith('123');
}

// Écriture depuis le panneau Propriétés : « next » est la vue fusionnée
// modifiée. Les clés changées vont dans le bloc (et quittent le frontmatter),
// les supertags ajoutés à « tags » vont dans la clé supertags du bloc,
// « _formules » et les autres clés techniques restent au frontmatter.
export function applyFieldDataChange(content: string, before: FrontmatterData, next: FrontmatterData): string {
  const split = splitFrontmatter(content);
  const fm: FrontmatterData = { ...split.data };
  const cur = parseDataBlock(split.block ? split.body : split.body.slice(split.bom.length));
  const blockData: FrontmatterData = { ...cur.data };
  const tags = [...cur.tags];
  let fmChanged = false;
  const lower = (k: string) => k.toLowerCase();
  const dropFrom = (obj: FrontmatterData, key: string) => {
    let hit = false;
    for (const k of Object.keys(obj)) if (lower(k) === lower(key)) { delete obj[k]; hit = true; }
    return hit;
  };
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  for (const [k, v] of Object.entries(next)) {
    if (same(before[k], v)) continue;
    if (TAG_KEY.test(k)) {
      const had = new Set(tagList(before[k]).map(lower));
      for (const t of tagList(v)) if (!had.has(lower(t)) && !tags.some((x) => lower(x) === lower(t))) tags.push(t);
      continue;
    }
    if (isTechnicalKey(k)) { fm[k] = v; fmChanged = true; continue; }
    if (dropFrom(fm, k)) fmChanged = true;
    dropFrom(blockData, k);
    blockData[k] = v;
  }
  for (const k of Object.keys(before)) {
    if (k in next) continue;
    if (isTechnicalKey(k)) { if (dropFrom(fm, k)) fmChanged = true; continue; }
    if (dropFrom(fm, k)) fmChanged = true;
    dropFrom(blockData, k);
  }
  let out = content;
  if (fmChanged) out = replaceFrontmatterData(out, fm);
  return replaceDataBlock(out, blockData, tags);
}
const TAG_KEY = /^tags?$/i;


// Migration EXPLICITE : déplace dans le bloc les clés du frontmatter qui
// sont des champs de supertags (noms comparés sans casse), sans jamais
// toucher aux clés techniques. Renvoie null si rien à déplacer.
export function migrateFieldsToBlock(content: string, fieldNames: ReadonlySet<string>): { content: string; moved: string[] } | null {
  const split = splitFrontmatter(content);
  if (!split.block) return null;
  const moved = Object.keys(split.data).filter((k) => fieldNames.has(k.toLowerCase()) && !isTechnicalKey(k));
  if (moved.length === 0) return null;
  const fm: FrontmatterData = {};
  const add: FrontmatterData = {};
  for (const [k, v] of Object.entries(split.data)) (moved.includes(k) ? add : fm)[k] = v;
  const cur = parseDataBlock(split.body);
  // Une valeur déjà dans le bloc gagne (elle est la plus récente).
  const blockData = mergeFieldData(add, cur.data);
  const withFm = replaceFrontmatterData(content, fm);
  return { content: replaceDataBlock(withFm, blockData, cur.tags), moved };
}

// Enregistrement dans le registre des interfaces intelligentes : pas de
// mise à jour automatique (les valeurs ne changent que par saisie).
registerSmartBlockType<{ data: FrontmatterData; tags: string[] }>({
  type: DATA_BLOCK_TYPE,
  label: 'Fiche (supertags)',
  placement: 'head',
  parse: (content) => {
    const b = parseDataBlock(serializeSmartBlock(DATA_BLOCK_TYPE, content || ' '));
    return { data: b.data, tags: b.tags };
  },
  serialize: ({ data, tags }) => {
    const text = serializeDataBlock(data, tags);
    const m = leadingSmartBlock(text, DATA_BLOCK_TYPE);
    return m ? m.content : '';
  },
});

// Ajout d'un supertag avec (ou sans) gabarit : valeurs dans la fiche, lien
// vers le gabarit dans « gabarits », squelette ajouté au corps sans jamais
// rien effacer (lib/supertags/templates → applyTemplateToBody).
export function applySupertagWithTemplate(
  content: string,
  before: FrontmatterData,
  next: FrontmatterData,
  template: { id: string; version: number; body: string } | null,
): string {
  const withData = applyFieldDataChange(content, before, next);
  if (!template) return withData;
  const split = splitFrontmatter(withData);
  const body = split.block ? split.body : split.body.slice(split.bom.length);
  const cur = parseDataBlock(body);
  const links = cur.templates.filter((t) => t.id !== template.id).concat({ id: template.id, version: template.version });
  const linked = replaceDataBlock(withData, cur.data, cur.tags, links);
  const s2 = splitFrontmatter(linked);
  const b2 = s2.block ? s2.body : s2.body.slice(s2.bom.length);
  const c2 = parseDataBlock(b2);
  const rest = applyTemplateToBody(c2.rest, template.body);
  // Une ligne vide entre la fiche et le texte (lisibilité hors appli).
  const sep = rest && !/\n[ \t]*\r?\n$/.test(c2.raw) ? s2.eol : '';
  const newBody = c2.raw + sep + rest;
  return s2.block ? joinFrontmatter(s2.block, newBody) : s2.bom + newBody;
}
