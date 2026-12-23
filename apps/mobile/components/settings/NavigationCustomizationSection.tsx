import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { SECTIONS } from '../../navigation';
import {
  PROTECTED_SETTINGS_IDS,
  PROTECTED_SIDEBAR_IDS,
  reorderItemBySlot,
  resolveNavItems,
  shiftItemInOrder,
  toggleHiddenItem,
} from '../../lib/ui/navigationLayout';
import { SETTINGS_SECTIONS } from '../../lib/ui/settingsSections';
import { usePreferences } from '../../preferences/PreferencesContext';
import { NavCustomizationList } from '../ui/NavDragList';
import { settingsStyles as s } from './settingsStyles';

// ✒️ 123ECRITURE — components/settings/NavigationCustomizationSection.tsx
//////////////////////////////////////////////////////////////////////////////
//
// Carte « Navigation et sections » affichée dans Paramètres → Personnalisation
// de l'UI : permet de réorganiser (glisser-déposer ou flèches) et d'afficher
// ou masquer les éléments de la barre latérale principale et les sections
// des Paramètres, avec réinitialisation dédiée.
//
//////////////////////////////////////////////////////////////////////////////

type TabKey = 'sidebar' | 'settings';

const SIDEBAR_DEFAULT_IDS = SECTIONS.map((section) => section.id);
const SETTINGS_DEFAULT_IDS = SETTINGS_SECTIONS.map((section) => section.id);

export function NavigationCustomizationSection() {
  const {
    theme,
    preferences,
    setSidebarOrder,
    setHiddenSidebarItems,
    resetSidebarLayout,
    setSettingsSectionOrder,
    setHiddenSettingsSections,
    resetSettingsLayout,
  } = usePreferences();

  const [activeTab, setActiveTab] = useState<TabKey>('sidebar');

  const sidebarLayout = useMemo(
    () =>
      resolveNavItems(
        SECTIONS,
        preferences.sidebarOrder,
        preferences.hiddenSidebarItems,
        PROTECTED_SIDEBAR_IDS,
      ),
    [preferences.sidebarOrder, preferences.hiddenSidebarItems],
  );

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

  return (
    <View style={[s.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <Text style={[s.cardTitle, { color: theme.text }]}>Navigation et sections</Text>
      <Text style={[s.hint, { color: theme.textMuted }]}>
        Glisse la poignée ⠿ (ou utilise ↑ / ↓) pour réorganiser, et coche/décoche pour afficher ou masquer. Les
        sections essentielles (🔒) restent toujours accessibles.
      </Text>

      <View style={s.row}>
        <Pressable
          onPress={() => setActiveTab('sidebar')}
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === 'sidebar' }}
          style={[
            s.modeButton,
            {
              borderColor: activeTab === 'sidebar' ? theme.accent : theme.border,
              backgroundColor: activeTab === 'sidebar' ? `${theme.accent}22` : 'transparent',
            },
          ]}
        >
          <Text style={{ color: activeTab === 'sidebar' ? theme.accent : theme.text, fontSize: 13, fontWeight: '600' }}>
            Barre latérale
          </Text>
        </Pressable>

        <Pressable
          onPress={() => setActiveTab('settings')}
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === 'settings' }}
          style={[
            s.modeButton,
            {
              borderColor: activeTab === 'settings' ? theme.accent : theme.border,
              backgroundColor: activeTab === 'settings' ? `${theme.accent}22` : 'transparent',
            },
          ]}
        >
          <Text style={{ color: activeTab === 'settings' ? theme.accent : theme.text, fontSize: 13, fontWeight: '600' }}>
            Sections des paramètres
          </Text>
        </Pressable>
      </View>

      {activeTab === 'sidebar' ? (
        <NavCustomizationList
          items={sidebarLayout.all}
          isCustomized={sidebarLayout.isCustomized}
          theme={theme}
          onReorderSlot={(draggedId, slot) => {
            const next = reorderItemBySlot(sidebarLayout.order, SIDEBAR_DEFAULT_IDS, draggedId, slot);
            void setSidebarOrder(next);
          }}
          onShift={(id, direction) => {
            const next = shiftItemInOrder(sidebarLayout.order, SIDEBAR_DEFAULT_IDS, id, direction);
            void setSidebarOrder(next);
          }}
          onToggleVisible={(id) => {
            const next = toggleHiddenItem(sidebarLayout.hidden, SIDEBAR_DEFAULT_IDS, PROTECTED_SIDEBAR_IDS, id);
            void setHiddenSidebarItems(next);
          }}
          onReset={() => {
            void resetSidebarLayout();
          }}
        />
      ) : (
        <NavCustomizationList
          items={settingsLayout.all}
          isCustomized={settingsLayout.isCustomized}
          theme={theme}
          onReorderSlot={(draggedId, slot) => {
            const next = reorderItemBySlot(settingsLayout.order, SETTINGS_DEFAULT_IDS, draggedId, slot);
            void setSettingsSectionOrder(next);
          }}
          onShift={(id, direction) => {
            const next = shiftItemInOrder(settingsLayout.order, SETTINGS_DEFAULT_IDS, id, direction);
            void setSettingsSectionOrder(next);
          }}
          onToggleVisible={(id) => {
            const next = toggleHiddenItem(
              settingsLayout.hidden,
              SETTINGS_DEFAULT_IDS,
              PROTECTED_SETTINGS_IDS,
              id,
            );
            void setHiddenSettingsSections(next);
          }}
          onReset={() => {
            void resetSettingsLayout();
          }}
        />
      )}
    </View>
  );
}
