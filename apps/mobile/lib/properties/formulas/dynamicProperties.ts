import {
  evaluateFormula,
  FormulaError,
  type FormulaContext,
  type FormulaValue,
} from "./expression";

// ✒️ 123ECRITURE — lib/properties/formulas/dynamicProperties.ts — propriétés dynamiques (formule + valeur)
//////////////////////////////////////////////////////////////////////////////
//
// Une propriété dynamique garde DEUX choses dans le fichier :
//   • sa VALEUR calculée, à sa place normale (`Modifié: 10 décembre 2026`)
//     → lisible telle quelle dans Obsidian, la recherche, le graphe, les
//     tableaux ; aucune app tierce n'a besoin de connaître les formules ;
//   • sa FORMULE, rangée dans UNE seule clé technique `_formules` en fin de
//     frontmatter :
//
//       _formules:
//         Modifié: <% tp.file.last_modified_date("D MMMM YYYY - HH:mm") %>
//         Statut:
//           formule: si(a_tag("fini"), "✅ terminé", "⏳ en cours")
//           quand: ouverture
//
// Pourquoi dans le fichier (et pas dans Paramètres) : la formule voyage
// avec la note (synchro, copie, export, Obsidian) et ne dépend d'aucun
// réglage d'appareil ; une seule clé groupée plutôt qu'une clé jumelle par
// propriété (`Modifié_formule`...) pour ne pas encombrer les propriétés.
// Forme courte (texte) = recalcul à la sauvegarde.
//
// Déclencheurs (`quand`) : `sauvegarde` (défaut), `ouverture`, `manuel`
// (bouton ↻ du panneau seulement).
//
// Invariants : une formule en erreur ne modifie JAMAIS la valeur existante ;
// une valeur identique n'est pas réécrite (pas d'écriture ni de conflit de
// synchro inutiles) ; une entrée `_formules` mal formée est ignorée, jamais
// supprimée.
//
// SOMMAIRE :
//   1. Types et lecture de `_formules`
//   2. Écriture d'une formule
//   3. Recalcul des valeurs
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Types et lecture de `_formules` ///////////////////////////////////

export const FORMULAS_KEY = "_formules";
export type FormulaTrigger = "sauvegarde" | "ouverture" | "manuel";
export const FORMULA_TRIGGERS: FormulaTrigger[] = [
  "sauvegarde",
  "ouverture",
  "manuel",
];
export const TRIGGER_LABELS: Record<FormulaTrigger, string> = {
  sauvegarde: "À la sauvegarde",
  ouverture: "À l'ouverture",
  manuel: "À la demande (↻)",
};
export type FormulaSpec = { formule: string; quand: FormulaTrigger };

function asTrigger(value: unknown): FormulaTrigger {
  const v =
    typeof value === "string"
      ? value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim()
      : "";
  if (v === "ouverture" || v === "open") return "ouverture";
  if (v === "manuel" || v === "manual" || v === "demande") return "manuel";
  return "sauvegarde";
}

export function readFormulas(
  data: Record<string, unknown>,
): Record<string, FormulaSpec> {
  const raw = data[FORMULAS_KEY];
  const out: Record<string, FormulaSpec> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [name, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof entry === "string" && entry.trim())
      out[name] = { formule: entry, quand: "sauvegarde" };
    else if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      const e = entry as Record<string, unknown>;
      const f = e.formule ?? e.formula;
      if (typeof f === "string" && f.trim())
        out[name] = { formule: f, quand: asTrigger(e.quand ?? e.when) };
    }
  }
  return out;
}

//////// 2. Écriture d'une formule ////////////////////////////////////////////

// Pose (spec) ou retire (null) la formule de `name`. `_formules` reste la
// dernière clé ; supprimée quand elle devient vide. Les autres entrées (y
// compris mal formées) sont conservées telles quelles.
export function setFormula(
  data: Record<string, unknown>,
  name: string,
  spec: FormulaSpec | null,
): Record<string, unknown> {
  const raw = data[FORMULAS_KEY];
  const map: Record<string, unknown> =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? { ...(raw as Record<string, unknown>) }
      : {};
  if (spec && spec.formule.trim()) {
    map[name] =
      spec.quand === "sauvegarde"
        ? spec.formule.trim()
        : { formule: spec.formule.trim(), quand: spec.quand };
  } else delete map[name];
  const next: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data))
    if (k !== FORMULAS_KEY) next[k] = v;
  if (Object.keys(map).length > 0) next[FORMULAS_KEY] = map;
  return next;
}

//////// 3. Recalcul des valeurs //////////////////////////////////////////////

export type ApplyResult = {
  data: Record<string, unknown>;
  changed: boolean;
  errors: Record<string, string>;
};

function same(a: unknown, b: unknown): boolean {
  if (a instanceof Date || b instanceof Date) return String(a) === String(b);
  return JSON.stringify(a) === JSON.stringify(b);
}

// Évalue sans lever : valeur ou message d'erreur.
export function tryEvaluate(
  formula: string,
  ctx: FormulaContext,
): { value: FormulaValue } | { error: string } {
  try {
    return { value: evaluateFormula(formula, ctx) };
  } catch (error) {
    return {
      error:
        error instanceof FormulaError
          ? error.message
          : `Erreur : ${String((error as Error)?.message ?? error)}`,
    };
  }
}

// Recalcule les propriétés dont le déclencheur est dans `triggers` (ou
// toutes avec 'tout'), dans l'ordre de `_formules` : une formule peut lire
// la valeur fraîchement calculée d'une précédente via prop().
export function applyFormulas(
  data: Record<string, unknown>,
  ctx: Omit<FormulaContext, "properties">,
  triggers: FormulaTrigger[] | "tout",
  only?: string,
): ApplyResult {
  const formulas = readFormulas(data);
  let next = data;
  let changed = false;
  const errors: Record<string, string> = {};
  for (const [name, spec] of Object.entries(formulas)) {
    if (only !== undefined && name !== only) continue;
    if (triggers !== "tout" && !triggers.includes(spec.quand)) continue;
    const result = tryEvaluate(spec.formule, { ...ctx, properties: next });
    if ("error" in result) {
      errors[name] = result.error;
      continue;
    }
    if (name in next && same(next[name], result.value)) continue;
    if (!changed) next = { ...next };
    // Nouvelle propriété : insérée avant `_formules` (qui reste en dernier).
    if (!(name in next)) {
      const formulasValue = next[FORMULAS_KEY];
      delete next[FORMULAS_KEY];
      next[name] = result.value;
      if (formulasValue !== undefined) next[FORMULAS_KEY] = formulasValue;
    } else next[name] = result.value;
    changed = true;
  }
  return { data: next, changed, errors };
}

// Contexte d'évaluation à partir du chemin de la note.
export function formulaContext(
  relPath: string,
  body: string,
  times: { createdAt?: number | null; modifiedAt?: number | null } | null,
  nowMs: number,
): Omit<FormulaContext, "properties"> {
  const file = relPath.split("/").pop() ?? relPath;
  const title = file.replace(/\.(md|mdx|markdown)$/i, "");
  return {
    title,
    path: relPath,
    body,
    nowMs,
    createdAtMs: times?.createdAt ?? nowMs,
    modifiedAtMs: times?.modifiedAt ?? nowMs,
  };
}
