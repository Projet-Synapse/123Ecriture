// ✒️ 123ECRITURE — lib/properties/formulas/vaultFormulas.ts — fonctions de propriété au niveau du coffre
//////////////////////////////////////////////////////////////////////////////
//
// Demande (2026-12-12) : « mettre les fonctions dans les paramètres des
// propriétés, afin que tous les fichiers possédant une propriété spécifique
// se mettent à jour en masse ».
//
// Une définition de propriété (.123ecriture/properties.json, synchronisé,
// fusion par id puis clé par clé — configMerge.ts) peut porter :
//
//   { "id": "…", "name": "Statut", "type": "text",
//     "formula": { "formule": "si(a_tag(\"fini\"), \"✅\", \"⏳\")", "auto": true } }
//
// STRATÉGIE (la plus sûre) : la VALEUR calculée est écrite dans le
// frontmatter de chaque note qui porte DÉJÀ la propriété (lisible partout :
// Obsidian, recherche, graphe). Jamais d'ajout de la clé à une note qui ne
// l'a pas.
//   • « Appliquer à N notes » (Paramètres → Gestion des propriétés) : aperçu
//     (nombre de notes, exemples avant/après) puis confirmation explicite.
//   • « auto » : recalcul à l'ouverture et à l'enregistrement d'une note
//     (NotesScreen) — seulement si la valeur change.
//   • Surcharge : une formule posée sur la note (clé _formules) GAGNE
//     toujours sur celle du coffre (compatibilité avec l'existant).
//
// Invariants :
//   • Une formule en erreur n'écrit rien ; une valeur identique n'écrit rien
//     (pas de bruit de synchro, pas de date de modification inutile).
//   • Écriture CHIRURGICALE : seule la ligne (et ses lignes de suite) de la
//     clé concernée est remplacée — reste du frontmatter et corps intacts à
//     l'octet. Repli sur la réécriture complète du bloc (comme les formules
//     de note) seulement si le YAML est trop exotique, vérifié par relecture.
//
// SOMMAIRE :
//   1. Normalisation et lecture des formules du coffre
//   2. Comparaison de valeurs
//   3. Écriture chirurgicale d'une clé
//   4. Calcul pour une note (aperçu / application)
//   5. Application automatique (ouverture / enregistrement)
//   6. Travail en masse (tranches, progression, annulation)
//
//////////////////////////////////////////////////////////////////////////////

import { dump, load } from 'js-yaml';

import { parseFrontmatter, replaceFrontmatterData, splitFrontmatter, type FrontmatterData } from '../frontmatter';
import { createSlicer } from '../../search/yieldToEventLoop';
import { readFormulas, tryEvaluate } from './dynamicProperties';
import type { FormulaContext } from './expression';

//////// 1. Normalisation et lecture des formules du coffre ///////////////////

export type VaultFormula = { formule: string; auto: boolean; updatedAt?: string };

// null/undefined/formule vide → undefined (pas de formule). Lève si la forme
// est invalide (patch venu d'un appel incorrect).
export function normalizePropertyFormula(value: unknown, nowIso?: string): VaultFormula | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('La fonction de propriété est invalide.');
  const v = value as Record<string, unknown>;
  const formule = typeof v.formule === 'string' ? v.formule.trim() : '';
  if (!formule) return undefined;
  const out: VaultFormula = { formule, auto: v.auto === true };
  const updatedAt = nowIso ?? (typeof v.updatedAt === 'string' ? v.updatedAt : undefined);
  if (updatedAt) out.updatedAt = updatedAt;
  return out;
}

// Formule valide d'une définition (tolérante : un properties.json d'un autre
// appareil mal formé ne fait jamais planter, l'entrée est ignorée).
export function formulaOf(def: { formula?: unknown } | null | undefined): VaultFormula | undefined {
  try {
    return normalizePropertyFormula(def?.formula);
  } catch {
    return undefined;
  }
}

export function vaultFormulasByName(defs: readonly { name: string; formula?: unknown }[]): Map<string, VaultFormula> {
  const out = new Map<string, VaultFormula>();
  for (const def of defs) {
    const f = formulaOf(def);
    if (f && typeof def.name === 'string') out.set(def.name, f);
  }
  return out;
}

//////// 2. Comparaison de valeurs //////////////////////////////////////////////

