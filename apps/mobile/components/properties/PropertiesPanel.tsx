import { Fragment, useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { usePropertyDefinitions } from "../../lib/properties/usePropertyDefinitions";
import {
  usePropertyValues,
  type PropertyLine,
} from "../../lib/properties/usePropertyValues";
import {
  TYPE_ICONS,
  makePropertyDefinition,
} from "../../lib/properties/propertyTypes";
import type { Theme } from "../../theme";
import { AddPropertyButton } from "./AddPropertyButton";
import { FormulaEditor } from "./FormulaEditor";
import { DraftTextField } from "../editors/DraftTextField";
import { PropertyValueField } from "./PropertyValueField";
import { splitFrontmatter } from "../../lib/properties/frontmatter";
import { useSupertags } from "../../lib/supertags";
import { noteTags, supertagsOfNote } from "../../lib/supertags/supertags";
import { keysShownBySupertags, supertagGroups } from "../../lib/supertags/noteFields";
import { InverseRelations } from "../supertags/InverseRelations";
import { CoherenceHints } from "../supertags/CoherenceList";
import { PlacementHint } from "../supertags/PlacementHint";
import { FeatureBoundary } from "../FeatureBoundary";
import {
  applyFieldDataChange,
  applySupertagWithTemplate,
  dataBlockOf,
  mergeFieldData,
} from "../../lib/supertags/dataBlock";
import {
  AddSupertagButton,
  SupertagFieldsSection,
} from "../supertags/SupertagFieldsSection";

// ✒️ 123ECRITURE — components/properties/PropertiesPanel.tsx — l'onglet « Propriétés »
//////////////////////////////////////////////////////////////////////////////
//
// Onglet "Propriétés" de la barre latérale (voir RightSidebar.tsx,
// NotesScreen.tsx) : édition des VALEURS de la note actuellement ouverte,
// façon capture de référence — une icône par ligne, un widget dédié par
// type (voir PropertyValueField.tsx), et un bouton "+" pour ajouter une
// propriété existante ou en créer une nouvelle. Le SCHÉMA global
// (créer/renommer/changer de type/supprimer une propriété, options du type
// "Options"…) se configure dans Paramètres → Gestion des propriétés
// (settings/PropertiesManagementSection.tsx). Mêmes données que
// PropertiesBlock.tsx via lib/usePropertyValues.ts.
//
// Invariants du fichier :
//   • SOURCE DE VÉRITÉ = le frontmatter du fichier : TOUTES les clés du
//     YAML s'affichent, dans leur ordre réel, enregistrées au schéma ou
//     non. created/modified sont matérialisées à la sauvegarde
//     (NotesScreen.tsx) et s'affichent en lecture seule.
//   • Une clé non enregistrée au schéma reçoit une définition de repli
//     texte générique (même choix que PropertiesBlock).
//   • Seules les notes (pas les canvas/graphiques) ont des propriétés.
//
// SOMMAIRE :
//   1. Les helpers de formatage (horodatage, date système)
//   2. PropertiesPanel — la liste des valeurs + le bouton d'ajout
//   3. Les styles
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Les helpers de formatage (horodatage, date système) ///////////////////////////
function formatTimestamp(value: number): string {
  return new Date(value).toLocaleString("fr-FR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// Même règle que PropertiesBlock.formatSystemDate : ISO parsé → français,
// valeur libre → affichée telle quelle.
function formatSystemDate(value: unknown): string {
  if (typeof value === "string" && !Number.isNaN(Date.parse(value))) {
    return formatTimestamp(Date.parse(value));
  }
  if (value === undefined || value === null || value === "") return "—";
  return String(value);
}

type Props = {
  theme: Theme;
  activeNote: VaultEntry | null;
  content: string;
  // Contenu À JOUR (ref de NotesScreen) : la frappe desktop publie `content`
  // avec un léger retard — une modification de propriété doit partir du
  // texte réel, sinon elle effacerait les dernières lettres tapées.
  getContent?: () => string;
  onChangeContent: (text: string) => void;
  tree?: VaultTreeNode[];
  // Ouvre une note (relations inverses des supertags).
  onOpenNote?: (relPath: string) => void;
  // Rangement suggéré : déplace la note ouverte dans ce dossier (créé au
  // besoin), liens mis à jour comme pour un renommage.
  onMoveToFolder?: (folder: string) => Promise<void>;
};

//////// 2. PropertiesPanel — la liste des valeurs + le bouton d'ajout ////////////////////

export function PropertiesPanel({
  theme,
  activeNote,
  content,
  onChangeContent,
  tree,
  getContent,
  onOpenNote,
  onMoveToFolder,
}: Props) {
  const propertiesBridge =
    typeof window !== "undefined" ? window.properties : undefined;
  const { definitions, update, create } = usePropertyDefinitions();
  const {
    data,
    lines,
    availableToAdd,
    setValue,
    addValue,
    removeValue,
    formulas,
    setFormula,
  } = usePropertyValues(content, onChangeContent, definitions, getContent);
  // Ligne dont l'éditeur de formule (ƒ) est déplié.
  const [openFormula, setOpenFormula] = useState<string | null>(null);
  // Supertags (lib/supertags) : ceux que porte la note (tags du
  // frontmatter ou #tag du texte) affichent leurs champs en tête ; leurs
  // clés déjà remplies ne sont pas répétées dans la liste ordinaire.
  const { file: supertagsFile } = useSupertags();
  const allSupertags = supertagsFile.supertags;
  const matchedSupertags = useMemo(
    () => supertagsOfNote(allSupertags, content),
    [allSupertags, content],
  );
  // Valeurs des champs : bloc « fiche » du corps en priorité, frontmatter
  // en repli pour les anciennes notes (lib/supertags/dataBlock).
  const ficheData = useMemo(() => dataBlockOf(content).data, [content]);
  const fieldData = useMemo(
    () => mergeFieldData(data, ficheData),
    [data, ficheData],
  );
  const noteTagList = useMemo(() => noteTags(content), [content]);
  const shownBySupertags = useMemo(
    () =>
      keysShownBySupertags(
        supertagGroups(allSupertags, matchedSupertags, fieldData),
      ),
    [allSupertags, matchedSupertags, fieldData],
  );
  const bodyText = useMemo(() => splitFrontmatter(content).body, [content]);
  // Toute nouvelle écriture va dans le bloc « fiche » (le frontmatter ne
  // garde que les clés techniques).
  const commitSupertagData = (next: Record<string, unknown>) =>
    onChangeContent(
      applyFieldDataChange(getContent ? getContent() : content, fieldData, next),
    );

  if (!propertiesBridge) {
    return (
      <View style={styles.container}>
        <Text style={[styles.muted, { color: theme.textMuted }]}>
          Disponible sur la version desktop pour l’instant.
        </Text>
      </View>
    );
  }

  const isMarkdownNote = activeNote?.kind === "markdown";

  // Définition de repli pour une clé non enregistrée (même choix que
  // PropertiesBlock) : champ texte générique.
  const fallbackDefinition = (line: PropertyLine): PropertyDefinition =>
    line.definition ??
    makePropertyDefinition(`raw-${line.name}`, line.name, "text");

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={[styles.sectionTitle, { color: theme.text }]}>
        Propriétés
      </Text>
      {!isMarkdownNote ? (
        <Text style={[styles.muted, { color: theme.textMuted }]}>
          Seules les notes (pas les canvas/graphiques) ont des propriétés.
        </Text>
      ) : (
        <>
          {matchedSupertags.length > 0 && (
            <SupertagFieldsSection
              theme={theme}
              relPath={activeNote?.relPath ?? ""}
              supertags={allSupertags}
              matched={matchedSupertags}
              data={fieldData}
              body={bodyText}
              tree={tree}
              onCommitData={commitSupertagData}
            />
          )}
          <FeatureBoundary name="supertags : compléments de la note" resetKey={activeNote?.relPath ?? ""}>
            {matchedSupertags.length > 0 && (
              <PlacementHint
                theme={theme}
                supertags={allSupertags}
                tags={noteTagList}
                relPath={activeNote?.relPath ?? ""}
                onMove={onMoveToFolder}
              />
            )}
            {matchedSupertags.length > 0 && (
              <CoherenceHints
                theme={theme}
                supertags={allSupertags}
                tags={noteTagList}
                data={fieldData}
                relPath={activeNote?.relPath ?? ""}
              />
            )}
            <InverseRelations
              theme={theme}
              supertags={allSupertags}
              relPath={activeNote?.relPath ?? ""}
              onOpenNote={onOpenNote}
            />
          </FeatureBoundary>
          {lines
            .filter((line) => !shownBySupertags.has(line.name))
            .map((line) => (
            <Fragment key={line.name}>
              <View style={styles.valueRow}>
                <Text style={{ fontSize: 12 }}>
                  {line.isSystemDate
                    ? line.name === "created"
                      ? "➕"
                      : "✏️"
                    : TYPE_ICONS[line.definition?.type ?? "text"]}
                </Text>
                {line.isSystemDate ? (
                  <Text style={[styles.valueLabel, { color: theme.textMuted }]}>
                    {line.name === "created" ? "Créé" : "Modifié"}
                  </Text>
                ) : line.definition ? (
                  <DraftTextField
                    initialValue={line.definition.name}
                    onCommit={(value) => {
                      const trimmed = value.trim();
                      const def = line.definition;
                      if (def && trimmed && trimmed !== def.name)
                        void update(def.id, { name: trimmed });
                    }}
                    theme={theme}
                    style={[styles.valueLabelInput, { color: theme.textMuted }]}
                  />
                ) : (
                  <Text
                    style={[styles.valueLabel, { color: theme.textMuted }]}
                    numberOfLines={1}
                  >
                    {line.name}
                  </Text>
                )}
                {line.isSystemDate ? (
                  <Text style={[styles.readonlyValue, { color: theme.text }]}>
                    {formatSystemDate(line.value)}
                  </Text>
                ) : (
                  <PropertyValueField
                    def={fallbackDefinition(line)}
                    value={line.value}
                    onChange={(value) => setValue(line.name, value)}
                    theme={theme}
                    tree={tree}
                  />
                )}
                {!line.isSystemDate && (
                  <Text
                    onPress={() =>
                      setOpenFormula((current) =>
                        current === line.name ? null : line.name,
                      )
                    }
                    accessibilityLabel={
                      formulas[line.name]
                        ? "Modifier la formule"
                        : "Ajouter une formule"
                    }
                    style={[
                      styles.rowRemove,
                      {
                        color: formulas[line.name] || line.definition?.formula?.formule
                          ? theme.accent
                          : theme.textMuted,
                        fontWeight: formulas[line.name] ? "700" : "400",
                      },
                    ]}
                  >
                    ƒ
                  </Text>
                )}
                {!line.isSystemDate && (
                  <Text
                    onPress={() => removeValue(line.name)}
                    style={[styles.rowRemove, { color: theme.textMuted }]}
                  >
                    ✕
                  </Text>
                )}
              </View>
              {openFormula === line.name && !line.isSystemDate && (
                <FormulaEditor
                  theme={theme}
                  name={line.name}
                  spec={formulas[line.name] ?? null}
                  vaultFormula={line.definition?.formula?.formule}
                  relPath={activeNote?.relPath ?? ""}
                  content={getContent ? getContent() : content}
                  onApply={(spec, computed) =>
                    setFormula(line.name, spec, computed)
                  }
                  onRemove={() => {
                    setFormula(line.name, null);
                    setOpenFormula(null);
                  }}
                  onClose={() => setOpenFormula(null)}
                />
              )}
            </Fragment>
          ))}

          <AddPropertyButton
            available={availableToAdd}
            onAdd={addValue}
            onCreateNew={async (name, type) => {
              await create(
                name,
                type,
                type === "options" || type === "multi-options" ? [] : undefined,
              );
              addValue(makePropertyDefinition(`new-${name}`, name, type));
            }}
            theme={theme}
          />
          <AddSupertagButton
            theme={theme}
            relPath={activeNote?.relPath ?? ""}
            supertags={allSupertags}
            matched={matchedSupertags}
            data={fieldData}
            body={bodyText}
            onCommitData={commitSupertagData}
            onApplyTemplate={(next, template) =>
              onChangeContent(
                applySupertagWithTemplate(
                  getContent ? getContent() : content,
                  fieldData,
                  next,
                  template,
                ),
              )
            }
          />
        </>
      )}
    </ScrollView>
  );
}

//////// 3. Les styles ////////////////////////////////////////////////////////////////////

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: 12,
    gap: 8,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: "600",
  },
  muted: {
    fontSize: 12,
    lineHeight: 18,
  },
  valueRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  valueLabel: {
    width: 70,
    fontSize: 12,
  },
  valueLabelInput: {
    width: 70,
    fontSize: 12,
    paddingVertical: 2,
    paddingHorizontal: 2,
  },
  readonlyValue: {
    flex: 1,
    fontSize: 12,
  },
  rowRemove: {
    paddingHorizontal: 4,
  },
});
