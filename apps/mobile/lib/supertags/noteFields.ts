// ✒️ 123ECRITURE — lib/supertags/noteFields.ts — ce que le panneau Propriétés montre d'une note à supertags
//////////////////////////////////////////////////////////////////////////////
//
// Module PUR (testé dans supertags.test.ts) : à partir du frontmatter et des
// supertags de la note, les lignes de champs à afficher et la décision
// d'écriture quand l'utilisatrice saisit une valeur.
//
// Invariant central : AUCUNE écriture tant que rien n'est rempli — une
// valeur vide saisie dans un champ absent du frontmatter ne crée pas la clé.
//
//////////////////////////////////////////////////////////////////////////////

import { coerceFieldValue, fieldKeyIn, fieldsForNote, setFieldValue, type ResolvedField, type Supertag } from './supertags';

export type SupertagFieldLine = {
  field: ResolvedField;
  // Clé réellement présente dans le frontmatter (null = pas encore remplie).
  key: string | null;
  value: unknown;
};

export type SupertagGroup = { tag: Supertag; lines: SupertagFieldLine[] };

export function supertagGroups(supertags: readonly Supertag[], matched: readonly Supertag[], data: Record<string, unknown>): SupertagGroup[] {
  return fieldsForNote(supertags, matched).map(({ tag, fields }) => ({
    tag,
    lines: fields.map((field) => {
      const key = fieldKeyIn(data, field.name);
      return { field, key, value: key === null ? undefined : data[key] };
    }),
  }));
}

// Clés du frontmatter déjà affichées par une section de supertag (à ne pas
// répéter dans la liste ordinaire des propriétés).
export function keysShownBySupertags(groups: readonly SupertagGroup[]): Set<string> {
  const out = new Set<string>();
  for (const g of groups) for (const l of g.lines) if (l.key !== null) out.add(l.key);
  return out;
}

export function isEmptyValue(value: unknown): boolean {
  return value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);
}

// Nouveau frontmatter après saisie, ou null si rien ne doit être écrit
// (valeur vide dans un champ encore absent, ou valeur inchangée).
export function dataAfterFieldInput(data: Record<string, unknown>, line: SupertagFieldLine, raw: unknown): Record<string, unknown> | null {
  const value = coerceFieldValue(line.field.type, raw);
  if (line.key === null) {
    if (isEmptyValue(value)) return null;
    return setFieldValue(data, line.field.name, value);
  }
  if (JSON.stringify(data[line.key]) === JSON.stringify(value)) return null;
  return setFieldValue(data, line.key, value);
}
