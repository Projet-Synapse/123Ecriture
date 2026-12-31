import { useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import {
  PROTECTED_SETTINGS_IDS,
  reorderItemBySlot,
  reorderVisibleItems,
  resolveActiveSectionId,
  resolveNavItems,
  shiftItemInOrder,
  toggleHiddenItem,
} from '../lib/ui/navigationLayout';
import { SETTINGS_SECTIONS, type SettingsSectionId } from '../lib/ui/settingsSections';
import { usePreferences } from '../preferences/PreferencesContext';
import { AboutSection } from './settings/AboutSection';
import { ShortcutsSection } from './settings/ShortcutsSection';
import { AccountSyncSection } from './settings/AccountSyncSection';
import { EditorSection } from './settings/EditorSection';
import { FilesLinksSection } from './settings/FilesLinksSection';
import { NavigationCustomizationSection } from './settings/NavigationCustomizationSection';
import { TemplatesSection } from './settings/TemplatesSection';
import { AiGatewaySection, AiLockSection } from './settings/AiSection';
import { AiReportsSection } from './settings/AiReportsSection';
import { AiChatSection } from './settings/AiChatSection';
import { FormattingSection } from './settings/FormattingSection';
import { NotificationsSection } from './settings/NotificationsSection';
import { PersonalizationCard } from './PersonalizationCard';
import { PrivacyDataSection } from './settings/PrivacyDataSection';
import { PropertiesManagementSection } from './settings/PropertiesManagementSection';
import { SyncJournalSection } from './settings/SyncJournalSection';
import { ToolbarDragSource } from './settings/ToolbarDragSource';
import { TrashSection } from './settings/TrashSection';
import { SyncSettingsSection } from './settings/SyncSettingsSection';
import { DropInsertionLine, NavCustomizationList, useNavDragReorder } from './ui/NavDragList';

// ✒️ 123ECRITURE — components/SettingsScreen.tsx — l'écran Paramètres
//////////////////////////////////////////////////////////////////////////////
//
// Écran Paramètres : sous-navigation à 13 sections (voir
// apps/mobile/components/settings/). Rail latéral sur écran large / onglets
// scrollables sur écran étroit, avec réorganisation directe par
// glisser-déposer et mode « Personnaliser » pour afficher/masquer et
// réinitialiser les sections (Personnalisation de l'UI reste toujours
// accessible pour éviter tout verrouillage).
//
//////////////////////////////////////////////////////////////////////////////

const SETTINGS_WIDE_BREAKPOINT = 900;
const SETTINGS_DEFAULT_IDS = SETTINGS_SECTIONS.map((section) => section.id);

function renderSection(id: SettingsSectionId) {
  switch (id) {
    case 'personalization':
      return (
        <>
          <PersonalizationCard />
          <NavigationCustomizationSection />
        </>
      );
    case 'coffres':
      return (
        <>
          <SyncSettingsSection />
          <AccountSyncSection part="vaults" />
          <SyncJournalSection />
        </>
      );
    case 'account':
      return <AccountSyncSection />;
    case 'journal':
      return <TrashSection />;
    case 'files':
      return (
        <FilesLinksSection />
      );
    case 'templates':
      return <TemplatesSection />;
    case 'formatting':
      return <FormattingSection />;
    case 'ai':
      return (
        <>
          <AiGatewaySection />
          <AiReportsSection />
          <AiChatSection />
          <AiLockSection />
        </>
      );
    case 'editor':
      return <EditorSection />;
    case 'properties':
      return <PropertiesManagementSection />;
    case 'notifications':
      return <NotificationsSection />;
    case 'privacy':
      return <PrivacyDataSection />;
    case 'shortcuts':
      return <ShortcutsSection />;
    case 'about':
      return <AboutSection />;
  }
}

export function SettingsScreen() {
  const {
    theme,
    preferences,
    setSettingsSectionOrder,
    setHiddenSettingsSections,
    resetSettingsLayout,
  } = usePreferences();
  const { width } = useWindowDimensions();
  const isWide = width >= SETTINGS_WIDE_BREAKPOINT;
  const [activeSection, setActiveSection] = useState<SettingsSectionId>('personalization');
  const [customizing, setCustomizing] = useState(false);

  const settingsLayout = useMemo(
    () =>
      resolveNavItems(
        SETTINGS_SECTIONS,
        preferences.settingsSectionOrder,
        preferences.hiddenSettingsSections,
        PROTECTED_SETTINGS_IDS,
      ),
    [preferences.settingsSectionOrder, preferences.hiddenSettingsSections],
  );
  const visibleSections = settingsLayout.visible;
  const visibleIds = useMemo(() => visibleSections.map((section) => section.id), [visibleSections]);

  // Si la section active vient d'être masquée, bascule proprement vers la
  // première section visible sans effet synchrone.
  const effectiveActiveSection = resolveActiveSectionId(
    activeSection,
    visibleIds,
    'personalization',
  ) as SettingsSectionId;

  const dnd = useNavDragReorder({
    itemIds: visibleIds,
    orientation: isWide ? 'vertical' : 'horizontal',
    onReorderSlot: (draggedId, slot) => {
      const nextOrder = reorderVisibleItems(
        settingsLayout.order,
        SETTINGS_DEFAULT_IDS,
        visibleIds,
        draggedId,
        slot,
      );
      void setSettingsSectionOrder(nextOrder);
    },
  });

  const customizePanel = (
    <NavCustomizationList
      items={settingsLayout.all}
      isCustomized={settingsLayout.isCustomized}
      theme={theme}
      compact={isWide}
      onReorderSlot={(draggedId, slot) => {
        const nextOrder = reorderItemBySlot(settingsLayout.order, SETTINGS_DEFAULT_IDS, draggedId, slot);
        void setSettingsSectionOrder(nextOrder);
      }}
      onShift={(id, direction) => {
        const nextOrder = shiftItemInOrder(settingsLayout.order, SETTINGS_DEFAULT_IDS, id, direction);
        void setSettingsSectionOrder(nextOrder);
      }}
      onToggleVisible={(id) => {
        const nextHidden = toggleHiddenItem(
          settingsLayout.hidden,
          SETTINGS_DEFAULT_IDS,
          PROTECTED_SETTINGS_IDS,
          id,
        );
        void setHiddenSettingsSections(nextHidden);
      }}
      onReset={() => {
        void resetSettingsLayout();
      }}
      onDone={() => setCustomizing(false)}
    />
  );

  const nav = (
    <View
      style={[
        isWide ? styles.rail : styles.tabBar,
        { backgroundColor: theme.surface, borderColor: theme.border },
      ]}
    >
      {customizing && isWide ? (
        <ScrollView contentContainerStyle={styles.railContent} showsVerticalScrollIndicator={false}>
          {customizePanel}
        </ScrollView>
      ) : (
        <>
          <ScrollView
            horizontal={!isWide}
            showsHorizontalScrollIndicator={false}
            style={isWide ? styles.railScroll : undefined}
            contentContainerStyle={isWide ? styles.railContent : styles.tabBarContent}
          >
            {visibleSections.map((section, index) => {
              const isActive = section.id === effectiveActiveSection;
              const isDragging = dnd.draggedId === section.id;
              return (
                <View
                  key={section.id}
                  ref={dnd.registerItemRef(section.id)}
                  style={!isWide ? styles.tabItemWrap : undefined}
                >
                  {dnd.dropSlot === index ? (
                    <DropInsertionLine color={theme.accent} orientation={isWide ? 'vertical' : 'horizontal'} />
                  ) : null}
                  <ToolbarDragSource
                    mode="item"
                    onStart={(pt) => dnd.handleDragStart(section.id, pt)}
                    onMove={dnd.handleDragMove}
                    onEnd={(pt, cancelled) => dnd.handleDragEnd(section.id, pt, cancelled)}
                    onTap={() => setActiveSection(section.id)}
                    style={
                      Platform.OS === 'web'
                        ? ({ cursor: isDragging ? 'grabbing' : 'pointer', userSelect: 'none' } as never)
                        : undefined
                    }
                  >
                    {(arm) => (
                      <Pressable
                        onPress={() => setActiveSection(section.id)}
                        onLongPress={arm.onLongPress}
                        onPressOut={arm.onPressOut}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isActive }}
                        style={[
                          isWide ? styles.navItemWide : styles.navItemNarrow,
                          isActive && { backgroundColor: `${theme.accent}22` },
                          isDragging && styles.navItemDragging,
                        ]}
                      >
                        <Text style={styles.navIcon}>{section.icon}</Text>
                        <Text
                          style={[
                            styles.navLabel,
                            { color: isActive ? theme.accent : theme.textMuted },
                            !isWide && styles.navLabelNarrow,
                          ]}
                          numberOfLines={isWide ? 2 : 1}
                        >
                          {section.label}
                        </Text>
                      </Pressable>
                    )}
                  </ToolbarDragSource>
                </View>
              );
            })}
            {dnd.dropSlot === visibleSections.length ? (
              <DropInsertionLine color={theme.accent} orientation={isWide ? 'vertical' : 'horizontal'} />
            ) : null}
            {!isWide ? (
              <Pressable
                onPress={() => setCustomizing((prev) => !prev)}
                accessibilityRole="button"
                accessibilityLabel="Personnaliser les sections des paramètres"
                style={[styles.navItemNarrow, { borderWidth: 1, borderColor: theme.border }]}
              >
                <Text style={styles.navIcon}>✏️</Text>
                <Text style={[styles.navLabel, styles.navLabelNarrow, { color: theme.textMuted }]} numberOfLines={1}>
                  {customizing ? 'Fermer' : 'Gérer'}
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>
          {isWide ? (
            <View style={[styles.railFooter, { borderColor: theme.border }]}>
              <Pressable
                onPress={() => setCustomizing(true)}
                accessibilityRole="button"
                accessibilityLabel="Personnaliser les sections des paramètres"
                style={styles.customizeToggle}
              >
                <Text style={[styles.customizeToggleText, { color: theme.textMuted }]}>
                  ✏️ Personnaliser les sections
                </Text>
              </Pressable>
            </View>
          ) : null}
        </>
      )}
      {customizing && !isWide ? (
        <View style={[styles.narrowCustomizeBox, { borderColor: theme.border }]}>{customizePanel}</View>
      ) : null}
    </View>
  );

  return (
    <View style={[styles.root, isWide ? styles.rowLayout : styles.columnLayout]}>
      {isWide && nav}
      <ScrollView style={styles.content} contentContainerStyle={styles.contentContainer}>
        {!isWide && nav}
        {renderSection(effectiveActiveSection)}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
  },
  rowLayout: {
    flexDirection: 'row',
  },
  columnLayout: {
    flexDirection: 'column',
  },
  rail: {
    width: 240,
    borderRightWidth: 1,
    paddingTop: 16,
    paddingBottom: 8,
  },
  railScroll: {
    flex: 1,
  },
  railContent: {
    gap: 2,
    paddingBottom: 8,
  },
  railFooter: {
    borderTopWidth: 1,
    paddingTop: 8,
    paddingHorizontal: 8,
  },
  customizeToggle: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 7,
    alignItems: 'center',
  },
  customizeToggleText: {
    fontSize: 12,
    fontWeight: '500',
  },
  narrowCustomizeBox: {
    borderTopWidth: 1,
    padding: 12,
  },
  tabBar: {
    borderBottomWidth: 1,
  },
  tabBarContent: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'center',
  },
  tabItemWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  navItemWide: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 8,
    marginHorizontal: 8,
  },
  navItemNarrow: {
    alignItems: 'center',
    gap: 2,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  navItemDragging: {
    opacity: 0.45,
  },
  navIcon: {
    fontSize: 16,
  },
  navLabel: {
    fontSize: 13,
    fontWeight: '500',
  },
  navLabelNarrow: {
    fontSize: 10,
    maxWidth: 72,
    textAlign: 'center',
  },
  content: {
    flex: 1,
  },
  contentContainer: {
    padding: 24,
    gap: 16,
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
  },
});
