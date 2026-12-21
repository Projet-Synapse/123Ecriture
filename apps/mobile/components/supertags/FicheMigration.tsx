import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { errorMessage } from '../../lib/errorMessage';
import { useVaultLinkIndex } from '../../lib/linkIndex';
import { migrateFieldsToBlock } from '../../lib/supertags/dataBlock';
import { foldTag, resolveFields, type Supertag } from '../../lib/supertags/supertags';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/supertags/FicheMigration.tsx — migration frontmatter → bloc « fiche »
//////////////////////////////////////////////////////////////////////////////
//
// Action EXPLICITE (section Supertags) : déplace les valeurs de champs de
// supertags encore écrites dans le frontmatter vers le bloc « fiche » de la
// note (lib/supertags/dataBlock → migrateFieldsToBlock).
//
// Invariants :
//   • Rien d'automatique : 1) « Analyser » lit seulement les notes candidates
//     (repérées par l'index, pas de parcours du coffre), 2) aperçu du nombre
//     de notes, 3) confirmation, 4) copie de CHAQUE fichier modifié dans
//     .123ecriture/sauvegardes/fiches-<date>/ AVANT de l'écrire.
//   • Clés techniques (tags, aliases, dates système, _formules…) jamais
//     déplacées. Une note qui a changé entre l'analyse et l'écriture est
//     relue et recalculée juste avant d'être écrite.
//
//////////////////////////////////////////////////////////////////////////////

type Plan = { relPath: string; moved: string[] };

export function backupFolderName(date: Date): string {
  return 'fiches-' + date.toISOString().replace(/[:.]/g, '-').slice(0, 19);
}

export function FicheMigration({ theme, supertags }: { theme: Theme; supertags: readonly Supertag[] }) {
  const index = useVaultLinkIndex();
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  // Noms de champs (minuscules) par nom de supertag replié.
  const fieldsByTag = useMemo(() => {
    const out = new Map<string, Set<string>>();
    for (const t of supertags) out.set(foldTag(t.name), new Set(resolveFields(supertags, t.id).map((f) => f.name.toLowerCase())));
    return out;
  }, [supertags]);

  const candidates = useMemo(() => {
    const out: { relPath: string; names: Set<string> }[] = [];
    for (const [relPath, entry] of index.entries) {
      const names = new Set<string>();
      for (const tag of entry.tags) for (const n of fieldsByTag.get(foldTag(tag)) ?? []) names.add(n);
      if (names.size === 0) continue;
      // Seules les valeurs encore dans le frontmatter comptent (les notes déjà
      // migrées ne sont plus proposées). Anciens caches : toutes les clés.
      const keys = entry.fmKeys ?? Object.keys(entry.data);
      if (keys.some((k) => names.has(k.toLowerCase()))) out.push({ relPath, names });
    }
    return out;
  }, [index.entries, fieldsByTag]);

  const vault = typeof window === 'undefined' ? undefined : window.vault;

  const analyse = async () => {
    if (!vault) return;
    setBusy(true);
    setMessage(null);
    setConfirm(false);
    try {
      const results = new Array<Plan | null>(candidates.length).fill(null);
      let cursor = 0;
      const worker = async () => {
        while (cursor < candidates.length) {
          const idx = cursor++;
          const c = candidates[idx];
          const res = migrateFieldsToBlock(await vault.readNote(c.relPath), c.names);
          if (res) results[idx] = { relPath: c.relPath, moved: res.moved };
        }
      };
      await Promise.all(Array.from({ length: Math.min(8, Math.max(1, candidates.length)) }, worker));
      setPlans(results.filter((item): item is Plan => item !== null));
    } catch (e) {
      setMessage('Analyse impossible : ' + errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const migrate = async () => {
    if (!vault || !plans) return;
    setBusy(true);
    const folder = '.123ecriture/sauvegardes/' + backupFolderName(new Date());
    let done = 0;
    try {
      for (const p of plans) {
        const names = candidates.find((c) => c.relPath === p.relPath)?.names;
        if (!names) continue;
        const original = await vault.readNote(p.relPath);
        const res = migrateFieldsToBlock(original, names);
        if (!res) continue;
        await vault.writeNote(folder + '/' + p.relPath, original);
        await vault.writeNote(p.relPath, res.content);
        done += 1;
      }
      setMessage(done + ' note(s) migrée(s). Sauvegarde des originaux : ' + folder);
      setPlans(null);
    } catch (e) {
      setMessage('Migration interrompue après ' + done + ' note(s) : ' + errorMessage(e) + '. Originaux dans ' + folder);
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  if (candidates.length === 0 && !message) return null;
  const keyCount = plans?.reduce((n, p) => n + p.moved.length, 0) ?? 0;

  return (
    <View style={[styles.box, { borderColor: theme.border }]}>
      <Text style={[styles.title, { color: theme.text }]}>🗂️ Fiches : valeurs encore dans le frontmatter</Text>
      <Text style={[styles.muted, { color: theme.textMuted }]}>
        Les champs des supertags vivent maintenant dans une fiche en tête de la note. Les valeurs encore dans le frontmatter restent lues. « Analyser » vérifie les {candidates.length} note(s) à supertags qui ont des valeurs ; la migration les déplace dans la fiche, après sauvegarde, sans jamais toucher aux clés techniques.
      </Text>
      {plans === null ? (
        <Pressable disabled={busy || !vault} onPress={() => void analyse()} accessibilityRole="button" style={[styles.button, { borderColor: theme.accent }]}>
          <Text style={{ color: theme.accent, fontSize: 12 }}>{busy ? 'Analyse…' : 'Analyser'}</Text>
        </Pressable>
      ) : plans.length === 0 ? (
        <Text style={[styles.muted, { color: theme.textMuted }]}>Rien à migrer.</Text>
      ) : (
        <View style={styles.row}>
          <Pressable
            disabled={busy}
            onPress={() => (confirm ? void migrate() : setConfirm(true))}
            accessibilityRole="button"
            style={[styles.button, { borderColor: confirm ? theme.danger : theme.accent }]}
          >
            <Text style={{ color: confirm ? theme.danger : theme.accent, fontSize: 12 }}>
              {busy ? 'Migration…' : confirm ? 'Confirmer : sauvegarder puis migrer ' + plans.length + ' note(s)' : 'Migrer ' + plans.length + ' note(s) (' + keyCount + ' valeur(s))'}
            </Text>
          </Pressable>
          <Pressable disabled={busy} onPress={() => { setPlans(null); setConfirm(false); }} accessibilityRole="button" style={[styles.button, { borderColor: theme.border }]}>
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>Annuler</Text>
          </Pressable>
        </View>
      )}
      {message && <Text style={[styles.muted, { color: theme.text }]}>{message}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderRadius: 8, padding: 8, gap: 6, marginVertical: 6 },
  title: { fontSize: 13, fontWeight: '700' },
  muted: { fontSize: 12 },
  row: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  button: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 5, alignSelf: 'flex-start' },
});
