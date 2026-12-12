// ✒️ 123ECRITURE — lib/supertags/supertags.ts — modèle des supertags (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Un SUPERTAG est un tag (`#personnage`) qui porte un MODÈLE de champs
// typés (Âge : nombre, Espèce : choix, Faction : lien…), inspiré de Tana.
// Quand une note porte le tag (propriété `tags` du frontmatter OU `#tag`
// dans le texte), ses champs apparaissent dans le panneau Propriétés.
//
// Où c'est rangé : `.123ecriture/supertags.json` (caché, synchronisé, voir
// lib/sync/syncRules.ts) — { version: 1, supertags: [...] }. Les VALEURS
// restent dans le frontmatter de chaque note, sous le nom du champ (clé
// YAML simple, lisible par Obsidian) ; une formule va dans `_formules`
// (moteur des propriétés dynamiques, lib/properties/formulas).
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN), testé dans supertags.test.ts.
//   • Lecture TOLÉRANTE : un fichier illisible ou partiel ne lève jamais ;
//     les entrées invalides sont ignorées (pas supprimées du disque tant
//     que l'utilisatrice ne modifie rien).
//   • Héritage : `extends` = id du supertag parent. Un cycle (venu d'une
//     fusion de synchro, par ex.) est COUPÉ à la lecture : la résolution
//     s'arrête au premier supertag déjà vu ; l'interface refuse d'en créer
//     (wouldCreateCycle).
//   • Comparaison des noms de tags insensible à la casse et au `#`, comme
//     l'index des liens (lib/graph/graphFacets.ts).
//   • Aucune fonction ici n'écrit une note : les helpers de frontmatter
//     rendent un NOUVEL objet, l'appelant décide d'écrire (et seulement
//     sur action explicite de l'utilisatrice).
//
// SOMMAIRE :
//   1. Types et constantes
//   2. Lecture tolérante / écriture du fichier
//   3. Héritage : ancêtres, cycles, champs résolus
//   4. Détection dans une note (tags du frontmatter et du texte)
//   5. Champs ↔ propriétés (type d'éditeur, valeurs par défaut)
//   6. Frontmatter : poser une valeur, appliquer un supertag
//   7. Édition du modèle (créer, modifier, supprimer)
//
//////////////////////////////////////////////////////////////////////////////

import { extractNoteFacets } from '../graph/graphFacets';
import { normalizeTemplates, type SupertagTemplate } from './templates';
import { setFormula, tryEvaluate, FORMULAS_KEY } from '../properties/formulas/dynamicProperties';
import type { FormulaContext } from '../properties/formulas/expression';

//////// 1. Types et constantes ///////////////////////////////////////////////

export const SUPERTAGS_PATH = '.123ecriture/supertags.json';
export const SUPERTAGS_VERSION = 1;

export type SupertagFieldType = 'text' | 'number' | 'date' | 'flexdate' | 'checkbox' | 'choice' | 'list' | 'link' | 'formula';

export const FIELD_TYPES: SupertagFieldType[] = ['text', 'number', 'date', 'flexdate', 'checkbox', 'choice', 'list', 'link', 'formula'];

export const FIELD_TYPE_LABELS: Record<SupertagFieldType, string> = {
  text: 'Texte',
  number: 'Nombre',
  date: 'Date',
  flexdate: 'Date souple',
  checkbox: 'Case à cocher',
  choice: 'Choix',
  list: 'Liste',
  link: 'Lien vers une note',
  formula: 'Formule',
};

export const FIELD_TYPE_ICONS: Record<SupertagFieldType, string> = {
  text: '≡',
  number: '#',
  date: '📅',
  flexdate: '⏳',
  checkbox: '☑',
  choice: '🔘',
  list: '☰',
  link: '🔗',
  formula: 'ƒ',
};

export type SupertagField = {
  id: string;
  // Nom du champ = clé YAML écrite dans la note.
  name: string;
  type: SupertagFieldType;
  // Choix : liste d'options.
  options?: string[];
  // Valeur par défaut (écrite seulement à l'ajout explicite du supertag).
  default?: string | number | boolean | string[];
  // Formule (type 'formula') : même syntaxe que les propriétés dynamiques.
  formula?: string;
  // Lien (type 'link') : nom de la relation inverse affichée sur la note
  // cible (ex. « Membres » pour « Faction »), calculée (lib/supertags/relations).
  inverse?: string;
  // Cohérence (lib/supertags/coherence) : champ obligatoire ; pour un lien,
  // nom du supertag attendu sur la note visée.
  required?: boolean;
  expects?: string;
};

