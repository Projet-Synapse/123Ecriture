import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { backlinkCountFor, vaultLinkIndex } from '../../lib/linkIndex';
import { getSharedVaultTree } from '../../lib/notes/useVaultTree';
import { MAX_PROPS_JSON } from '../../lib/linkIndex/noteLinks';
import { collectFiles } from '../../lib/linkIndex/vaultLinkIndex';
import { formulaContext } from '../../lib/properties/formulas/dynamicProperties';
import { formatValue, formulaOf, runVaultFormulaJob, type MassSummary } from '../../lib/properties/formulas/vaultFormulas';
import { useSyncStatus } from '../../lib/sync/SyncStatusContext';
import type { Theme } from '../../theme';
import { ConfirmDialog } from '../dialogs/ConfirmDialog';
import { SettingsToggle } from './SettingsToggle';

// ✒️ 123ECRITURE — components/settings/VaultFormulaSettings.tsx — fonction d'une propriété pour tout le coffre
//////////////////////////////////////////////////////////////////////////////
//
// Déplié sous une propriété de Paramètres → Gestion des propriétés (bouton
// « ƒ Fonction ») : formule par défaut de la propriété (enregistrée dans
// properties.json, synchronisée), option « Mettre à jour automatiquement »,
// et « Aperçu » → « Appliquer à N notes » avec confirmation.
// Voir lib/properties/formulas/vaultFormulas.ts pour la stratégie.
//
// Invariants :
//   • Rien n'est écrit dans les notes sans « Appliquer » + confirmation.
//   • Le travail tourne par tranches (l'interface reste fluide), avec
//     progression et bouton Arrêter ; quitter l'écran l'arrête aussi (les
//     notes déjà écrites le restent, le résumé le dit).
//   • Synchro : un cycle AVANT (récupère les versions distantes), écriture
//     HORS cycle (runSyncExclusive), puis UN cycle pour tout pousser — pas
//     de rafale de cycles ni de conflits en cours de route.
//
// SOMMAIRE :
//   1. Lecture des notes et contexte
//   2. VaultFormulaSettings
//   3. Styles
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Lecture des notes et contexte //////////////////////////////////////

async function listMarkdownNotes(): Promise<{ relPath: string; modifiedAt: number }[]> {
  const vault = typeof window !== 'undefined' ? window.vault : undefined;
  if (!vault) return [];
  return collectFiles(await getSharedVaultTree())
    .filter((f) => f.kind === 'markdown' && !f.relPath.startsWith('.trash/'))
    .map((f) => ({ relPath: f.relPath, modifiedAt: f.modifiedAt }));
}

function dateMs(value: unknown): number | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

//////// 2. VaultFormulaSettings //////////////////////////////////////////////

type Props = {
  theme: Theme;
  def: PropertyDefinition;
  onSave: (formula: PropertyFormula | null) => Promise<unknown>;
};

