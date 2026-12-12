import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { errorMessage } from '../../lib/errorMessage';
import { newSupertagId } from '../../lib/supertags';
import { applySupertagWithTemplate } from '../../lib/supertags/dataBlock';
import { applySupertagToData, type Supertag, type SupertagsFile } from '../../lib/supertags/supertags';
import { patchTemplate, setTemplates, templatesForTag, type SupertagTemplate } from '../../lib/supertags/templates';
import type { Theme } from '../../theme';
import { DraftTextField } from '../editors/DraftTextField';
import { TemplatePropagation } from './TemplatePropagation';

// ✒️ 123ECRITURE — components/supertags/TemplatesEditor.tsx — gabarits d'un supertag + « Nouvelle note »
//////////////////////////////////////////////////////////////////////////////
//
// Dans l'éditeur d'un supertag (section Supertags) : liste des gabarits
// (nom + squelette Markdown), ajout, suppression (avec confirmation), et
// création d'une note depuis la section avec choix du gabarit (ou aucun).
// La note créée porte le supertag, les valeurs par défaut et le LIEN vers
// son gabarit dans sa fiche (lib/supertags/dataBlock).
//
//////////////////////////////////////////////////////////////////////////////

type Run = (change: (f: SupertagsFile) => SupertagsFile) => Promise<boolean>;
const now = () => new Date().toISOString();

export function TemplatesEditor({ theme, supertags, tag, run, onOpenNote }: { theme: Theme; supertags: readonly Supertag[]; tag: Supertag; run: Run; onOpenNote?: (relPath: string) => void }) {
  const own = tag.templates ?? [];
  const offered = templatesForTag(supertags, tag.id);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [noteName, setNoteName] = useState('');
  const [picking, setPicking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const save = (list: SupertagTemplate[]) => void run((f) => setTemplates(f, tag.id, list, now()));
  const add = () => save([...own, { id: newSupertagId(), name: 'Gabarit ' + (own.length + 1), body: '## Description\n\n## Histoire\n', version: 1 }]);

  const createNote = async (template: SupertagTemplate | null) => {
    setPicking(false);
    setMessage(null);
    const vault = typeof window === 'undefined' ? undefined : window.vault;
    const name = noteName.trim();
    if (!vault || !name) return;
    try {
      const entry = await vault.createNote(name);
      const initial = await vault.readNote(entry.relPath).catch(() => '');
      const next = applySupertagToData({}, supertags, tag.id, null);
      await vault.writeNote(entry.relPath, applySupertagWithTemplate(initial, {}, next, template));
      setNoteName('');
      onOpenNote?.(entry.relPath);
    } catch (e) {
      setMessage('Création impossible : ' + errorMessage(e));
    }
  };

  return (
    <View style={styles.wrap}>
      <Text style={[styles.title, { color: theme.text }]}>📄 Gabarits</Text>
      {own.length === 0 && <Text style={[styles.muted, { color: theme.textMuted }]}>Aucun gabarit propre. Un gabarit est un squelette de note (titres, sections) proposé à l’ajout du supertag.</Text>}
      {own.map((t) => (
        <View key={t.id} style={[styles.card, { borderColor: theme.border }]}>
          <View style={styles.row}>
            <DraftTextField
              initialValue={t.name}
              onCommit={(v) => v.trim() && v.trim() !== t.name && save(patchTemplate(own, t.id, { name: v.trim() }))}
              theme={theme}
              style={[styles.input, styles.grow, { color: theme.text, borderColor: theme.border }]}
            />
            <Text style={[styles.muted, { color: theme.textMuted }]}>v{t.version}</Text>
            <Pressable
              onPress={() => (confirmDel === t.id ? (setConfirmDel(null), save(own.filter((x) => x.id !== t.id))) : setConfirmDel(t.id))}
              accessibilityRole="button"
              style={[styles.button, { borderColor: theme.danger }]}
            >
              <Text style={{ color: theme.danger, fontSize: 11 }}>{confirmDel === t.id ? 'Confirmer' : 'Supprimer'}</Text>
            </Pressable>
          </View>
          <TemplateBody theme={theme} value={t.body} onCommit={(body) => body !== t.body && save(patchTemplate(own, t.id, { body }))} />
          <TemplatePropagation theme={theme} supertags={supertags} tag={tag} template={t} />
        </View>
      ))}
      <Pressable onPress={add} accessibilityRole="button" style={[styles.button, styles.selfStart, { borderColor: theme.accent }]}>
        <Text style={{ color: theme.accent, fontSize: 12 }}>＋ Gabarit</Text>
      </Pressable>

      <Text style={[styles.title, { color: theme.text }]}>📝 Nouvelle note #{tag.name}</Text>
      <View style={styles.row}>
        <TextInput
          value={noteName}
          onChangeText={setNoteName}
          placeholder="Nom de la note"
          placeholderTextColor={theme.textMuted}
          style={[styles.input, styles.grow, { color: theme.text, borderColor: theme.border }]}
        />
        <Pressable
          disabled={!noteName.trim()}
          onPress={() => (offered.length > 0 ? setPicking((v) => !v) : void createNote(null))}
          accessibilityRole="button"
          style={[styles.button, { borderColor: theme.accent, opacity: noteName.trim() ? 1 : 0.5 }]}
        >
          <Text style={{ color: theme.accent, fontSize: 12 }}>Créer</Text>
        </Pressable>
      </View>
      {picking && (
        <View style={[styles.card, { borderColor: theme.border }]}>
          <Text style={[styles.muted, { color: theme.textMuted }]}>Choisir un gabarit :</Text>
          {offered.map(({ tag: from, template }) => (
            <Pressable key={template.id} onPress={() => void createNote(template)} accessibilityRole="button" style={styles.pick}>
              <Text style={{ color: theme.text, fontSize: 12 }}>📄 {template.name}{from.id !== tag.id ? ' (de #' + from.name + ')' : ''}</Text>
            </Pressable>
          ))}
          <Pressable onPress={() => void createNote(null)} accessibilityRole="button" style={styles.pick}>
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>Sans gabarit</Text>
          </Pressable>
        </View>
      )}
      {message && <Text style={[styles.muted, { color: theme.danger }]}>{message}</Text>}
    </View>
  );
}

// Squelette multiligne, enregistré à la sortie du champ (pas à chaque frappe).
function TemplateBody({ theme, value, onCommit }: { theme: Theme; value: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [base, setBase] = useState(value);
  if (value !== base) {
    setBase(value);
    setDraft(value);
  }
  return (
    <TextInput
      multiline
      value={draft}
      onChangeText={setDraft}
      onBlur={() => onCommit(draft)}
      placeholder="## Titre de section"
      placeholderTextColor={theme.textMuted}
      style={[styles.body, { color: theme.text, borderColor: theme.border }]}
    />
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6, marginTop: 8 },
  title: { fontSize: 12, fontWeight: '700' },
  muted: { fontSize: 11 },
  card: { borderWidth: 1, borderRadius: 6, padding: 6, gap: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  grow: { flex: 1 },
  input: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 4, fontSize: 12 },
  body: { borderWidth: 1, borderRadius: 6, padding: 6, minHeight: 80, fontSize: 12, fontFamily: 'monospace', textAlignVertical: 'top' },
  button: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
  selfStart: { alignSelf: 'flex-start' },
  pick: { paddingVertical: 6, paddingHorizontal: 6 },
});