// RÔLES d'un supertag (cumulables) : ce que l'app fait des notes qui le
// portent en plus des champs. Chaque rôle associe des CHAMPS existants (par
// id de champ, hérités compris) à un usage. Absent = aucun rôle (fichiers
// d'avant les rôles). Un rôle inconnu (version plus récente de l'app) est
// conservé tel quel à la lecture.
//   • chronological : la note apparaît dans la Frise (start obligatoire
//     pour apparaître, end facultatif → période) ;
//   • cartographic : les notes apparaissent sur la Cartographie (couleur du
//     supertag) ; position = épingle dans .123ecriture/maps.json, jamais
//     dans le frontmatter (configuration vide aujourd'hui : {}).
export type ChronoRoleConfig = { start?: string; end?: string };
export type CartoRoleConfig = { place?: string };
export type RoleConfig = { [key: string]: string | undefined };
export type SupertagRoles = { chronological?: ChronoRoleConfig; cartographic?: CartoRoleConfig; [role: string]: RoleConfig | undefined };
export type SupertagRoleId = 'chronological' | 'cartographic';
export const ROLE_LABELS: Record<SupertagRoleId, { icon: string; label: string; available: boolean }> = {
  chronological: { icon: '⏳', label: 'Chronologique', available: true },
  cartographic: { icon: '🗺️', label: 'Cartographique', available: true },
};

export type Supertag = {
  id: string;
  // Nom du tag, sans `#` (affiché tel qu'écrit, comparé sans casse).
  name: string;
  extends?: string;
  color?: string;
  icon?: string;
  fields: SupertagField[];
  roles?: SupertagRoles;
  // Gabarits de note (lib/supertags/templates).
  templates?: SupertagTemplate[];
  // Dossier conseillé (lib/supertags/placement) : l'appli PROPOSE d'y
  // ranger les notes du supertag, sans jamais déplacer seule.
  folder?: string;
  // Guide pour l'Assistant (lib/supertags/guide) : consignes jointes au
  // prompt quand une note de ce supertag est la note courante.
  guide?: string;
  updatedAt?: string;
};

export type SupertagsFile = { version: number; supertags: Supertag[] };

export const EMPTY_SUPERTAGS: SupertagsFile = { version: SUPERTAGS_VERSION, supertags: [] };

// Palette discrète proposée dans l'interface (couleur facultative).
export const SUPERTAG_COLORS = ['#7c6cf0', '#3b82f6', '#0ea5a4', '#22a06b', '#d97706', '#e5484d', '#d6409f', '#6b7280'];

// Caractères d'un tag (même règle que les tags du texte de l'index).
const TAG_NAME = /^[\p{L}\p{N}_\-/]+$/u;

