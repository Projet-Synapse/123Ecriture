import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { formulaContext, setFormula, tryEvaluate } from '../../lib/properties/formulas/dynamicProperties';
import { makePropertyDefinition } from '../../lib/properties/propertyTypes';
import { applySupertagToData, defaultValueOf, FIELD_TYPE_ICONS, propertyTypeForField, setFieldValue, type Supertag } from '../../lib/supertags/supertags';
import { dataAfterFieldInput, isEmptyValue, supertagGroups, type SupertagGroup } from '../../lib/supertags/noteFields';
import { templatesForTag, type SupertagTemplate } from '../../lib/supertags/templates';
import type { Theme } from '../../theme';
import { PropertyValueField } from '../properties/PropertyValueField';

// ✒️ 123ECRITURE — components/supertags/SupertagFieldsSection.tsx — champs des supertags dans le panneau Propriétés
//////////////////////////////////////////////////////////////////////////////
//
// Affiché en tête de PropertiesPanel.tsx pour la note ouverte : une section
// par supertag porté (tags du frontmatter ou #tag du texte), ses champs
// hérités compris, avec l'éditeur du type (PropertyValueField).
//
// Invariants du fichier :
//   • Un champ non rempli s'affiche avec sa valeur par défaut en indice,
//     SANS rien écrire ; la clé n'est écrite qu'à la première saisie non
//     vide (lib/supertags/noteFields.ts → dataAfterFieldInput).
//   • Formule : valeur calculée à l'affichage (moteur des propriétés
//     dynamiques), lecture seule ; « Écrire » pose formule + valeur dans
//     `_formules` (le moteur la tient ensuite à jour à la sauvegarde).
//   • « + Supertag » : ajout EXPLICITE → tag dans `tags`, valeurs par
//     défaut et formules des champs absents (applySupertagToData).
//
// SOMMAIRE :
//   1. SupertagFieldsSection
//   2. Ajout d'un supertag à la note
//   3. Styles
//
//////////////////////////////////////////////////////////////////////////////

type Props = {
  theme: Theme;
  relPath: string;
  supertags: readonly Supertag[];
  matched: readonly Supertag[];
  data: Record<string, unknown>;
  body: string;
  tree?: VaultTreeNode[];
  // Écrit le frontmatter complet (le panneau le remplace dans la note).
  onCommitData: (next: Record<string, unknown>) => void;
};

function formatDefault(value: unknown): string {
  if (value === undefined) return '';
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'boolean') return value ? 'oui' : 'non';
  return String(value);
}

//////// 1. SupertagFieldsSection //////////////////////////////////////////////

