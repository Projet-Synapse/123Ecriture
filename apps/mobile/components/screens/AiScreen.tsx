import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { appendTextToNote } from '../../lib/ai/aiInsert';
import { getAiOpenNote, subscribeAiOpenNote, type AiOpenNote } from '../../lib/ai/aiCurrentNote';
import type { AiNoteContext } from '../../lib/ai/aiChat';
import { getSharedVaultTree } from '../../lib/notes/useVaultTree';
import { splitFrontmatter } from '../../lib/properties/frontmatter';
import { notify } from '../../lib/notify/notify';
import { flattenNotes } from '../../lib/notes/vaultTree';
import { resolveWikilink } from '../../lib/notes/wikilinkResolution';
import { usePreferences } from '../../preferences/PreferencesContext';
import { AiPanel } from '../vault/AiPanel';

// ✒️ 123ECRITURE — components/screens/AiScreen.tsx — page de chat Assistant (section de la barre latérale)
//////////////////////////////////////////////////////////////////////////////
//
// Page plein écran pour discuter avec l’Assistant, dans la zone principale comme
// les autres sections. C'est le MÊME composant que le panneau 💬 de
// l'éditeur (AiPanel, variant « page ») : mêmes réglages (Paramètres →
// 🤖 IA / Passerelle), mêmes verrous 🔒 et permissions, lecture seule,
// Copier / Insérer au clic, conversations enregistrées dans
// `.123ecriture/ai-conversations.json`.
//
// Particularité : l'écran Notes (donc l'éditeur) n'est pas monté ici.
//   • « Note ouverte » = la dernière note ouverte, publiée par NotesScreen
//     (aiCurrentNote.ts) ; son contenu est relu depuis le coffre.
//   • « Insérer dans la note » AJOUTE la réponse à la fin de ce fichier
//     (clic obligatoire), faute de curseur.
//
//////////////////////////////////////////////////////////////////////////////

type Props = {
  onRequestOpenNote: (relPath: string) => void;
  onRequestOpenFolder: (relPath: string) => void;
  onOpenSettings: () => void;
};

export function AiScreen({ onRequestOpenNote, onRequestOpenFolder, onOpenSettings }: Props) {
  const { theme } = usePreferences();
  const [openNote, setOpenNote] = useState<AiOpenNote | null>(() => getAiOpenNote());
  // Contenu relu, associé au chemin lu : un contenu d'une autre note n'est jamais joint.
  const [loaded, setLoaded] = useState<{ relPath: string; body: string } | null>(null);

  useEffect(() => subscribeAiOpenNote(setOpenNote), []);

  const reload = useCallback(async (note: AiOpenNote | null) => {
    const vault = typeof window !== 'undefined' ? window.vault : undefined;
    if (!note || !vault?.readNote) return null;
    try {
      return splitFrontmatter(await vault.readNote(note.relPath)).body;
    } catch {
      return null; // note supprimée ou autre coffre : pas de note jointe
    }
  }, []);

  const relPath = openNote?.relPath;
  useEffect(() => {
    let cancelled = false;
    void reload(openNote).then((body) => {
      if (!cancelled) setLoaded(openNote && body !== null ? { relPath: openNote.relPath, body } : null);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seule la note (chemin) relance la lecture
  }, [relPath, reload]);

  // Note jointe seulement si elle a pu être lue : sinon « aucune ouverte ».
  const currentNote: AiNoteContext | null =
    openNote && loaded?.relPath === openNote.relPath ? { relPath: openNote.relPath, name: openNote.name, content: loaded.body } : null;

  const insertIntoNote = useCallback(
    async (text: string) => {
      const vault = typeof window !== 'undefined' ? window.vault : undefined;
      if (!openNote || !vault?.readNote || !vault.writeNote) {
        notify({ type: 'error', message: 'Insertion impossible : aucune note ouverte.' });
        return;
      }
      try {
        const raw = await vault.readNote(openNote.relPath);
        await vault.writeNote(openNote.relPath, appendTextToNote(raw, text));
        const body = await reload(openNote);
        setLoaded(body !== null ? { relPath: openNote.relPath, body } : null);
        notify({ type: 'success', message: `Ajouté à la fin de « ${openNote.name} »`, key: 'assistant-insert' });
      } catch {
        notify({ type: 'error', message: `Impossible d’écrire dans « ${openNote.name} ».`, key: 'assistant-insert' });
      }
    },
    [openNote, reload],
  );

  const openWikilink = useCallback(
    async (target: string) => {
      const vault = typeof window !== 'undefined' ? window.vault : undefined;
      if (!vault?.listTree) return;
      try {
        // Même résolution que le clic dans l'écran Notes (alias, ancre,
        // extension, chemin, casse) ; pas de création automatique ici.
        const found = resolveWikilink(target, flattenNotes(await getSharedVaultTree()), openNote?.relPath);
        if (found === 'self') return;
        if (found) onRequestOpenNote(found.relPath);
        else notify({ type: 'info', message: `Note « ${target} » introuvable.`, key: 'assistant-wikilink' });
      } catch {
        /* coffre indisponible */
      }
    },
    [onRequestOpenNote, openNote],
  );

  return (
    <View style={{ flex: 1, minHeight: 0, backgroundColor: theme.background }}>
      <AiPanel
        theme={theme}
        variant="page"
        currentNote={currentNote}
        onInsertIntoNote={(text) => void insertIntoNote(text)}
        onOpenWikilink={(target) => void openWikilink(target)}
        onOpenPath={(path, isFolder) => (isFolder ? onRequestOpenFolder(path) : onRequestOpenNote(path))}
        onOpenSettings={onOpenSettings}
      />
    </View>
  );
}