export function foldTag(raw: string): string {
  return raw.trim().replace(/^#+/, '').trim().toLowerCase();
}

export function isValidTagName(raw: string): boolean {
  const name = raw.trim().replace(/^#+/, '');
  return name.length > 0 && name.length <= 80 && TAG_NAME.test(name) && !/^\d+$/.test(name);
}

//////// 2. Lecture tolérante / écriture du fichier ///////////////////////////

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function normalizeDefault(v: unknown): SupertagField['default'] {
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (Array.isArray(v)) return v.map((x) => String(x));
  return undefined;
}

function normalizeField(raw: unknown): SupertagField | null {
  if (!isObj(raw)) return null;
  const id = typeof raw.id === 'string' && raw.id ? raw.id : null;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!id || !name) return null;
  const type = (FIELD_TYPES as string[]).includes(raw.type as string) ? (raw.type as SupertagFieldType) : 'text';
  const field: SupertagField = { id, name, type };
  if (Array.isArray(raw.options)) {
    const options = raw.options.map((o) => String(o).trim()).filter(Boolean);
    if (options.length > 0) field.options = options;
  }
  const def = normalizeDefault(raw.default);
  if (def !== undefined) field.default = def;
  if (typeof raw.formula === 'string' && raw.formula.trim()) field.formula = raw.formula;
  if (type === 'link' && typeof raw.inverse === 'string' && raw.inverse.trim()) field.inverse = raw.inverse.trim();
  if (raw.required === true) field.required = true;
  if (type === 'link' && typeof raw.expects === 'string' && raw.expects.trim()) field.expects = raw.expects.trim().replace(/^#+/, '');
  return field;
}

// Rôles : objet { rôle: { clé: id de champ } } ; seules les valeurs texte
// sont gardées. Un rôle sans configuration reste ACTIF (objet vide).
function normalizeRoles(raw: unknown): SupertagRoles | undefined {
  if (!isObj(raw)) return undefined;
  const out: SupertagRoles = {};
  let any = false;
  for (const [role, cfg] of Object.entries(raw)) {
    if (!isObj(cfg)) continue;
    const clean: RoleConfig = {};
    for (const [k, v] of Object.entries(cfg)) if (typeof v === 'string' && v) clean[k] = v;
    out[role] = clean;
    any = true;
  }
  return any ? out : undefined;
}

function normalizeSupertag(raw: unknown): Supertag | null {
  if (!isObj(raw)) return null;
  const id = typeof raw.id === 'string' && raw.id ? raw.id : null;
  const name = typeof raw.name === 'string' ? raw.name.trim().replace(/^#+/, '') : '';
  if (!id || !name) return null;
  const seen = new Set<string>();
  const fields: SupertagField[] = [];
  for (const f of Array.isArray(raw.fields) ? raw.fields : []) {
    const field = normalizeField(f);
    if (!field || seen.has(field.id)) continue;
    seen.add(field.id);
    fields.push(field);
  }
  const tag: Supertag = { id, name, fields };
  if (typeof raw.extends === 'string' && raw.extends && raw.extends !== id) tag.extends = raw.extends;
  if (typeof raw.color === 'string' && raw.color.trim()) tag.color = raw.color.trim();
  if (typeof raw.icon === 'string' && raw.icon.trim()) tag.icon = raw.icon.trim();
  if (typeof raw.folder === 'string' && normalizeFolder(raw.folder)) tag.folder = normalizeFolder(raw.folder);
  if (typeof raw.guide === 'string' && raw.guide.trim()) tag.guide = raw.guide.trim().slice(0, GUIDE_MAX_CHARS);
  const roles = normalizeRoles(raw.roles);
  if (roles) tag.roles = roles;
  const templates = normalizeTemplates(raw.templates);
  if (templates) tag.templates = templates;
  if (typeof raw.updatedAt === 'string') tag.updatedAt = raw.updatedAt;
  return tag;
}

// Valeur JSON quelconque → fichier normalisé (jamais d'exception).
export function normalizeSupertagsFile(value: unknown): SupertagsFile {
  const list = isObj(value) && Array.isArray(value.supertags) ? value.supertags : Array.isArray(value) ? value : [];
  const seen = new Set<string>();
  const supertags: Supertag[] = [];
  for (const raw of list) {
    const tag = normalizeSupertag(raw);
    if (!tag || seen.has(tag.id)) continue;
    seen.add(tag.id);
    supertags.push(tag);
  }
  // Parent inconnu (supprimé sur un autre appareil) : lien ignoré.
  for (const tag of supertags) if (tag.extends && !seen.has(tag.extends)) delete tag.extends;
  return { version: SUPERTAGS_VERSION, supertags };
}

export function parseSupertagsText(text: string | null | undefined): { file: SupertagsFile; ok: boolean } {
  if (text === null || text === undefined || !text.trim()) return { file: { ...EMPTY_SUPERTAGS, supertags: [] }, ok: true };
  try {
    return { file: normalizeSupertagsFile(JSON.parse(text)), ok: true };
  } catch {
    return { file: { ...EMPTY_SUPERTAGS, supertags: [] }, ok: false };
  }
}

// Indentation à 2 espaces, comme les autres fichiers de .123ecriture.
export function serializeSupertags(file: SupertagsFile): string {
  return JSON.stringify({ version: SUPERTAGS_VERSION, supertags: file.supertags }, null, 2);
}

//////// 3. Héritage : ancêtres, cycles, champs résolus ///////////////////////

export function findSupertag(supertags: readonly Supertag[], id: string | undefined): Supertag | undefined {
  return id ? supertags.find((t) => t.id === id) : undefined;
}

// Chaîne du supertag vers sa racine (lui-même en premier). S'arrête au
// premier supertag déjà vu : un cycle ne boucle jamais.
export function ancestorChain(supertags: readonly Supertag[], id: string): Supertag[] {
  const chain: Supertag[] = [];
  const seen = new Set<string>();
  let current = findSupertag(supertags, id);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    chain.push(current);
    current = findSupertag(supertags, current.extends);
  }
  return chain;
}

// Le supertag `id` fait-il partie d'un cycle d'héritage ?
export function isInCycle(supertags: readonly Supertag[], id: string): boolean {
  const seen = new Set<string>();
  let current = findSupertag(supertags, findSupertag(supertags, id)?.extends);
  while (current && !seen.has(current.id)) {
    if (current.id === id) return true;
    seen.add(current.id);
    current = findSupertag(supertags, current.extends);
  }
  return false;
}

// Donner `parentId` comme parent à `id` créerait-il un cycle ?
export function wouldCreateCycle(supertags: readonly Supertag[], id: string, parentId: string | undefined): boolean {
  if (!parentId) return false;
  if (parentId === id) return true;
  return ancestorChain(supertags, parentId).some((t) => t.id === id);
}

export type ResolvedField = SupertagField & { fromId: string; fromName: string };

// Champs d'un supertag, hérités compris : ceux de la racine d'abord ; un
// champ redéfini plus bas (même nom, sans casse) remplace celui du parent
// à sa place.
export function resolveFields(supertags: readonly Supertag[], id: string): ResolvedField[] {
  const chain = ancestorChain(supertags, id).reverse();
  const out: ResolvedField[] = [];
  for (const tag of chain) {
    for (const field of tag.fields) {
      const resolved: ResolvedField = { ...field, fromId: tag.id, fromName: tag.name };
      const at = out.findIndex((f) => f.name.toLowerCase() === field.name.toLowerCase());
      if (at >= 0) out[at] = resolved;
      else out.push(resolved);
    }
  }
  return out;
}

// Descendants (enfants, petits-enfants…) d'un supertag — sans boucler.
export function descendantIds(supertags: readonly Supertag[], id: string): string[] {
  const out: string[] = [];
  const queue = [id];
  const seen = new Set<string>([id]);
  for (let current = queue.shift(); current !== undefined; current = queue.shift()) {
    for (const tag of supertags) {
      if (tag.extends === current && !seen.has(tag.id)) {
        seen.add(tag.id);
        out.push(tag.id);
        queue.push(tag.id);
      }
    }
  }
  return out;
}

//////// 4. Détection dans une note (tags du frontmatter et du texte) /////////

// Supertags correspondant à une liste de tags (déjà en minuscules ou non).
export function supertagsForTags(supertags: readonly Supertag[], tags: readonly string[]): Supertag[] {
  if (supertags.length === 0 || tags.length === 0) return [];
  const folded = new Set(tags.map(foldTag));
  return supertags.filter((t) => folded.has(foldTag(t.name)));
}

// Tags d'une note : propriété `tags`/`tag` du frontmatter ET `#tag` du
// texte — même lecture que l'index des liens (extractNoteFacets).
export function noteTags(content: string): string[] {
  return extractNoteFacets(content, true).tags;
}

export function supertagsOfNote(supertags: readonly Supertag[], content: string): Supertag[] {
  if (supertags.length === 0) return [];
  return supertagsForTags(supertags, noteTags(content));
}

// Champs à afficher pour une note portant plusieurs supertags : groupés par
// supertag, un même nom de champ n'apparaît qu'une fois (premier gagne).
export function fieldsForNote(supertags: readonly Supertag[], matched: readonly Supertag[]): { tag: Supertag; fields: ResolvedField[] }[] {
  const used = new Set<string>();
  const out: { tag: Supertag; fields: ResolvedField[] }[] = [];
  for (const tag of matched) {
    const fields = resolveFields(supertags, tag.id).filter((f) => {
      const k = f.name.toLowerCase();
      if (used.has(k)) return false;
      used.add(k);
      return true;
    });
    out.push({ tag, fields });
  }
  return out;
}

//////// 5. Champs ↔ propriétés (type d'éditeur, valeurs par défaut) //////////

// Type d'éditeur de propriété (components/properties/PropertyValueField)
// utilisé pour un champ. Lien → texte avec suggestions `[[…]]`. Nombre →
// texte converti par coerceFieldValue : l'éditeur 'number' transforme un
// champ vidé en 0, ce qui écrirait une valeur que personne n'a saisie.
const FIELD_PROPERTY_TYPE: Record<SupertagFieldType, PropertyType> = {
  text: 'text',
  number: 'text',
  date: 'date',
  // Date souple (« vers 1200 », « 1200-05 », « XIIe siècle »…) : texte libre,
  // lu par la frise (lib/timeline/flexDate.ts).
  flexdate: 'text',
  checkbox: 'checkbox',
  choice: 'options',
  list: 'list',
  link: 'text',
  formula: 'text',
};

export function propertyTypeForField(type: SupertagFieldType): PropertyType {
  return FIELD_PROPERTY_TYPE[type];
}

// Valeur lue dans le frontmatter pour un champ : clé exacte, sinon même
// nom sans casse (une note écrite à la main dans Obsidian).
export function fieldKeyIn(data: Record<string, unknown>, name: string): string | null {
  if (name in data) return name;
  const lower = name.toLowerCase();
  return Object.keys(data).find((k) => k.toLowerCase() === lower) ?? null;
}

// Valeur saisie → valeur écrite. Un lien sans crochets devient `[[Nom]]`.
export function coerceFieldValue(type: SupertagFieldType, value: unknown): unknown {
  if (type === 'link' && typeof value === 'string') {
    const v = value.trim();
    if (!v) return '';
    return /^\[\[.*\]\]$/.test(v) ? v : `[[${v.replace(/^\[\[|\]\]$/g, '')}]]`;
  }
  if (type === 'number' && typeof value === 'string') {
    if (!value.trim()) return '';
    const n = Number(value.trim().replace(',', '.'));
    return Number.isFinite(n) ? n : value;
  }
  return value;
}

// Valeur par défaut d'un champ, convertie selon son type (undefined = rien
// à écrire).
export function defaultValueOf(field: SupertagField): unknown {
  const d = field.default;
  if (d === undefined || d === '') return undefined;
  if (field.type === 'formula') return undefined;
  if (field.type === 'number') {
    const n = typeof d === 'number' ? d : Number(String(d).replace(',', '.'));
    return Number.isFinite(n) ? n : undefined;
  }
  if (field.type === 'checkbox') return d === true || d === 'true' || d === 'oui';
  if (field.type === 'list') return Array.isArray(d) ? d : String(d).split(',').map((s) => s.trim()).filter(Boolean);
  if (field.type === 'link') return coerceFieldValue('link', String(d));
  return Array.isArray(d) ? d.join(', ') : String(d);
}

//////// 6. Frontmatter : poser une valeur, appliquer un supertag /////////////

// Pose une valeur ; une NOUVELLE clé est insérée avant `_formules` (qui
// reste la dernière, comme le fait le moteur des formules).
export function setFieldValue(data: Record<string, unknown>, key: string, value: unknown): Record<string, unknown> {
  if (key in data) return { ...data, [key]: value };
  const next: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) if (k !== FORMULAS_KEY) next[k] = v;
  next[key] = value;
  if (FORMULAS_KEY in data) next[FORMULAS_KEY] = data[FORMULAS_KEY];
  return next;
}

const TAG_KEYS = ['tags', 'tag'];

// La note porte-t-elle déjà ce tag dans son frontmatter ?
export function frontmatterHasTag(data: Record<string, unknown>, tagName: string): boolean {
  const target = foldTag(tagName);
  for (const [k, v] of Object.entries(data)) {
    if (!TAG_KEYS.includes(k.toLowerCase())) continue;
    const values = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\s,]+/) : [];
    if (values.some((x) => foldTag(String(x ?? '')) === target)) return true;
  }
  return false;
}