export function SupertagFieldsSection({ theme, relPath, supertags, matched, data, body, tree, onCommitData }: Props) {
  const groups: SupertagGroup[] = useMemo(() => supertagGroups(supertags, matched, data), [supertags, matched, data]);
  // Heure figée à l'affichage du panneau (pas d'appel impur au rendu).
  const [openedAt] = useState(() => Date.now());
  const ctx = useMemo(() => formulaContext(relPath, body, null, openedAt), [relPath, body, openedAt]);

  return (
    <View style={styles.wrap}>
      {groups.map(({ tag, lines }) => (
        <View key={tag.id} style={[styles.group, { borderColor: tag.color ?? theme.border }]}>
          <Text style={[styles.groupTitle, { color: tag.color ?? theme.accent }]}>
            {tag.icon ? `${tag.icon} ` : ''}#{tag.name}
          </Text>
          {lines.length === 0 && <Text style={[styles.muted, { color: theme.textMuted }]}>Aucun champ (à définir dans la section Supertags).</Text>}
          {lines.map((line) => {
            const f = line.field;
            if (f.type === 'formula') {
              const result = f.formula ? tryEvaluate(f.formula, { ...ctx, properties: data }) : { error: 'Formule vide' };
              const shown = 'value' in result ? formatDefault(result.value) : `⚠️ ${result.error}`;
              return (
                <View key={f.id} style={styles.row}>
                  <Text style={styles.icon}>{FIELD_TYPE_ICONS.formula}</Text>
                  <Text style={[styles.label, { color: theme.textMuted }]} numberOfLines={1}>{f.name}</Text>
                  <Text style={[styles.readonly, { color: theme.text }]} numberOfLines={2}>{line.key !== null ? formatDefault(line.value) : shown}</Text>
                  {line.key === null && f.formula && 'value' in result && (
                    <Text
                      accessibilityRole="button"
                      accessibilityLabel={`Écrire la formule ${f.name} dans la note`}
                      onPress={() => onCommitData(setFieldValue(setFormula(data, f.name, { formule: f.formula ?? '', quand: 'sauvegarde' }), f.name, result.value))}
                      style={[styles.action, { color: theme.accent }]}
                    >
                      Écrire
                    </Text>
                  )}
                </View>
              );
            }
            const def = makePropertyDefinition(`st-${f.id}`, f.name, propertyTypeForField(f.type));
            if (f.type === 'choice') (def as { options?: string[] }).options = f.options ?? [];
            const defaultValue = defaultValueOf(f);
            return (
              <View key={f.id} style={styles.row}>
                <Text style={styles.icon}>{FIELD_TYPE_ICONS[f.type]}</Text>
                <Text style={[styles.label, { color: line.key === null ? theme.textMuted : theme.text }]} numberOfLines={1}>
                  {f.name}
                </Text>
                <View style={styles.value}>
                  <PropertyValueField
                    def={def}
                    value={line.value}
                    onChange={(raw) => {
                      const next = dataAfterFieldInput(data, line, raw);
                      if (next) onCommitData(next);
                    }}
                    theme={theme}
                    tree={tree}
                  />
                  {line.key === null && !isEmptyValue(defaultValue) && (
                    <Text style={[styles.hint, { color: theme.textMuted }]}>Par défaut : {formatDefault(defaultValue)}</Text>
                  )}
                </View>
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

//////// 2. Ajout d'un supertag à la note ///////////////////////////////////////

// Contexte des formules au moment du clic (hors rendu).
function contextAtAdd(relPath: string, body: string) {
  return formulaContext(relPath, body, null, Date.now());
}

export function AddSupertagButton({
  theme,
  relPath,
  supertags,
  matched,
  data,
  body,
  onCommitData,
  onApplyTemplate,
}: Omit<Props, 'tree'> & {
  // Ajout avec choix de gabarit (squelette + lien dans la fiche).
  onApplyTemplate?: (next: Record<string, unknown>, template: SupertagTemplate | null) => void;
}) {
  const [open, setOpen] = useState(false);
  // Supertag choisi qui a des gabarits : étape « choisir un gabarit ».
  const [pending, setPending] = useState<string | null>(null);
  const apply = (id: string, template: SupertagTemplate | null) => {
    setOpen(false);
    setPending(null);
    const next = applySupertagToData(data, supertags, id, contextAtAdd(relPath, body));
    if (onApplyTemplate) onApplyTemplate(next, template);
    else onCommitData(next);
  };
  const pendingTemplates = pending ? templatesForTag(supertags, pending) : [];
  const available = supertags.filter((t) => !matched.some((m) => m.id === t.id));
  if (supertags.length === 0) return null;
  return (
    <View>
      <Pressable onPress={() => setOpen((v) => !v)} accessibilityRole="button" style={styles.addButton}>
        <Text style={{ color: theme.accent, fontSize: 12 }}>＃ Ajouter un supertag</Text>
      </Pressable>
      {open && (
        <View style={[styles.picker, { borderColor: theme.border }]}>
          {pending !== null && (
            <View>
              <Text style={[styles.muted, { color: theme.textMuted }]}>Choisir un gabarit :</Text>
              {pendingTemplates.map(({ template }) => (
                <Pressable key={template.id} onPress={() => apply(pending, template)} style={styles.pickerRow} accessibilityRole="button">
                  <Text style={{ color: theme.text, fontSize: 12 }}>📄 {template.name}</Text>
                </Pressable>
              ))}
              <Pressable onPress={() => apply(pending, null)} style={styles.pickerRow} accessibilityRole="button">
                <Text style={{ color: theme.textMuted, fontSize: 12 }}>Sans gabarit</Text>
              </Pressable>
            </View>
          )}
          {pending === null && available.length === 0 && <Text style={[styles.muted, { color: theme.textMuted }]}>La note porte déjà tous les supertags.</Text>}
          {pending === null && available.map((t) => (
            <Pressable
              key={t.id}
              onPress={() => {
                if (onApplyTemplate && templatesForTag(supertags, t.id).length > 0) setPending(t.id);
                else apply(t.id, null);
              }}
              style={styles.pickerRow}
            >
              <Text style={{ color: t.color ?? theme.text, fontSize: 12 }}>
                {t.icon ? `${t.icon} ` : ''}#{t.name}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

//////// 3. Styles ///////////////////////////////////////////////////////////////

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  group: { borderLeftWidth: 3, paddingLeft: 8, gap: 6 },
  groupTitle: { fontSize: 12, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  icon: { fontSize: 12, width: 16, textAlign: 'center' },
  label: { width: 70, fontSize: 12 },
  value: { flex: 1 },
  readonly: { flex: 1, fontSize: 12 },
  hint: { fontSize: 10, marginTop: 2 },
  action: { fontSize: 11, paddingHorizontal: 4 },
  muted: { fontSize: 12 },
  addButton: { paddingVertical: 4 },
  picker: { borderWidth: 1, borderRadius: 6, padding: 4, gap: 2 },
  pickerRow: { paddingVertical: 6, paddingHorizontal: 6 },
});
