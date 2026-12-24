import { useEffect, useState } from 'react';
import { Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import {
  attachmentKey,
  isExternalAttachment,
  type AiAttachmentRef,
  type AiExternalAttachmentRef,
} from '../../lib/ai/aiAttachments';
import { getCachedAiExternalFile, loadAiExternalFile } from '../../lib/ai/aiFileStorage';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/vault/AiAttachmentChips.tsx — pastilles et vignettes des pièces jointes
//////////////////////////////////////////////////////////////////////////////
//
// Affiche les pièces jointes dans le champ de saisie (compactes, avec croix
// de retrait) et dans la bulle de l'utilisatrice (vignettes plus grandes pour
// les images, cliquables pour agrandir). Les données binaires d'image sont
// relues depuis le stockage privé local (aiFileStorage), jamais depuis le
// JSON synchronisé des conversations.
//
//////////////////////////////////////////////////////////////////////////////

function formatSize(bytes: number): string {
  if (!bytes || bytes < 1024) return bytes ? `${bytes} o` : '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

function ImageThumb({
  item,
  theme,
  compact,
  onRemove,
  onPreview,
}: {
  item: AiExternalAttachmentRef;
  theme: Theme;
  compact: boolean;
  onRemove?: (key: string) => void;
  onPreview: (dataUrl: string, name: string) => void;
}) {
  const cachedUrl = getCachedAiExternalFile(item.id)?.dataUrl ?? null;
  const [loadedUrl, setLoadedUrl] = useState<{ id: string; url: string | null } | null>(null);
  const dataUrl = cachedUrl ?? (loadedUrl?.id === item.id ? loadedUrl.url : null);
  const missing = !cachedUrl && loadedUrl?.id === item.id && loadedUrl.url === null;

  useEffect(() => {
    if (cachedUrl) return;
    let alive = true;
    void loadAiExternalFile(item.id).then((loaded) => {
      if (!alive) return;
      setLoadedUrl({ id: item.id, url: loaded?.dataUrl ?? null });
    });
    return () => {
      alive = false;
    };
  }, [item.id, cachedUrl]);

  const boxSize = compact ? 54 : 112;

  return (
    <View style={[styles.thumbWrap, { borderColor: theme.border, backgroundColor: theme.background }]}>
      {dataUrl ? (
        <Pressable
          onPress={() => onPreview(dataUrl, item.name)}
          accessibilityRole="button"
          accessibilityLabel={`Voir l’image « ${item.name} »`}
        >
          <Image
            source={{ uri: dataUrl }}
            style={{ width: boxSize, height: boxSize, borderRadius: 6 }}
            resizeMode="cover"
          />
        </Pressable>
      ) : (
        <View style={[styles.thumbFallback, { width: boxSize, height: boxSize }]}>
          <Text style={{ fontSize: compact ? 16 : 22 }}>🖼️</Text>
          <Text style={{ color: theme.textMuted, fontSize: 10, textAlign: 'center' }} numberOfLines={2}>
            {missing ? 'Autre appareil' : item.name}
          </Text>
        </View>
      )}
      {onRemove ? (
        <Pressable
          onPress={() => onRemove(item.id)}
          accessibilityRole="button"
          accessibilityLabel={`Retirer « ${item.name} »`}
          hitSlop={6}
          style={[styles.thumbRemove, { backgroundColor: theme.surface, borderColor: theme.border }]}
        >
          <Text style={{ color: theme.text, fontSize: 12, fontWeight: '700', lineHeight: 14 }}>×</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function AiAttachmentChips({
  items,
  theme,
  onRemove,
}: {
  items: readonly AiAttachmentRef[];
  theme: Theme;
  onRemove?: (key: string) => void;
}) {
  const [preview, setPreview] = useState<{ dataUrl: string; name: string } | null>(null);
  if (items.length === 0) return null;
  const compact = Boolean(onRemove);

  return (
    <>
      <View style={styles.chips} accessibilityLabel="Pièces jointes">
        {items.map((item) => {
          const key = attachmentKey(item);
          if (isExternalAttachment(item) && item.kind === 'image') {
            return (
              <ImageThumb
                key={key}
                item={item}
                theme={theme}
                compact={compact}
                onRemove={onRemove}
                onPreview={(dataUrl, name) => setPreview({ dataUrl, name })}
              />
            );
          }
          const icon = isExternalAttachment(item) ? '📄' : '📎';
          const sizeLabel = isExternalAttachment(item) && item.size > 0 ? ` (${formatSize(item.size)})` : '';
          return (
            <View key={key} style={[styles.chip, { borderColor: theme.border, backgroundColor: theme.background }]}>
              <Text style={{ color: theme.text, fontSize: 12 }} numberOfLines={1}>
                {icon} {item.name}{sizeLabel}
              </Text>
              {onRemove ? (
                <Pressable
                  onPress={() => onRemove(key)}
                  accessibilityRole="button"
                  accessibilityLabel={`Retirer « ${item.name} »`}
                  hitSlop={8}
                  style={styles.chipRemove}
                >
                  <Text style={{ color: theme.textMuted, fontSize: 13, fontWeight: '700' }}>×</Text>
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </View>
      {preview ? (
        <Modal visible transparent animationType="fade" onRequestClose={() => setPreview(null)}>
          <Pressable style={styles.modalBackdrop} onPress={() => setPreview(null)}>
            <View style={[styles.modalCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Image source={{ uri: preview.dataUrl }} style={styles.modalImg} resizeMode="contain" />
              <Text style={{ color: theme.text, fontSize: 12, marginTop: 8 }} numberOfLines={1}>
                {preview.name}
              </Text>
            </View>
          </Pressable>
        </Modal>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: 240,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  chipRemove: {
    paddingLeft: 2,
  },
  thumbWrap: {
    position: 'relative',
    borderRadius: 8,
    borderWidth: 1,
    padding: 2,
  },
  thumbFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 4,
    gap: 2,
  },
  thumbRemove: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 12,
    maxWidth: '92%',
    maxHeight: '88%',
    alignItems: 'center',
  },
  modalImg: {
    width: 480,
    height: 480,
    maxWidth: '100%',
    maxHeight: '75%',
  },
});