// Ajoute le tag à la propriété `tags` (créée en liste si absente ; une
// valeur texte devient une liste, ses tags conservés).
export function addTagToData(data: Record<string, unknown>, tagName: string): Record<string, unknown> {
  if (frontmatterHasTag(data, tagName)) return data;
  const clean = tagName.trim().replace(/^#+/, '');
  const key = Object.keys(data).find((k) => TAG_KEYS.includes(k.toLowerCase()));
  if (!key) return setFieldValue(data, 'tags', [clean]);
  const current = data[key];
  const list = Array.isArray(current)
    ? current.map((x) => String(x))
    : typeof current === 'string' && current.trim()
      ? current.split(/[\s,]+/).filter(Boolean)
      : [];
  return { ...data, [key]: [...list, clean] };
}

// Ajout EXPLICITE d'un supertag à une note (bouton de l'interface) : le tag
// rejoint `tags`, les champs ABSENTS reçoivent leur valeur par défaut, les
// formules sont posées dans `_formules` avec leur valeur calculée. Une
// valeur déjà présente n'est jamais écrasée.
export function applySupertagToData(
  data: Record<string, unknown>,
  supertags: readonly Supertag[],
  id: string,
  ctx: Omit<FormulaContext, 'properties'> | null,
): Record<string, unknown> {
  const tag = findSupertag(supertags, id);
  if (!tag) return data;
  let next = addTagToData(data, tag.name);
  for (const field of resolveFields(supertags, id)) {
    const existing = fieldKeyIn(next, field.name);
    if (field.type === 'formula') {
      if (!field.formula || existing !== null) continue;
      next = setFormula(next, field.name, { formule: field.formula, quand: 'sauvegarde' });
      if (ctx) {
        const result = tryEvaluate(field.formula, { ...ctx, properties: next });
        if ('value' in result) next = setFieldValue(next, field.name, result.value);
      }
      continue;
    }
    if (existing !== null) continue;
    const value = defaultValueOf(field);
    if (value !== undefined) next = setFieldValue(next, field.name, value);
  }
  return next;
}

//////// 7. Édition du modèle (créer, modifier, supprimer) ////////////////////

export type SupertagPatch = Partial<Pick<Supertag, 'name' | 'extends' | 'color' | 'icon' | 'folder' | 'guide'>>;

export const GUIDE_MAX_CHARS = 2000;

// Dossier relatif propre (« Monde/Personnages ») ; '' si vide ou invalide
// (« .. », chemin absolu nettoyé).
export function normalizeFolder(raw: string): string {
  const parts = raw.replace(/\\/g, '/').split('/').map((s) => s.trim()).filter((s) => s && s !== '.');
  if (parts.some((s) => s === '..')) return '';
  return parts.join('/');
}

function stamp(tag: Supertag, now: string): Supertag {
  return { ...tag, updatedAt: now };
}

export function createSupertag(file: SupertagsFile, name: string, id: string, now: string): SupertagsFile {
  const clean = name.trim().replace(/^#+/, '');
  if (!isValidTagName(clean)) throw new Error('Nom de tag invalide : lettres, chiffres, « - », « _ » ou « / », sans espace.');
  if (file.supertags.some((t) => foldTag(t.name) === foldTag(clean))) throw new Error('Un supertag porte déjà ce nom.');
  return { ...file, supertags: [...file.supertags, { id, name: clean, fields: [], updatedAt: now }] };
}

export function updateSupertag(file: SupertagsFile, id: string, patch: SupertagPatch, now: string): SupertagsFile {
  const tag = findSupertag(file.supertags, id);
  if (!tag) throw new Error('Supertag introuvable.');
  const next: Supertag = { ...tag };
  if (patch.name !== undefined) {
    const clean = patch.name.trim().replace(/^#+/, '');
    if (!isValidTagName(clean)) throw new Error('Nom de tag invalide : lettres, chiffres, « - », « _ » ou « / », sans espace.');
    if (file.supertags.some((t) => t.id !== id && foldTag(t.name) === foldTag(clean))) throw new Error('Un supertag porte déjà ce nom.');
    next.name = clean;
  }
  if ('extends' in patch) {
    if (patch.extends && !findSupertag(file.supertags, patch.extends)) throw new Error('Supertag parent introuvable.');
    if (wouldCreateCycle(file.supertags, id, patch.extends)) throw new Error('Héritage refusé : il créerait une boucle.');
    if (patch.extends) next.extends = patch.extends;
    else delete next.extends;
  }
  if ('color' in patch) {
    if (patch.color) next.color = patch.color;
    else delete next.color;
  }
  if ('icon' in patch) {
    if (patch.icon && patch.icon.trim()) next.icon = patch.icon.trim();
    else delete next.icon;
  }
  if ('guide' in patch) {
    const clean = (patch.guide ?? '').trim().slice(0, GUIDE_MAX_CHARS);
    if (clean) next.guide = clean;
    else delete next.guide;
  }
  if ('folder' in patch) {
    const clean = normalizeFolder(patch.folder ?? '');
    if (clean) next.folder = clean;
    else delete next.folder;
  }
  return { ...file, supertags: file.supertags.map((t) => (t.id === id ? stamp(next, now) : t)) };
}

// Supprimer un supertag ne touche AUCUNE note (les valeurs restent dans
// les frontmatters) ; ses enfants héritent alors de son propre parent.
export function removeSupertag(file: SupertagsFile, id: string, now: string): SupertagsFile {
  const tag = findSupertag(file.supertags, id);
  if (!tag) return file;
  return {
    ...file,
    supertags: file.supertags
      .filter((t) => t.id !== id)
      .map((t) => {
        if (t.extends !== id) return t;
        const child: Supertag = { ...t };
        if (tag.extends) child.extends = tag.extends;
        else delete child.extends;
        return stamp(child, now);
      }),
  };
}

export type FieldPatch = Partial<Omit<SupertagField, 'id'>>;

function normalizeFieldPatch(field: SupertagField): SupertagField {
  const out: SupertagField = { id: field.id, name: field.name.trim(), type: field.type };
  if (field.type === 'choice' && field.options && field.options.length > 0) out.options = field.options.map((o) => o.trim()).filter(Boolean);
  if (field.type === 'formula') {
    if (field.formula && field.formula.trim()) out.formula = field.formula;
  } else if (field.default !== undefined && field.default !== '') out.default = field.default;
  if (field.type === 'link' && field.inverse && field.inverse.trim()) out.inverse = field.inverse.trim();
  if (field.required) out.required = true;
  if (field.type === 'link' && field.expects && field.expects.trim()) out.expects = field.expects.trim().replace(/^#+/, '');
  return out;
}

export function addField(file: SupertagsFile, tagId: string, field: Omit<SupertagField, 'id'>, id: string, now: string): SupertagsFile {
  const tag = findSupertag(file.supertags, tagId);
  if (!tag) throw new Error('Supertag introuvable.');
  const name = field.name.trim();
  if (!name) throw new Error('Le nom du champ ne peut pas être vide.');
  if (name.startsWith('_')) throw new Error('Un nom de champ ne peut pas commencer par « _ ».');
  if (tag.fields.some((f) => f.name.toLowerCase() === name.toLowerCase())) throw new Error('Ce supertag a déjà un champ de ce nom.');
  const created = normalizeFieldPatch({ ...field, id, name });
  return { ...file, supertags: file.supertags.map((t) => (t.id === tagId ? stamp({ ...t, fields: [...t.fields, created] }, now) : t)) };
}

export function updateField(file: SupertagsFile, tagId: string, fieldId: string, patch: FieldPatch, now: string): SupertagsFile {
  const tag = findSupertag(file.supertags, tagId);
  const field = tag?.fields.find((f) => f.id === fieldId);
  if (!tag || !field) throw new Error('Champ introuvable.');
  const merged: SupertagField = { ...field, ...patch, id: field.id };
  if (patch.name !== undefined) {
    const name = patch.name.trim();
    if (!name) throw new Error('Le nom du champ ne peut pas être vide.');
    if (name.startsWith('_')) throw new Error('Un nom de champ ne peut pas commencer par « _ ».');
    if (tag.fields.some((f) => f.id !== fieldId && f.name.toLowerCase() === name.toLowerCase())) throw new Error('Ce supertag a déjà un champ de ce nom.');
    merged.name = name;
  }
  const next = normalizeFieldPatch(merged);
  return {
    ...file,
    supertags: file.supertags.map((t) => (t.id === tagId ? stamp({ ...t, fields: t.fields.map((f) => (f.id === fieldId ? next : f)) }, now) : t)),
  };
}

export function removeField(file: SupertagsFile, tagId: string, fieldId: string, now: string): SupertagsFile {
  return {
    ...file,
    supertags: file.supertags.map((t) => (t.id === tagId ? stamp({ ...t, fields: t.fields.filter((f) => f.id !== fieldId) }, now) : t)),
  };
}

export function moveField(file: SupertagsFile, tagId: string, fieldId: string, delta: -1 | 1, now: string): SupertagsFile {
  return {
    ...file,
    supertags: file.supertags.map((t) => {
      if (t.id !== tagId) return t;
      const i = t.fields.findIndex((f) => f.id === fieldId);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= t.fields.length) return t;
      const fields = [...t.fields];
      [fields[i], fields[j]] = [fields[j], fields[i]];
      return stamp({ ...t, fields }, now);
    }),
  };
}

//////// 8. Rôles (chronologique, cartographique…) ////////////////////////////

// Active / désactive un rôle, ou change sa configuration (null = retirer).
export function setSupertagRole(file: SupertagsFile, id: string, role: SupertagRoleId, config: RoleConfig | null, now: string): SupertagsFile {
  const tag = findSupertag(file.supertags, id);
  if (!tag) throw new Error('Supertag introuvable.');
  const roles: SupertagRoles = { ...(tag.roles ?? {}) };
  if (config === null) delete roles[role];
  else {
    const clean: RoleConfig = {};
    for (const [k, v] of Object.entries(config)) if (typeof v === 'string' && v) clean[k] = v;
    roles[role] = clean;
  }
  const next: Supertag = { ...tag };
  if (Object.keys(roles).length > 0) next.roles = roles;
  else delete next.roles;
  return { ...file, supertags: file.supertags.map((t) => (t.id === id ? stamp(next, now) : t)) };
}

// Rôle EFFECTIF : celui du supertag, sinon celui de l'ancêtre le plus proche
// qui l'a (héritage). « from » = supertag qui porte la configuration.
export function resolveRole(supertags: readonly Supertag[], id: string, role: SupertagRoleId): { from: Supertag; config: RoleConfig } | null {
  for (const tag of ancestorChain(supertags, id)) {
    const cfg = tag.roles?.[role];
    if (cfg) return { from: tag, config: cfg };
  }
  return null;
}

// Types de champ acceptés comme date par le rôle chronologique.
export const DATE_LIKE_FIELD_TYPES: SupertagFieldType[] = ['flexdate', 'date', 'text', 'number'];
const START_NAMES = ['début', 'debut', 'date', 'date de début', 'naissance', 'start'];
const END_NAMES = ['fin', 'date de fin', 'mort', 'décès', 'end'];

// Champs début / fin du rôle chronologique d'un supertag : ceux associés
// par id (hérités compris), sinon un champ au nom évident (« Début »,
// « Date »…), sinon le premier champ date. null = pas de rôle.
export function chronoFields(supertags: readonly Supertag[], id: string): { from: Supertag; start: ResolvedField | null; end: ResolvedField | null } | null {
  const role = resolveRole(supertags, id, 'chronological');
  if (!role) return null;
  const fields = resolveFields(supertags, id);
  const byId = (fid: string | undefined): ResolvedField | null => {
    if (!fid) return null;
    const direct = fields.find((f) => f.id === fid);
    if (direct) return direct;
    // Champ du parent redéfini chez l'enfant (même nom) : on suit le nom.
    for (const t of supertags) {
      const f = t.fields.find((x) => x.id === fid);
      if (f) return fields.find((x) => x.name.toLowerCase() === f.name.toLowerCase()) ?? null;
    }
    return null;
  };
  const byName = (names: string[]) => fields.find((f) => names.includes(f.name.trim().toLowerCase())) ?? null;
  let start = byId(role.config.start);
  if (!start && !role.config.start) start = byName(START_NAMES) ?? fields.find((f) => f.type === 'flexdate' || f.type === 'date') ?? null;
  let end = byId(role.config.end);
  if (!end && !role.config.end) end = byName(END_NAMES);
  if (end && start && end.id === start.id) end = null;
  return { from: role.from, start, end };
}
