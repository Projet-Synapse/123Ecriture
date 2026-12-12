import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { parseFrontmatter } from "../../lib/properties/frontmatter";
import {
  FORMULA_TRIGGERS,
  formulaContext,
  TRIGGER_LABELS,
  tryEvaluate,
  type FormulaSpec,
  type FormulaTrigger,
} from "../../lib/properties/formulas/dynamicProperties";
import type { Theme } from "../../theme";

// ✒️ 123ECRITURE — components/properties/FormulaEditor.tsx — édition de la formule d'une propriété dynamique
//////////////////////////////////////////////////////////////////////////////
//
// Panneau déplié sous une ligne de propriété (PropertiesPanel ET
// PropertiesBlock, desktop et mobile) quand on appuie sur ƒ : champ de
// formule, choix du déclencheur, APERÇU en direct du résultat (ou de
// l'erreur), aide avec exemples insérables d'un appui. « Appliquer » écrit
// la formule ET la valeur calculée en une seule écriture.
//
// SOMMAIRE :
//   1. Exemples de l'aide
//   2. FormulaEditor
//   3. Styles
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Exemples de l'aide ////////////////////////////////////////////////

export const FORMULA_EXAMPLES: { label: string; formula: string }[] = [
  {
    label: "Date de modification (Templater)",
    formula: '<% tp.file.last_modified_date("D MMMM YYYY - HH:mm") %>',
  },
  {
    label: "Date de création",
    formula: '<% tp.file.creation_date("YYYY-MM-DD") %>',
  },
  { label: "Aujourd'hui", formula: '<% tp.date.now("dddd D MMMM YYYY") %>' },
  { label: "Titre du fichier", formula: "<% tp.file.title %>" },
  { label: "Dossier", formula: "dossier()" },
  { label: "Nombre de mots", formula: "mots()" },
  { label: "Liens sortants", formula: "liens_sortants()" },
  {
    label: "Condition sur un tag",
    formula: 'si(a_tag("fini"), "✅ terminé", "⏳ en cours")',
  },
  {
    label: "Condition sur une propriété",
    formula:
      'si(prop("pages") >= 100 et non a_tag("brouillon"), "long", "court")',
  },
  {
    label: "Texte + valeur",
    formula: 'Mis à jour le <% tp.date.now("D MMM") %> · <% mots() %> mots',
  },
];

const HELP =
  "Expression seule, ou texte avec des balises <% … %> (comme Templater, sans JavaScript).\n" +
  "Dates : tp.date.now(format, jours), tp.file.creation_date(format), tp.file.last_modified_date(format), maintenant(), aujourdhui(), format_date(valeur, format), ajouter_jours(date, n), jours_entre(a, b).\n" +
  "Formats : YYYY MM M DD D MMMM MMM dddd ddd HH mm ss, [texte littéral].\n" +
  "Fichier : tp.file.title / titre(), tp.file.path / chemin(), tp.file.folder() / dossier(), mots(), caracteres(), liens_sortants(), tags.\n" +
  'Propriétés : prop("nom"), tp.frontmatter["nom"], a_prop("nom"), a_tag("tag").\n' +
  "Conditions : si(cond, alors, sinon), cond ? a : b, == != < <= > >=, et / ou / non (&& || !), contient(a, b), vide(x).\n" +
  "Texte/nombres : + - * / %, majuscules(), minuscules(), longueur(), arrondi(x, n), joindre(liste, sep).";

//////// 2. FormulaEditor /////////////////////////////////////////////////////

type Props = {
  theme: Theme;
  name: string;
  spec: FormulaSpec | null;
  relPath: string;
  content: string;
  onApply: (
    spec: FormulaSpec,
    computed: { value: unknown } | undefined,
  ) => void;
  onRemove: () => void;
  onClose: () => void;
  // Fonction de la propriété définie pour TOUT le coffre (Paramètres →
  // Gestion des propriétés) : affichée pour savoir laquelle s'applique —
  // la formule de la note, si elle existe, est prioritaire.
  vaultFormula?: string;
};