export function VaultFormulaSettings({ theme, def, onSave }: Props) {
  const saved = formulaOf(def);
  const { runSync, runSyncExclusive, cloudSyncConfigured } = useSyncStatus();
  const [formula, setFormula] = useState(saved?.formule ?? '');
  const [auto, setAuto] = useState(saved?.auto ?? false);
  const [busy, setBusy] = useState<'preview' | 'apply' | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [preview, setPreview] = useState<MassSummary | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // Quitter l'écran arrête le travail en cours (la note pourrait être
  // rouverte dans l'éditeur pendant qu'on l'écrit).
  useEffect(() => () => abortRef.current?.abort(), []);

  const dirty = formula.trim() !== (saved?.formule ?? '') || auto !== (saved?.auto ?? false);

  const run = useCallback(
    async (write: boolean): Promise<MassSummary | null> => {
      const vault = typeof window !== 'undefined' ? window.vault : undefined;
      const f = formula.trim();
      if (!vault || !f) return null;
      const controller = new AbortController();
      abortRef.current = controller;
      const notes = await listMarkdownNotes();
      const treeModified = new Map(notes.map((n) => [n.relPath, n.modifiedAt]));
      setProgress({ done: 0, total: notes.length });
      try {
        return await runVaultFormulaJob({
          relPaths: notes.map((n) => n.relPath),
          name: def.name,
          formula: f,
          readNote: (p) => vault.readNote(p),
        hasIndexedProperty: (relPath) => {
          const entry = vaultLinkIndex.getSnapshot().entries.get(relPath);
          if (!entry) return undefined;
          if (entry.fmKeys === undefined && entry.size >= MAX_PROPS_JSON) return undefined;
          return def.name in entry.data;
        },
          writeNote: write ? (p, c) => vault.writeNote(p, c) : undefined,
          ctxFor: async (relPath, body, data) => {
            const times = vault.getTimestamps ? await vault.getTimestamps(relPath).catch(() => null) : null;
            const now = Date.now();
            return {
              ...formulaContext(relPath, body, {
                createdAt: times?.createdAt ?? dateMs(data.created),
                modifiedAt: times?.modifiedAt ?? treeModified.get(relPath) ?? null,
              }, now),
              backlinks: backlinkCountFor(relPath),
            };
          },
          onProgress: (done, total) => setProgress({ done, total }),
          signal: controller.signal,
        });
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setProgress(null);
      }
    },
    [def.name, formula],
  );

  const save = async () => {
    setResult(null);
    await onSave(formula.trim() ? { formule: formula.trim(), auto } : null);
  };

  const doPreview = async () => {
    setResult(null);
    setPreview(null);
    setBusy('preview');
    try {
      setPreview(await run(false));
    } catch (error) {
      setResult('⚠️ Aperçu impossible : ' + String((error as Error)?.message ?? error));
    } finally {
      setBusy(null);
    }
  };

  const doApply = async () => {
    setBusy('apply');
    setResult(null);
    try {
      // Formule enregistrée d'abord : l'option auto et les autres appareils
      // voient la même formule que celle appliquée.
      if (dirty) await save();
      if (cloudSyncConfigured) await runSync('fonction-propriete-avant').catch(() => undefined);
      const summary = await runSyncExclusive(() => run(true));
      if (cloudSyncConfigured && summary && summary.written > 0) void runSync('fonction-propriete').catch(() => undefined);
      setPreview(null);
      if (summary) {
        const parts = [summary.written + ' note(s) mise(s) à jour'];
        if (summary.unchanged) parts.push(summary.unchanged + ' déjà à jour');
        if (summary.overridden.length) parts.push(summary.overridden.length + ' gardent leur propre formule');
        if (summary.errors.length) parts.push(summary.errors.length + ' en erreur (inchangées)');
        if (summary.failed.length) parts.push(summary.failed.length + ' écriture(s) échouée(s)');
        if (summary.reformatted) parts.push(summary.reformatted + ' frontmatter(s) réécrit(s) en entier (YAML inhabituel)');
        setResult((summary.aborted ? '⏹ Arrêté : ' : '✅ ') + parts.join(' · '));
      }
    } catch (error) {
      setResult('⚠️ Échec : ' + String((error as Error)?.message ?? error));
    } finally {
      setBusy(null);
    }
  };

  const muted = { color: theme.textMuted };
  return (
    <View style={[styles.box, { borderColor: theme.border }]}>
      <Text style={[styles.title, { color: theme.text }]}>ƒ Fonction de « {def.name} » pour tout le coffre</Text>
      <Text style={[styles.hint, muted]}>
        {'Même syntaxe que le ƒ d’une note (titre(), prop("x"), si(…), tp.file.last_modified_date(…)…). Elle s’applique ' +
          'aux notes qui ont déjà cette propriété ; une note qui a sa propre formule (ƒ dans la note) la garde.'}
      </Text>
      <TextInput
        value={formula}
        onChangeText={setFormula}
        placeholder={'ex. si(a_tag("fini"), "✅ terminé", "⏳ en cours")'}
        placeholderTextColor={theme.textMuted}
        multiline
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel={'Fonction de la propriété ' + def.name}
        style={[styles.input, { color: theme.text, borderColor: theme.border }]}
      />
      <SettingsToggle
        label="Mettre à jour automatiquement (à l’ouverture et à l’enregistrement de chaque note)"
        value={auto}
        onChange={setAuto}
        theme={theme}
      />
      <View style={styles.actions}>
        <Pressable
          onPress={() => void save()}
          disabled={!dirty || busy !== null}
          style={[styles.button, { borderColor: theme.border, opacity: dirty && !busy ? 1 : 0.5 }]}
        >
          <Text style={{ color: theme.text, fontSize: 12 }}>💾 Enregistrer</Text>
        </Pressable>
        <Pressable
          onPress={() => void doPreview()}
          disabled={!formula.trim() || busy !== null}
          style={[styles.button, { borderColor: theme.border, opacity: formula.trim() && !busy ? 1 : 0.5 }]}
        >
          <Text style={{ color: theme.text, fontSize: 12 }}>👁 Aperçu</Text>
        </Pressable>
        {saved && (
          <Pressable
            onPress={() => {
              setFormula('');
              setAuto(false);
              setPreview(null);
              void onSave(null);
            }}
            disabled={busy !== null}
            style={[styles.button, { borderColor: theme.border }]}
          >
            <Text style={{ color: theme.text, fontSize: 12 }}>Retirer la fonction</Text>
          </Pressable>
        )}
        {busy && (
          <Pressable onPress={() => abortRef.current?.abort()} style={[styles.button, { borderColor: theme.danger }]}>
            <Text style={{ color: theme.danger, fontSize: 12 }}>⏹ Arrêter</Text>
          </Pressable>
        )}
      </View>
      {progress && (
        <Text style={[styles.hint, muted]}>
          {busy === 'apply' ? '✍️ Application' : '🔎 Lecture du coffre'} : {progress.done} / {progress.total} notes
        </Text>
      )}
      {preview && (
        <View style={[styles.preview, { borderColor: theme.border }]}>
          <Text style={[styles.hint, { color: theme.text }]}>
            {preview.withProperty} note(s) ont « {def.name} » · {preview.changed} à mettre à jour · {preview.unchanged} déjà à
            jour
            {preview.overridden.length ? ' · ' + preview.overridden.length + ' gardent leur propre formule' : ''}
            {preview.errors.length ? ' · ' + preview.errors.length + ' en erreur' : ''}
            {preview.aborted ? ' (aperçu arrêté avant la fin)' : ''}
          </Text>
          {preview.samples.map((s) => (
            <Text key={s.relPath} style={[styles.sample, muted]} numberOfLines={2}>
              {s.relPath} : {formatValue(s.before)} → {formatValue(s.after)}
            </Text>
          ))}
          {preview.errors.slice(0, 3).map((e) => (
            <Text key={e.relPath} style={[styles.sample, { color: theme.danger }]} numberOfLines={2}>
              ⚠ {e.relPath} : {e.error}
            </Text>
          ))}
          {preview.overridden.slice(0, 3).map((p) => (
            <Text key={p} style={[styles.sample, muted]} numberOfLines={1}>
              ƒ {p} : formule propre à la note (prioritaire)
            </Text>
          ))}
          {preview.changed > 0 && !preview.aborted && (
            <Pressable
              onPress={() => setConfirming(true)}
              disabled={busy !== null}
              style={[styles.applyButton, { backgroundColor: theme.accent }]}
            >
              <Text style={styles.applyText}>Appliquer à {preview.changed} note(s)</Text>
            </Pressable>
          )}
        </View>
      )}
      {result && <Text style={[styles.hint, { color: theme.text }]}>{result}</Text>}
      {confirming && preview && (
        <ConfirmDialog
          theme={theme}
          title={'Mettre à jour « ' + def.name + ' » ?'}
          message={
            'La valeur de « ' + def.name + ' » sera recalculée et écrite dans ' + preview.changed +
            ' note(s). Seule cette propriété est modifiée ; le reste des notes ne change pas. Les notes déjà à jour, en erreur ou avec leur propre formule ne sont pas touchées.'
          }
          confirmLabel="Appliquer"
          onConfirm={() => {
            setConfirming(false);
            void doApply();
          }}
          onCancel={() => setConfirming(false)}
        />
      )}
    </View>
  );
}

//////// 3. Styles ////////////////////////////////////////////////////////////

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderRadius: 8, padding: 8, gap: 6, marginLeft: 4 },
  title: { fontSize: 12, fontWeight: '600' },
  hint: { fontSize: 11, lineHeight: 16 },
  input: { borderWidth: 1, borderRadius: 6, padding: 6, fontSize: 12, fontFamily: 'monospace', minHeight: 40 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  button: { borderWidth: 1, borderRadius: 6, paddingVertical: 5, paddingHorizontal: 8 },
  preview: { borderWidth: 1, borderRadius: 6, padding: 6, gap: 3 },
  sample: { fontSize: 11, fontFamily: 'monospace' },
  applyButton: { borderRadius: 6, paddingVertical: 7, paddingHorizontal: 10, alignSelf: 'flex-start', marginTop: 4 },
  applyText: { color: '#fff', fontSize: 12, fontWeight: '600' },
});
