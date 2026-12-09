import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { listEllieModels, resolveEllieHttp } from '../../lib/ai/ellieClient';
import { modelButtonLabel, modelChoices } from '../../lib/ai/ellieModelLabel';
import type { AiChatSettings } from '../../lib/ai/ellieSettings';
import { placePopover, solidColor, type Rect } from '../../lib/ui/popover';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/vault/EllieModelPicker.tsx — bouton de choix du modèle
//////////////////////////////////////////////////////////////////////////////
//
// Bouton en bas à droite de la conversation, juste avant « Envoyer ». Il
// affiche le modèle actif (nom court) et ouvre un menu des modèles
// disponibles sur la source configurée (Ollama `/api/tags`, serveur
// compatible OpenAI `/v1/models`). Le choix est enregistré dans le même
// réglage que Paramètres › 🤖 IA / Passerelle (`aiChat.model`) et vaut pour
// les messages suivants.
//
//////////////////////////////////////////////////////////////////////////////

type Props = {
  theme: Theme;
  chat: AiChatSettings;
  onSelect: (model: string) => void;
};

const MENU_WIDTH = 280;
const ROW_HEIGHT = 40;

export function EllieModelPicker({ theme, chat, onSelect }: Props) {
  const screen = useWindowDimensions();
  const buttonRef = useRef<View>(null);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<Rect | null>(null);
  const [models, setModels] = useState<string[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      const found = await listEllieModels(chat, resolveEllieHttp());
      if (id !== requestRef.current) return;
      setModels(found);
    } catch (err) {
      if (id !== requestRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (id === requestRef.current) setLoading(false);
    }
  }, [chat]);

  const openMenu = () => {
    const node = buttonRef.current as (View & { measureInWindow?: View['measureInWindow'] }) | null;
    const show = () => {
      setOpen(true);
      void load();
    };
    if (node?.measureInWindow) {
      node.measureInWindow((x, y, width, height) => {
        setAnchor({ x, y, width, height });
        show();
      });
    } else {
      setAnchor(null);
      show();
    }
  };

  const close = () => setOpen(false);

  const pick = (model: string) => {
    if (model !== chat.model) onSelect(model);
    close();
  };

  const choices = modelChoices(models ?? [], chat.model);
  const width = Math.min(MENU_WIDTH, screen.width - 16);
  const rows = Math.max(1, choices.length);
  const estimated = 44 + rows * ROW_HEIGHT + (error || (models && models.length === 0) ? 48 : 0) + 12;
  const place = anchor
    ? placePopover(anchor, { width, height: Math.min(estimated, 360) }, { width: screen.width, height: screen.height })
    : { left: Math.max(8, (screen.width - width) / 2), top: 80, maxHeight: screen.height - 160 };
  const solid = solidColor(theme.surface, solidColor(theme.background, '#ffffff'));
  const label = modelButtonLabel(chat.model);

  return (
    <>
      <Pressable
        ref={buttonRef}
        onPress={openMenu}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={`Modèle : ${chat.model || 'aucun'}. Changer de modèle`}
        accessibilityState={{ expanded: open }}
        style={[styles.button, { borderColor: open ? theme.accent : theme.border }]}
      >
        <Text style={{ color: theme.text, fontSize: 12, fontWeight: '600', flexShrink: 1 }} numberOfLines={1}>
          {label}
        </Text>
        <Text style={{ color: theme.textMuted, fontSize: 10 }}>▾</Text>
      </Pressable>
      <Modal visible={open} transparent animationType="none" onRequestClose={close}>
        <Pressable style={styles.backdrop} onPress={close} accessibilityLabel="Fermer la liste des modèles" />
        <View
          style={[
            styles.menu,
            { left: place.left, top: place.top, width, maxHeight: place.maxHeight, backgroundColor: solid, borderColor: theme.border },
          ]}
          accessibilityLabel="Modèles disponibles"
        >
          <View style={styles.menuHeader}>
            <Text style={{ color: theme.text, fontSize: 13, fontWeight: '700', flex: 1 }}>Modèles disponibles</Text>
            <Pressable
              onPress={() => void load()}
              disabled={loading}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Actualiser la liste des modèles"
              style={{ opacity: loading ? 0.5 : 1, paddingHorizontal: 4 }}
            >
              <Text style={{ color: theme.accent, fontSize: 12, fontWeight: '600' }}>↻ Actualiser</Text>
            </Pressable>
          </View>
          {loading && models === null ? (
            <View style={styles.center}>
              <ActivityIndicator size="small" color={theme.accent} />
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>Chargement des modèles…</Text>
            </View>
          ) : null}
          {error ? (
            <Text style={{ color: theme.danger, fontSize: 12, paddingHorizontal: 10, paddingVertical: 6 }}>{error}</Text>
          ) : null}
          {!loading && !error && models && models.length === 0 ? (
            <Text style={{ color: theme.textMuted, fontSize: 12, paddingHorizontal: 10, paddingVertical: 6 }}>
              Aucun modèle listé. Vérifie que le serveur est lancé.
            </Text>
          ) : null}
          <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }}>
            {choices.map((model) => {
              const active = model === chat.model;
              const missing = models !== null && !models.includes(model);
              return (
                <Pressable
                  key={model}
                  onPress={() => pick(model)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={active ? `Modèle ${model}, actif` : `Utiliser le modèle ${model}`}
                  style={({ pressed }) => [styles.row, { backgroundColor: pressed || active ? `${theme.accent}22` : 'transparent' }]}
                >
                  <Text style={{ color: active ? theme.accent : theme.text, fontSize: 13, flex: 1 }} numberOfLines={2}>
                    {active ? '✓ ' : '   '}
                    {model}
                    {missing ? '  (non listé)' : ''}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 6,
    borderWidth: 1,
    minHeight: 36,
    maxWidth: 180,
  },
  backdrop: { ...StyleSheet.absoluteFill },
  menu: {
    position: 'absolute',
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 6,
    gap: 2,
  },
  menuHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 4, gap: 8 },
  center: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 10 },
  row: { minHeight: ROW_HEIGHT, justifyContent: 'center', paddingHorizontal: 10, paddingVertical: 8 },
});
