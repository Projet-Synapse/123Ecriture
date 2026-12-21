import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { errorMessage } from '../../lib/errorMessage';
import { useVaultLinkIndex } from '../../lib/linkIndex';
import { fingerprint } from '../../lib/smartBlocks/rendu';
import { propagateNote } from '../../lib/supertags/propagation';
import { descendantIds, findSupertag, foldTag, type Supertag } from '../../lib/supertags/supertags';
import type { SupertagTemplate } from '../../lib/supertags/templates';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/supertags/TemplatePropagation.tsx — propagation en masse d'un gabarit lié
//////////////////////////////////////////////////////////////////////////////
//
// 1) « Analyser » : relit seulement les notes portant le supertag (repérées
//    par l'index) et garde celles liées à CE gabarit (fiche → gabarits).
// 2) Aperçu : par note, sections ajoutées (＋), déplacées (↕), conflits (⚠).
// 3) Confirmation explicite → copie de chaque fichier dans
//    .123ecriture/sauvegardes/gabarits-<date>/ PUIS écriture, et journal
//    .123ecriture/sauvegardes/derniere-propagation.json.
// 4) « Annuler la dernière propagation » : restaure les copies, sauf les
//    notes modifiées depuis (empreinte différente), qui sont signalées.
// Jamais de suppression de texte (lib/supertags/propagation).
//
//////////////////////////////////////////////////////////////////////////////

const JOURNAL = '.123ecriture/sauvegardes/derniere-propagation.json';
type Plan = { relPath: string; content: string; added: string[]; moved: string[]; conflicts: string[]; from: number };
type Journal = { folder: string; template: string; date: string; notes: { relPath: string; after: string }[]; annulee?: boolean };