// js-yaml lit 2026-12-10 (sans guillemets) comme une Date : une formule qui
// rend le texte "2026-12-10" ne doit pas compter comme un changement (sinon
// toutes les notes seraient réécrites une première fois pour rien).
export function sameValue(a: unknown, b: unknown): boolean {
  if (a instanceof Date || b instanceof Date) {
    const date = (a instanceof Date ? a : b) as Date;
    const other = a instanceof Date ? b : a;
    if (other instanceof Date) return date.getTime() === other.getTime();
    if (Number.isNaN(date.getTime())) return false;
    const iso = date.toISOString();
    return other === iso || (iso.endsWith('T00:00:00.000Z') && other === iso.slice(0, 10));
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

//////// 3. Écriture chirurgicale d'une clé ////////////////////////////////////

const OPENING = /^\uFEFF?---[ \t]*\r?\n/;

function keyPartOf(line: string): string | null {
  if (!line || /^[\s#-]/.test(line)) return null;
  const quoted = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')[ \t]*:(?=[ \t]|$)/.exec(line);
  const m = quoted ?? /^(.*?)[ \t]*:(?=[ \t]|$)/.exec(line);
  return m ? m[1] : null;
}

function keyNameOf(keyPart: string): string | null {
  try {
    const parsed = load(keyPart + ': 0') as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const keys = Object.keys(parsed);
      if (keys.length === 1) return keys[0];
    }
  } catch {
    // clé illisible seule : ignorée
  }
  return null;
}

function sameData(a: FrontmatterData, b: FrontmatterData): boolean {
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
}

// Remplace la valeur d'une clé EXISTANTE du frontmatter sans toucher au
// reste. null si la clé n'est pas trouvée en tête de ligne ou si la
// relecture ne donne pas exactement le résultat attendu.
export function replaceFrontmatterKeySurgical(content: string, key: string, value: unknown): string | null {
  const split = splitFrontmatter(content);
  if (!split.block || !(key in split.data)) return null;
  const opening = OPENING.exec(split.block);
  if (!opening) return null;
  const eol = split.eol;
  const rest = split.block.slice(opening[0].length);
  const closing = /(^|\r?\n)---[ \t]*(?:\r?\n|$)/.exec(rest);
  if (!closing) return null;
  const yaml = rest.slice(0, closing.index);
  const lines = yaml.split(/\r?\n/);
  let start = -1;
  let keyPart = '';
  for (let i = 0; i < lines.length; i++) {
    const part = keyPartOf(lines[i]);
    if (part !== null && keyNameOf(part) === key) {
      start = i;
      keyPart = part;
      break;
    }
  }
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length && (lines[end].trim() === '' || /^[ \t]/.test(lines[end]) || /^-(?:[ \t]|$)/.test(lines[end]))) end++;
  while (end > start + 1 && lines[end - 1].trim() === '') end--; // lignes vides conservées
  const dumped = dump({ [key]: value }).replace(/\n$/, '');
  const dumpedKey = dump({ [key]: null }).replace(/\n$/, '').replace(/: null$/, '');
  if (!dumped.startsWith(dumpedKey + ':')) return null;
  const replacement = (keyPart + dumped.slice(dumpedKey.length)).split('\n');
  const nextLines = [...lines.slice(0, start), ...replacement, ...lines.slice(end)];
  const next = opening[0] + nextLines.join(eol) + rest.slice(closing.index) + split.body;
  const reread = splitFrontmatter(next);
  if (reread.body !== split.body || !sameData(reread.data, { ...split.data, [key]: value })) return null;
  return next;
}

// Écriture d'une clé : chirurgicale si possible, sinon bloc complet.
export function writeFrontmatterKey(content: string, key: string, value: unknown): { content: string; surgical: boolean } {
  const surgical = replaceFrontmatterKeySurgical(content, key, value);
  if (surgical !== null) return { content: surgical, surgical: true };
  const { data } = parseFrontmatter(content);
  return { content: replaceFrontmatterData(content, { ...data, [key]: value }), surgical: false };
}

//////// 4. Calcul pour une note (aperçu / application) ////////////////////////

export type NoteFormulaOutcome =
  | { status: 'absent' }
  | { status: 'override'; noteFormula: string }
  | { status: 'error'; error: string }
  | { status: 'same'; value: unknown }
  | { status: 'changed'; before: unknown; after: unknown; content: string; surgical: boolean };

export type BaseContext = Omit<FormulaContext, 'properties'>;

export function computeNoteFormula(content: string, name: string, formula: string, ctxFor: (body: string, data: FrontmatterData) => BaseContext): NoteFormulaOutcome {
  const { data, body } = parseFrontmatter(content);
  if (!(name in data)) return { status: 'absent' };
  const own = readFormulas(data)[name];
  if (own) return { status: 'override', noteFormula: own.formule };
  const result = tryEvaluate(formula, { ...ctxFor(body, data), properties: data });
  if ('error' in result) return { status: 'error', error: result.error };
  if (sameValue(data[name], result.value)) return { status: 'same', value: data[name] };
  const written = writeFrontmatterKey(content, name, result.value);
  return { status: 'changed', before: data[name], after: result.value, content: written.content, surgical: written.surgical };
}

//////// 5. Application automatique (ouverture / enregistrement) ///////////////

// Applique les formules du coffre « auto » aux clés PRÉSENTES de data, sauf
// celles surchargées par la note. Rend les noms pilotés (à protéger des
// dates système) et les nouvelles données.
export function applyAutoVaultFormulas(
  data: FrontmatterData,
  formulas: ReadonlyMap<string, VaultFormula>,
  ctx: BaseContext,
): { data: FrontmatterData; changed: boolean; driven: string[] } {
  const own = readFormulas(data);
  let next = data;
  let changed = false;
  const driven: string[] = [];
  for (const [name, f] of formulas) {
    if (!f.auto || !(name in data) || own[name]) continue;
    driven.push(name);
    const result = tryEvaluate(f.formule, { ...ctx, properties: next });
    if ('error' in result || sameValue(next[name], result.value)) continue;
    if (!changed) next = { ...next };
    next[name] = result.value;
    changed = true;
  }
  return { data: next, changed, driven };
}

// Version texte (ouverture d'une note) : écrit clé par clé, chirurgicalement.
export function applyAutoVaultFormulasToContent(
  content: string,
  formulas: ReadonlyMap<string, VaultFormula>,
  ctxFor: (body: string) => BaseContext,
): { content: string; changed: boolean } {
  if (formulas.size === 0) return { content, changed: false };
  const { data, body } = parseFrontmatter(content);
  const result = applyAutoVaultFormulas(data, formulas, ctxFor(body));
  if (!result.changed) return { content, changed: false };
  let next = content;
  for (const name of result.driven) {
    if (!sameValue(data[name], result.data[name])) next = writeFrontmatterKey(next, name, result.data[name]).content;
  }
  return { content: next, changed: next !== content };
}

//////// 6. Travail en masse (tranches, progression, annulation) ///////////////

export type MassSample = { relPath: string; before: unknown; after: unknown };
export type MassSummary = {
  scanned: number;
  withProperty: number;
  changed: number;
  unchanged: number;
  overridden: string[];
  errors: { relPath: string; error: string }[];
  samples: MassSample[];
  // Application seulement :
  written: number;
  reformatted: number;
  failed: string[];
  aborted: boolean;
};

export type MassJob = {
  relPaths: readonly string[];
  name: string;
  formula: string;
  readNote: (relPath: string) => Promise<string>;
  // Absent = aperçu (rien n'est écrit).
  writeNote?: (relPath: string, content: string) => Promise<void>;
  ctxFor: (relPath: string, body: string, data: FrontmatterData) => Promise<BaseContext> | BaseContext;
  onProgress?: (done: number, total: number) => void;
  // Pré-filtre optionnel issu de vaultLinkIndex : false = propriété absente
  // avec certitude (0 lecture disque), true/undefined = lire la note.
  hasIndexedProperty?: (relPath: string) => boolean | undefined;
  concurrency?: number;
  signal?: AbortSignal;
  sampleLimit?: number;
  sliceMs?: number;
};

export async function runVaultFormulaJob(job: MassJob): Promise<MassSummary> {
  const summary: MassSummary = {
    scanned: 0, withProperty: 0, changed: 0, unchanged: 0, overridden: [], errors: [], samples: [],
    written: 0, reformatted: 0, failed: [], aborted: false,
  };
  const tick = createSlicer({ sliceMs: job.sliceMs ?? 8, signal: job.signal });
  const total = job.relPaths.length;
  const limit = job.sampleLimit ?? 5;
  const concurrency = Math.max(1, job.concurrency ?? 8);
  let lastReport = 0;

  const reportProgress = () => {
    const now = Date.now();
    if (job.onProgress && now - lastReport > 100) {
      lastReport = now;
      job.onProgress(summary.scanned, total);
    }
  };

  let cursor = 0;
  const worker = async () => {
    while (cursor < job.relPaths.length && !summary.aborted) {
      const relPath = job.relPaths[cursor++];
      try {
        await tick();
      } catch {
        summary.aborted = true;
        break;
      }
      summary.scanned += 1;
      if (job.hasIndexedProperty?.(relPath) === false) {
        reportProgress();
        continue;
      }
      let content: string | null = null;
      try {
        content = await job.readNote(relPath);
      } catch {
        content = null; // note disparue entre le listage et la lecture
      }
      if (summary.aborted) break;
      // Pré-filtre bon marché : le nom de la clé doit apparaître dans le texte.
      if (content !== null && content.includes(job.name)) {
        const parsed = parseFrontmatter(content);
        if (job.name in parsed.data) {
          const ctx = await job.ctxFor(relPath, parsed.body, parsed.data);
          if (summary.aborted) break;
          const outcome = computeNoteFormula(content, job.name, job.formula, () => ctx);
          summary.withProperty += 1;
          if (outcome.status === 'override') summary.overridden.push(relPath);
          else if (outcome.status === 'error') summary.errors.push({ relPath, error: outcome.error });
          else if (outcome.status === 'same') summary.unchanged += 1;
          else if (outcome.status === 'changed') {
            summary.changed += 1;
            if (summary.samples.length < limit) summary.samples.push({ relPath, before: outcome.before, after: outcome.after });
            if (job.writeNote) {
              try {
                await job.writeNote(relPath, outcome.content);
                summary.written += 1;
                if (!outcome.surgical) summary.reformatted += 1;
              } catch (error) {
                console.error('[proprietes] « ' + relPath + ' » non modifiée :', error);
                summary.failed.push(relPath);
              }
            }
          }
        }
      }
      reportProgress();
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, total)) }, worker));
  job.onProgress?.(summary.scanned, total);
  return summary;
}

export function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '(vide)';
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(formatValue).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}