export function FormulaEditor({
  theme,
  name,
  spec,
  relPath,
  content,
  onApply,
  onRemove,
  onClose,
  vaultFormula,
}: Props) {
  const [formula, setFormula] = useState(spec?.formule ?? "");
  const [trigger, setTrigger] = useState<FormulaTrigger>(
    spec?.quand ?? "sauvegarde",
  );
  const [showHelp, setShowHelp] = useState(!spec);
  const [times, setTimes] = useState<{
    createdAt?: number;
    modifiedAt?: number;
  } | null>(null);

  // Dates réelles du fichier pour l'aperçu (desktop/web ; Android natif :
  // pas de pont → heure courante).
  useEffect(() => {
    let cancelled = false;
    const getter =
      typeof window !== "undefined" ? window.vault?.getTimestamps : undefined;
    if (getter) {
      void getter(relPath)
        .then((t) => {
          if (!cancelled) setTimes(t);
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [relPath]);

  const compute = useCallback(() => {
    const { data, body } = parseFrontmatter(content);
    const nowMs = Date.now();
    // Aperçu : la « date de modification » est celle qu'aura la note à la
    // prochaine sauvegarde (maintenant).
    const ctx = formulaContext(
      relPath,
      body,
      { createdAt: times?.createdAt, modifiedAt: nowMs },
      nowMs,
    );
    return tryEvaluate(formula, { ...ctx, properties: data });
  }, [content, formula, relPath, times]);
  const preview = useMemo(
    () => (formula.trim() ? compute() : null),
    [formula, compute],
  );

  const apply = () => {
    if (!formula.trim()) return;
    const result = compute();
    onApply(
      { formule: formula.trim(), quand: trigger },
      "value" in result ? { value: result.value } : undefined,
    );
  };

  return (
    <View
      style={[
        styles.box,
        { borderColor: theme.border, backgroundColor: theme.background },
      ]}
    >
      <Text style={[styles.title, { color: theme.text }]}>
        ƒ Formule de « {name} »
      </Text>
      {vaultFormula ? (
        <Text style={[styles.preview, { color: theme.textMuted }]} selectable>
          {spec
            ? "Fonction du coffre ignorée ici (cette note a sa propre formule, prioritaire) : "
            : "Fonction du coffre (Paramètres → Gestion des propriétés) : "}
          <Text style={{ fontFamily: "monospace" }}>{vaultFormula}</Text>
          {spec ? "" : " — une formule écrite ici la remplacerait pour cette note."}
        </Text>
      ) : null}
      <TextInput
        value={formula}
        onChangeText={setFormula}
        placeholder='ex. <% tp.file.last_modified_date("D MMMM YYYY - HH:mm") %>'
        placeholderTextColor={theme.textMuted}
        multiline
        autoCapitalize="none"
        autoCorrect={false}
        style={[styles.input, { color: theme.text, borderColor: theme.border }]}
      />
      <Text
        style={[
          styles.preview,
          {
            color:
              preview && "error" in preview ? theme.danger : theme.textMuted,
          },
        ]}
        selectable
      >
        {preview === null
          ? "Aperçu : écris une formule"
          : "error" in preview
            ? `⚠ ${preview.error}`
            : `= ${preview.value === null ? "(vide)" : Array.isArray(preview.value) ? preview.value.join(", ") : String(preview.value)}`}
      </Text>
      <View style={styles.chips}>
        {FORMULA_TRIGGERS.map((t) => (
          <Pressable
            key={t}
            onPress={() => setTrigger(t)}
            style={[
              styles.chip,
              {
                borderColor: t === trigger ? theme.accent : theme.border,
                backgroundColor:
                  t === trigger ? `${theme.accent}22` : "transparent",
              },
            ]}
          >
            <Text
              style={{
                color: t === trigger ? theme.accent : theme.textMuted,
                fontSize: 12,
              }}
            >
              {TRIGGER_LABELS[t]}
            </Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.actions}>
        <Pressable
          onPress={apply}
          disabled={!formula.trim()}
          style={[
            styles.button,
            {
              backgroundColor: theme.accent,
              opacity: formula.trim() ? 1 : 0.5,
            },
          ]}
        >
          <Text style={styles.buttonText}>
            {spec ? "Appliquer / ↻ Recalculer" : "Appliquer"}
          </Text>
        </Pressable>
        {spec && (
          <Pressable
            onPress={onRemove}
            style={[
              styles.button,
              { borderColor: theme.border, borderWidth: 1 },
            ]}
          >
            <Text style={{ color: theme.text, fontSize: 12 }}>
              Retirer la formule
            </Text>
          </Pressable>
        )}
        <Pressable onPress={() => setShowHelp((v) => !v)} style={styles.link}>
          <Text style={{ color: theme.accent, fontSize: 12 }}>
            {showHelp ? "Masquer l’aide" : "Aide ?"}
          </Text>
        </Pressable>
        <Pressable onPress={onClose} style={styles.link}>
          <Text style={{ color: theme.textMuted, fontSize: 12 }}>Fermer</Text>
        </Pressable>
      </View>
      {showHelp && (
        <View style={styles.help}>
          <Text style={[styles.helpText, { color: theme.textMuted }]}>
            {HELP}
          </Text>
          <Text style={[styles.helpText, { color: theme.text, marginTop: 6 }]}>
            Exemples (appuie pour insérer) :
          </Text>
          {FORMULA_EXAMPLES.map((ex) => (
            <Pressable key={ex.label} onPress={() => setFormula(ex.formula)}>
              <Text style={[styles.helpText, { color: theme.accent }]}>
                {ex.label} :{" "}
                <Text style={{ fontFamily: "monospace" }}>{ex.formula}</Text>
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

//////// 3. Styles ////////////////////////////////////////////////////////////

const styles = StyleSheet.create({
  box: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
    gap: 6,
    marginVertical: 4,
  },
  title: { fontSize: 12, fontWeight: "600" },
  input: {
    borderWidth: 1,
    borderRadius: 6,
    padding: 6,
    fontSize: 12,
    fontFamily: "monospace",
    minHeight: 40,
  },
  preview: { fontSize: 12 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    alignItems: "center",
  },
  button: { borderRadius: 6, paddingHorizontal: 10, paddingVertical: 5 },
  buttonText: { color: "#fff", fontSize: 12, fontWeight: "600" },
  link: { paddingHorizontal: 4, paddingVertical: 5 },
  help: { gap: 2 },
  helpText: { fontSize: 11, lineHeight: 16 },
});
