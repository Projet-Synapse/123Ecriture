import { useCallback, useEffect, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';

import type { Theme } from '../../theme';
import {
  CODE_LANGUAGE_CHOICES,
  EXPLORER_CREATE_ITEMS,
  computeCreateMenuPosition,
  type ExplorerCreateActionId,
  type MenuAnchor,
} from '../../lib/explorer/createMenu';

// ✒️ 123ECRITURE — components/vault/ExplorerCreateMenu.tsx — menu thématique du bouton « + »
//////////////////////////////////////////////////////////////////////////////
//
// Remplace le menu natif noir (Electron) / ActionMenu générique pour le bouton
// « + » de l'explorateur : popover intégré à l'application, cohérent avec le
// thème (clair/sombre + couleur d'accent) et doté d'un emoji par entrée.
// Inclut le sous-menu de choix de langage pour « Nouveau fichier de code… ».
//
//////////////////////////////////////////////////////////////////////////////

const POPOVER_WIDTH = 264;
const POPOVER_ESTIMATED_HEIGHT = 310;
const LANGUAGE_ESTIMATED_HEIGHT = 380;

type Props = {
  visible: boolean;
  anchor: MenuAnchor | null;
  theme: Theme;
  pasteLabel?: string | null;
  onSelectAction: (action: ExplorerCreateActionId | 'paste') => void;
  onSelectCodeLanguage: (ext: string) => void;
  onClose: () => void;
};

export function ExplorerCreateMenu(props: Props) {
  if (!props.visible) return null;
  return <ExplorerCreateMenuContent {...props} />;
}

function ExplorerCreateMenuContent({
  anchor,
  theme,
  pasteLabel,
  onSelectAction,
  onSelectCodeLanguage,
  onClose,
}: Props) {
  const [step, setStep] = useState<'root' | 'code'>('root');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const { width: winWidth, height: winHeight } = useWindowDimensions();

  const handleClose = useCallback(() => {
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (step === 'code') setStep('root');
        else handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [step, handleClose]);

  const isDesktopPopover = Platform.OS === 'web' && anchor !== null && winWidth >= 560;
  const estimatedHeight = step === 'code' ? LANGUAGE_ESTIMATED_HEIGHT : POPOVER_ESTIMATED_HEIGHT;
  const pos =
    isDesktopPopover && anchor
      ? computeCreateMenuPosition(
          anchor,
          { width: winWidth, height: winHeight },
          { width: POPOVER_WIDTH, height: estimatedHeight },
        )
      : null;

  const accentTint = `${theme.accent}1f`;
  const accentSoft = `${theme.accent}14`;

  const cardContent = (
    <Pressable
      onPress={(e) => e.stopPropagation()}
      accessibilityRole="menu"
      style={[
        styles.card,
        pos
          ? [
              styles.popoverCard,
              {
                left: pos.left,
                top: pos.top,
                width: POPOVER_WIDTH,
                backgroundColor: theme.surface,
                borderColor: theme.border,
              },
            ]
          : [
              styles.sheetCard,
              {
                backgroundColor: theme.surface,
                borderColor: theme.border,
              },
            ],
      ]}
    >
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        {step === 'code' ? (
          <Pressable
            onPress={() => setStep('root')}
            accessibilityLabel="Retour au menu de création"
            style={({ pressed }) => [
              styles.backBtn,
              { backgroundColor: pressed ? accentTint : accentSoft },
            ]}
          >
            <Text style={[styles.backBtnText, { color: theme.accent }]}>← Retour</Text>
          </Pressable>
        ) : (
          <View style={[styles.headerDot, { backgroundColor: theme.accent }]} />
        )}
        <Text style={[styles.headerTitle, { color: theme.textMuted }]} numberOfLines={1}>
          {step === 'code' ? 'Quel langage ?' : 'Créer dans le coffre'}
        </Text>
      </View>

      {step === 'root' ? (
        <View style={styles.list}>
          {EXPLORER_CREATE_ITEMS.map((item) => {
            const hovered = hoveredId === item.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="menuitem"
                accessibilityLabel={item.label}
                onHoverIn={() => setHoveredId(item.id)}
                onHoverOut={() => setHoveredId((cur) => (cur === item.id ? null : cur))}
                onPress={() => {
                  if (item.id === 'new-code') {
                    setStep('code');
                  } else {
                    onSelectAction(item.id);
                    handleClose();
                  }
                }}
                style={({ pressed }) => [
                  styles.row,
                  (hovered || pressed) && {
                    backgroundColor: accentTint,
                    borderColor: `${theme.accent}44`,
                  },
                ]}
              >
                <View style={[styles.iconBadge, { backgroundColor: accentSoft }]}>
                  <Text style={styles.iconText}>{item.icon}</Text>
                </View>
                <Text style={[styles.rowLabel, { color: theme.text }]} numberOfLines={1}>
                  {item.label}
                </Text>
                {item.badge ? (
                  <Text style={[styles.badge, { color: theme.textMuted, borderColor: theme.border }]}>
                    {item.badge}
                  </Text>
                ) : item.hasSubmenu ? (
                  <Text style={[styles.chevron, { color: theme.accent }]}>▸</Text>
                ) : null}
              </Pressable>
            );
          })}

          {pasteLabel ? (
            <>
              <View style={[styles.divider, { backgroundColor: theme.border }]} />
              <Pressable
                accessibilityRole="menuitem"
                accessibilityLabel={pasteLabel}
                onHoverIn={() => setHoveredId('paste')}
                onHoverOut={() => setHoveredId((cur) => (cur === 'paste' ? null : cur))}
                onPress={() => {
                  onSelectAction('paste');
                  handleClose();
                }}
                style={({ pressed }) => [
                  styles.row,
                  (hoveredId === 'paste' || pressed) && {
                    backgroundColor: accentTint,
                    borderColor: `${theme.accent}44`,
                  },
                ]}
              >
                <View style={[styles.iconBadge, { backgroundColor: accentSoft }]}>
                  <Text style={styles.iconText}>📋</Text>
                </View>
                <Text style={[styles.rowLabel, { color: theme.text }]} numberOfLines={1}>
                  {pasteLabel}
                </Text>
              </Pressable>
            </>
          ) : null}
        </View>
      ) : (
        <ScrollView style={styles.languageScroll} contentContainerStyle={styles.list}>
          {CODE_LANGUAGE_CHOICES.map((lang) => {
            const hovered = hoveredId === lang.id;
            return (
              <Pressable
                key={lang.id}
                accessibilityRole="menuitem"
                accessibilityLabel={lang.label}
                onHoverIn={() => setHoveredId(lang.id)}
                onHoverOut={() => setHoveredId((cur) => (cur === lang.id ? null : cur))}
                onPress={() => {
                  onSelectCodeLanguage(lang.id);
                  handleClose();
                }}
                style={({ pressed }) => [
                  styles.row,
                  (hovered || pressed) && {
                    backgroundColor: accentTint,
                    borderColor: `${theme.accent}44`,
                  },
                ]}
              >
                <View style={[styles.iconBadge, { backgroundColor: accentSoft }]}>
                  <Text style={styles.iconText}>{lang.icon}</Text>
                </View>
                <Text style={[styles.rowLabel, { color: theme.text }]} numberOfLines={1}>
                  {lang.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {!pos ? (
        <Pressable
          onPress={handleClose}
          style={({ pressed }) => [
            styles.cancelBtn,
            { borderTopColor: theme.border },
            pressed && { backgroundColor: accentSoft },
          ]}
        >
          <Text style={[styles.cancelText, { color: theme.textMuted }]}>Annuler</Text>
        </Pressable>
      ) : null}
    </Pressable>
  );

  return (
    <Modal transparent visible animationType="fade" onRequestClose={handleClose}>
      <Pressable
        style={[
          styles.backdrop,
          pos ? styles.popoverBackdrop : styles.sheetBackdrop,
        ]}
        onPress={handleClose}
      >
        {cardContent}
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
  },
  popoverBackdrop: {
    backgroundColor: 'transparent',
  },
  sheetBackdrop: {
    backgroundColor: '#00000055',
    justifyContent: 'flex-end',
  },
  card: {
    borderWidth: 1,
    overflow: 'hidden',
  },
  popoverCard: {
    position: 'absolute',
    borderRadius: 12,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 10px 28px rgba(0,0,0,0.18)' } as unknown as object)
      : {
          shadowColor: '#000',
          shadowOpacity: 0.18,
          shadowRadius: 14,
          shadowOffset: { width: 0, height: 6 },
          elevation: 8,
        }),
  },
  sheetCard: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderBottomWidth: 0,
    paddingBottom: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: 1,
  },
  headerDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  headerTitle: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.2,
    flex: 1,
  },
  backBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  backBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  list: {
    padding: 6,
    gap: 2,
  },
  languageScroll: {
    maxHeight: 320,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 7,
    paddingHorizontal: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  iconBadge: {
    width: 28,
    height: 28,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconText: {
    fontSize: 15,
  },
  rowLabel: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '500',
  },
  badge: {
    fontSize: 10.5,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
    overflow: 'hidden',
  },
  chevron: {
    fontSize: 13,
    fontWeight: '700',
  },
  divider: {
    height: 1,
    marginVertical: 4,
    marginHorizontal: 6,
  },
  cancelBtn: {
    marginTop: 4,
    borderTopWidth: 1,
    paddingVertical: 12,
    alignItems: 'center',
  },
  cancelText: {
    fontSize: 14,
    fontWeight: '500',
  },
});