export function TemplatePropagation({ theme, supertags, tag, template }: { theme: Theme; supertags: readonly Supertag[]; tag: Supertag; template: SupertagTemplate }) {
  const index = useVaultLinkIndex();
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const vault = typeof window === 'undefined' ? undefined : window.vault;

  const names = useMemo(() => {
    const out = new Set<string>();
    for (const id of [tag.id, ...descendantIds(supertags, tag.id)]) {
      const t = findSupertag(supertags, id);
      if (t) out.add(foldTag(t.name));
    }
    return out;
  }, [supertags, tag.id]);

  const analyse = async () => {
    if (!vault) return;
    setBusy(true);
    setMessage(null);
    try {
      const targets: string[] = [];
      for (const [relPath, entry] of index.entries) {
        if (entry.tags.some((t) => names.has(foldTag(t)))) targets.push(relPath);
      }
      const results = new Array<Plan | null>(targets.length).fill(null);
      let cursor = 0;
      const worker = async () => {
        while (cursor < targets.length) {
          const idx = cursor++;
          const relPath = targets[idx];
          const p = propagateNote(await vault.readNote(relPath), template);
          if (p && (p.changed || p.conflicts.length > 0)) {
            results[idx] = { relPath, content: p.content, added: p.added, moved: p.moved, conflicts: p.conflicts, from: p.linkedVersion };
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(8, Math.max(1, targets.length)) }, worker));
      setPlans(results.filter((item): item is Plan => item !== null));
    } catch (e) {
      setMessage('Analyse impossible : ' + errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (!vault || !plans) return;
    setBusy(true);
    const date = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const folder = '.123ecriture/sauvegardes/gabarits-' + date;
    const journal: Journal = { folder, template: template.id, date, notes: [] };
    try {
      for (const p of plans) {
        const original = await vault.readNote(p.relPath);
        const fresh = propagateNote(original, template);
        if (!fresh || !fresh.changed) continue;
        await vault.writeNote(folder + '/' + p.relPath, original);
        await vault.writeNote(p.relPath, fresh.content);
        journal.notes.push({ relPath: p.relPath, after: fingerprint(fresh.content) });
      }
      await vault.writeNote(JOURNAL, JSON.stringify(journal, null, 1));
      setMessage(journal.notes.length + ' note(s) mise(s) à jour. Sauvegarde : ' + folder);
      setPlans(null);
    } catch (e) {
      setMessage('Propagation interrompue après ' + journal.notes.length + ' note(s) : ' + errorMessage(e) + '. Originaux dans ' + folder);
      await vault.writeNote(JOURNAL, JSON.stringify(journal, null, 1)).catch(() => undefined);
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  const undo = async () => {
    if (!vault) return;
    setBusy(true);
    try {
      const journal = JSON.parse(await vault.readNote(JOURNAL)) as Journal;
      if (journal.annulee || journal.notes.length === 0) {
        setMessage('Aucune propagation à annuler.');
        return;
      }
      let restored = 0;
      const skipped: string[] = [];
      for (const n of journal.notes) {
        const current = await vault.readNote(n.relPath);
        if (fingerprint(current) !== n.after) { skipped.push(n.relPath); continue; }
        await vault.writeNote(n.relPath, await vault.readNote(journal.folder + '/' + n.relPath));
        restored += 1;
      }
      await vault.writeNote(JOURNAL, JSON.stringify({ ...journal, annulee: true }, null, 1));
      setMessage(restored + ' note(s) restaurée(s).' + (skipped.length ? ' Modifiées depuis, non restaurées : ' + skipped.join(', ') + ' (copies dans ' + journal.folder + ').' : ''));
    } catch {
      setMessage('Aucune propagation à annuler.');
    } finally {
      setBusy(false);
    }
  };

  const changed = plans?.filter((p) => p.added.length || p.moved.length || p.from !== template.version) ?? [];
  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <Pressable disabled={busy || !vault} onPress={() => void analyse()} accessibilityRole="button" style={[styles.button, { borderColor: theme.accent }]}>
          <Text style={{ color: theme.accent, fontSize: 11 }}>{busy && !plans ? 'Analyse…' : '⇉ Propager la v' + template.version + ' aux notes liées'}</Text>
        </Pressable>
        <Pressable disabled={busy || !vault} onPress={() => void undo()} accessibilityRole="button" style={[styles.button, { borderColor: theme.border }]}>
          <Text style={{ color: theme.textMuted, fontSize: 11 }}>↶ Annuler la dernière propagation</Text>
        </Pressable>
      </View>
      {plans && plans.length === 0 && <Text style={[styles.muted, { color: theme.textMuted }]}>Toutes les notes liées sont à jour.</Text>}
      {plans && plans.length > 0 && (
        <View style={[styles.box, { borderColor: theme.border }]}>
          <Text style={[styles.muted, { color: theme.text }]}>{plans.length} note(s) liée(s) concernée(s) — ajouts et réorganisations seulement, aucun texte supprimé :</Text>
          {plans.map((p) => (
            <Text key={p.relPath} style={[styles.muted, { color: theme.text }]} numberOfLines={3}>
              📝 {p.relPath.replace(/\.(md|mdx)$/i, '')} (v{p.from}){p.added.length ? '  ＋ ' + p.added.join(', ') : ''}{p.moved.length ? '  ↕ ' + p.moved.join(', ') : ''}
              {p.conflicts.map((c) => '  ⚠️ ' + c).join('')}
            </Text>
          ))}
          <View style={styles.row}>
            <Pressable disabled={busy || changed.length === 0} onPress={() => (confirm ? void apply() : setConfirm(true))} accessibilityRole="button" style={[styles.button, { borderColor: confirm ? theme.danger : theme.accent }]}>
              <Text style={{ color: confirm ? theme.danger : theme.accent, fontSize: 11 }}>{confirm ? 'Confirmer : sauvegarder puis modifier ' + changed.length + ' note(s)' : 'Appliquer à ' + changed.length + ' note(s)'}</Text>
            </Pressable>
            <Pressable disabled={busy} onPress={() => { setPlans(null); setConfirm(false); }} accessibilityRole="button" style={[styles.button, { borderColor: theme.border }]}>
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>Fermer</Text>
            </Pressable>
          </View>
        </View>
      )}
      {message && <Text style={[styles.muted, { color: theme.text }]}>{message}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 4 },
  row: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  box: { borderWidth: 1, borderRadius: 6, padding: 6, gap: 3 },
  muted: { fontSize: 11 },
  button: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
});
