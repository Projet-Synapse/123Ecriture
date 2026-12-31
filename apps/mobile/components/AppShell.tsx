import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

import { sectionShortcutKey, type Section } from '../navigation';
import { useSyncStatus } from '../lib/sync/SyncStatusContext';
import {
  PROTECTED_SIDEBAR_IDS,
  reorderItemBySlot,
  reorderVisibleItems,
  resolveActiveSectionId,
  resolveNavItems,
  shiftItemInOrder,
  toggleHiddenItem,
} from '../lib/ui/navigationLayout';
import { scrollTargetForTab, tabBarOverflowHints } from '../lib/ui/tabBarScroll';
import { useResizablePanel } from '../lib/ui/useResizablePanel';
import { usePreferences } from '../preferences/PreferencesContext';
import { matchesShortcut } from '../lib/shortcuts/shortcutRegistry';
import { CommandPalette } from './CommandPalette';
import { ResizeHandle } from './ResizeHandle';
import { ToolbarDragSource } from './settings/ToolbarDragSource';
import { DropInsertionLine, NavCustomizationList, useNavDragReorder } from './ui/NavDragList';
import { VaultSwitcher } from './VaultSwitcher';

// ✒️ 123ECRITURE — components/AppShell.tsx — la coquille de navigation générale
//////////////////////////////////////////////////////////////////////////////
//
// Coquille de navigation générale de l'app : panneau de sections (Notes,
// Tâches, Calendrier...) + zone de contenu. Bascule automatiquement entre
// barre latérale (écrans larges : desktop/web/tablette) et barre d'onglets
// en bas (écrans étroits : téléphone) — un même composant pour toutes les
// plateformes, cohérent avec la vision « app multiplateforme » de
// docs/ARCHITECTURE.md. Présente sur TOUS les écrans (elle englobe
// `children`).
//
// Invariants du fichier :
//   • Le raccourci global Ctrl/Cmd+K de la palette de commandes vit ICI
//     (voir CommandPalette.tsx) : un seul écouteur clavier pour toute
//     l'app plutôt qu'un par écran. L'ÉDITEUR a priorité quand il a le
//     focus (son keymap Mod-k fait preventDefault) et NotesScreen
//     n'écoute pas Ctrl+K du tout — jamais deux palettes superposées.
//   • Les raccourcis clavier sont desktop uniquement : `typeof window` ne
//     suffit pas en natif (window existe sous Hermes, mais
//     window.addEventListener n'est pas une fonction).
//   • Alt+1..9 puis Alt+0 (10e section) sautent aux sections : Alt plutôt que Ctrl/Cmd, car
//     Mod-1..6 est DÉJÀ pris par les titres H1-H6 de l'éditeur — un
//     Alt+chiffre est libre partout dans l'app.
//   • Chaque écran gère son propre scroll interne : la coquille ne pose
//     JAMAIS de ScrollView vertical autour du contenu (imbrication =
//     casse de la chaîne flex:1 et molette capturée au mauvais niveau).
//   • Sur écran étroit, la barre d'onglets du bas défile horizontalement
//     (les onglets gardent leur largeur, l'onglet actif est ramené dans
//     le viewport, un dégradé signale qu'il en reste hors écran). La
//     barre latérale large n'est pas concernée.
//   • La nav large est redimensionnable/repliable au curseur
//     (lib/useResizablePanel.ts) ; la poignée est web/desktop uniquement.
//
// SOMMAIRE :
//   1. Les constantes et types partagés (breakpoint, NotesActions, Props)
//   2. AppShell — la coquille (nav, contenu, palette)
//   3. SyncStatusChip — la puce de statut de synchro
//   4. TabBarEdgeFade — dégradé d'indication de défilement
//   5. Les styles
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Les constantes et types partagés (breakpoint, NotesActions, Props) ////////////

const WIDE_BREAKPOINT = 720;

// "Nouvelle note"/"Nouveau dossier" ne concernent que l'écran Notes (voir
// NotesScreen.tsx) — enregistrées par lui auprès de App.tsx dès qu'il est
// monté, pour que CommandPalette (montée ICI, HORS de NotesScreen) puisse
// les proposer/déclencher sans que ce composant-coquille n'ait besoin de
// connaître l'écran Notes en détail.
export type NotesActions = {
  createNote: () => void;
  createFolder: () => void;
};

type Props = {
  sections: Section[];
  activeId: string;
  onSelect: (id: string) => void;
  children: ReactNode;
  notesActionsRef: RefObject<NotesActions | null>;
  onRequestOpenNote: (relPath: string) => void;
  onRequestOpenTask: (taskListId: string, taskId: string) => void;
  onRequestOpenCalendarDate: (date: string) => void;
  // Créations "globales" de la palette (voir CommandPalette.tsx, Props) —
  // implémentées dans App.tsx via le mécanisme `pending*`.
  onRequestNewTask: () => void;
  onRequestNewEvent: () => void;
};

//////// 2. AppShell — la coquille (nav, contenu, palette) ////////////////////////////////

export function AppShell({
  sections,
  activeId,
  onSelect,
  children,
  notesActionsRef,
  onRequestOpenNote,
  onRequestOpenTask,
  onRequestOpenCalendarDate,
  onRequestNewTask,
  onRequestNewEvent,
}: Props) {
  const {
    theme,
    preferences,
    setSidebarOrder,
    setHiddenSidebarItems,
    resetSidebarLayout,
  } = usePreferences();
  const [customizingSidebar, setCustomizingSidebar] = useState(false);

  const defaultSectionIds = useMemo(() => sections.map((section) => section.id), [sections]);
  const sidebarLayout = useMemo(
    () =>
      resolveNavItems(
        sections,
        preferences.sidebarOrder,
        preferences.hiddenSidebarItems,
        PROTECTED_SIDEBAR_IDS,
      ),
    [sections, preferences.sidebarOrder, preferences.hiddenSidebarItems],
  );
  const visibleSections = sidebarLayout.visible;
  const visibleSectionIds = useMemo(() => visibleSections.map((section) => section.id), [visibleSections]);

  useEffect(() => {
    const resolved = resolveActiveSectionId(activeId, visibleSectionIds, sections[0]?.id ?? 'notes');
    if (resolved !== activeId) {
      onSelect(resolved);
    }
  }, [activeId, visibleSectionIds, sections, onSelect]);

  const sidebarDnd = useNavDragReorder({
    itemIds: visibleSectionIds,
    orientation: 'vertical',
    onReorderSlot: (draggedId, slot) => {
      const nextOrder = reorderVisibleItems(
        sidebarLayout.order,
        defaultSectionIds,
        visibleSectionIds,
        draggedId,
        slot,
      );
      void setSidebarOrder(nextOrder);
    },
  });
  const { width } = useWindowDimensions();
  const isWide = width >= WIDE_BREAKPOINT;
  // Redimensionnable/repliable au curseur (voir lib/useResizablePanel.ts) —
  // seulement pertinent en mode barre latérale large ; en mode barre
  // d'onglets (étroit), la nav n'a pas de largeur à faire varier.
  const navPanel = useResizablePanel('nav', { min: 72, max: 360, edge: 1 });

  // Barre d'onglets étroite : mesures + scroll vers l'onglet actif
  // (libellés complets, pas d'écrasement — voir tabBarScroll.ts).
  const tabScrollRef = useRef<ScrollView>(null);
  const tabLayouts = useRef(new Map<string, { x: number; width: number }>());
  const tabScrollX = useRef(0);
  const tabViewportW = useRef(0);
  const tabContentW = useRef(0);
  const [tabOverflow, setTabOverflow] = useState({ left: false, right: false });

  const updateTabOverflow = useCallback(() => {
    setTabOverflow((prev) => {
      const next = tabBarOverflowHints(tabContentW.current, tabViewportW.current, tabScrollX.current);
      if (prev.left === next.left && prev.right === next.right) return prev;
      return next;
    });
  }, []);

  const ensureActiveTabVisible = useCallback(() => {
    const layout = tabLayouts.current.get(activeId);
    if (!layout) return;
    const target = scrollTargetForTab(layout, tabScrollX.current, tabViewportW.current);
    if (target === null) return;
    tabScrollRef.current?.scrollTo({ x: target, animated: true });
    tabScrollX.current = target;
    updateTabOverflow();
  }, [activeId, updateTabOverflow]);

  useEffect(() => {
    if (isWide) return;
    ensureActiveTabVisible();
  }, [isWide, ensureActiveTabVisible]);

  const recordTabLayout = (id: string, event: LayoutChangeEvent) => {
    const { x, width: tabWidth } = event.nativeEvent.layout;
    tabLayouts.current.set(id, { x, width: tabWidth });
    if (id === activeId) ensureActiveTabVisible();
  };

  const handleTabBarLayout = (event: LayoutChangeEvent) => {
    tabViewportW.current = event.nativeEvent.layout.width;
    updateTabOverflow();
    ensureActiveTabVisible();
  };

  const handleTabBarContentSizeChange = (contentWidth: number) => {
    tabContentW.current = contentWidth;
    updateTabOverflow();
    ensureActiveTabVisible();
  };

  const handleTabBarScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    tabScrollX.current = event.nativeEvent.contentOffset.x;
    tabViewportW.current = event.nativeEvent.layoutMeasurement.width;
    updateTabOverflow();
  };

  // Ctrl/Cmd+K global (n'importe quel écran) — dégradé gracieusement si
  // `window` n'existe pas (mobile natif, pas de clavier physique standard).
  // Cmd sur macOS, Ctrl ailleurs — même détection que le reste de l'app pour
  // les raccourcis (voir MdxEditor.tsx, `shortcuts`). L'ÉDITEUR a priorité
  // quand il a le focus : son keymap Mod-k (insérer un lien, voir
  // notesToolbarActions.ts) fait preventDefault() sur l'évènement natif —
  // sans ce garde, la palette s'ouvre PAR-DESSUS l'insertion du lien.
  // Réciproquement, NotesScreen n'écoute pas Ctrl+K du tout : un seul
  // écouteur ici exclut toute superposition de deux palettes.
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  useEffect(() => {
    // Raccourcis clavier = desktop uniquement — `typeof window` ne suffit pas
    // en natif (window existe sous Hermes, mais window.addEventListener n'est
    // pas une fonction : crash au démarrage).
    if (Platform.OS !== 'web') return;
      const handleKeyDown = (event: KeyboardEvent) => {
      // Alt+1..4 : saut direct aux sections dans l'ordre de la barre
      // latérale (Notes, Tâches, Calendrier, Paramètres). Alt plutôt que
      // Ctrl/Cmd : Mod-1..6 est DÉJÀ pris par les titres H1-H6 de
      // l'éditeur (voir notesToolbarActions.ts) — un Ctrl+chiffre ferait
      // deux choses selon le focus, alors qu'Alt+chiffre est libre
      // partout dans l'app. Ctrl+K (palette) reste le chemin "aller à…"
      // en deux temps.
      const overrides = preferences.shortcutOverrides;
      for (let index = 0; index < visibleSections.length; index++) {
        const digit = index === visibleSections.length - 1 ? '0' : index < 9 ? String(index + 1) : null;
        if (!digit) continue;
        if (matchesShortcut(event, 'nav.' + digit, overrides)) {
          event.preventDefault();
          onSelect(visibleSections[index].id);
          return;
        }
      }
      if (!matchesShortcut(event, 'app.palette', overrides)) return;
      if (event.defaultPrevented) return;
      event.preventDefault();
      setCommandPaletteOpen((open) => !open);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [visibleSections, onSelect, preferences.shortcutOverrides]);

  const sectionButton = (section: Section, index: number, narrow: boolean) => {
    const isActive = section.id === activeId;
    const shortcut = sectionShortcutKey(index, visibleSections.length);
    const a11yLabel = shortcut ? `${section.label} (Alt+${shortcut})` : section.label;

    if (narrow) {
      return (
        <Pressable
          key={section.id}
          onPress={() => onSelect(section.id)}
          onLayout={(event) => recordTabLayout(section.id, event)}
          style={[
            styles.navItemNarrow,
            isActive && { backgroundColor: `${theme.accent}22` },
          ]}
          accessibilityLabel={a11yLabel}
          accessibilityRole="button"
          accessibilityState={{ selected: isActive }}
        >
          <Text style={styles.navIcon}>{section.icon}</Text>
          <Text
            style={[
              styles.navLabel,
              { color: isActive ? theme.accent : theme.textMuted },
              styles.navLabelNarrow,
            ]}
          >
            {section.label}
          </Text>
        </Pressable>
      );
    }

    const isDragging = sidebarDnd.draggedId === section.id;
    return (
      <View key={section.id} ref={sidebarDnd.registerItemRef(section.id)}>
        {sidebarDnd.dropSlot === index ? <DropInsertionLine color={theme.accent} /> : null}
        <ToolbarDragSource
          mode="item"
          onStart={(pt) => sidebarDnd.handleDragStart(section.id, pt)}
          onMove={sidebarDnd.handleDragMove}
          onEnd={(pt, cancelled) => sidebarDnd.handleDragEnd(section.id, pt, cancelled)}
          onTap={() => onSelect(section.id)}
          style={Platform.OS === 'web' ? ({ cursor: isDragging ? 'grabbing' : 'pointer', userSelect: 'none' } as never) : undefined}
        >
          {(arm) => (
            <Pressable
              onPress={() => onSelect(section.id)}
              onLongPress={arm.onLongPress}
              onPressOut={arm.onPressOut}
              style={[
                styles.navItemWide,
                isActive && { backgroundColor: `${theme.accent}22` },
                isDragging && styles.navItemDragging,
              ]}
              accessibilityLabel={a11yLabel}
              accessibilityRole="button"
              accessibilityState={{ selected: isActive }}
            >
              <Text style={styles.navIcon}>{section.icon}</Text>
              <Text
                style={[
                  styles.navLabel,
                  { color: isActive ? theme.accent : theme.textMuted },
                ]}
                numberOfLines={1}
              >
                {section.label}
              </Text>
            </Pressable>
          )}
        </ToolbarDragSource>
      </View>
    );
  };

  // Barre latérale (écrans larges) : réorganisation directe par glisser-déposer
  // + mode compact « Personnaliser » pour afficher/masquer et réinitialiser.
  const sidebarNav = (
    <View style={[styles.sidebar, { width: navPanel.width, backgroundColor: theme.surface, borderColor: theme.border }]}>
      <VaultSwitcher />
      <SyncStatusChip />
      <ScrollView
        style={styles.sidebarScroll}
        contentContainerStyle={styles.sidebarScrollContent}
        showsVerticalScrollIndicator={false}
      >
        {customizingSidebar ? (
          <NavCustomizationList
            items={sidebarLayout.all}
            isCustomized={sidebarLayout.isCustomized}
            theme={theme}
            compact
            onReorderSlot={(draggedId, slot) => {
              const nextOrder = reorderItemBySlot(sidebarLayout.order, defaultSectionIds, draggedId, slot);
              void setSidebarOrder(nextOrder);
            }}
            onShift={(id, direction) => {
              const nextOrder = shiftItemInOrder(sidebarLayout.order, defaultSectionIds, id, direction);
              void setSidebarOrder(nextOrder);
            }}
            onToggleVisible={(id) => {
              const nextHidden = toggleHiddenItem(
                sidebarLayout.hidden,
                defaultSectionIds,
                PROTECTED_SIDEBAR_IDS,
                id,
              );
              void setHiddenSidebarItems(nextHidden);
            }}
            onReset={() => {
              void resetSidebarLayout();
            }}
            onDone={() => setCustomizingSidebar(false)}
          />
        ) : (
          <>
            {visibleSections.map((section, index) => sectionButton(section, index, false))}
            {sidebarDnd.dropSlot === visibleSections.length ? <DropInsertionLine color={theme.accent} /> : null}
          </>
        )}
      </ScrollView>
      {!customizingSidebar ? (
        <View style={[styles.sidebarFooter, { borderColor: theme.border }]}>
          <Pressable
            onPress={() => setCustomizingSidebar(true)}
            accessibilityRole="button"
            accessibilityLabel="Personnaliser la barre latérale"
            style={styles.customizeToggle}
          >
            <Text style={[styles.customizeToggleText, { color: theme.textMuted }]}>✏️ Personnaliser</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );

  // Barre d'onglets du bas (écrans étroits) : ScrollView horizontal pour
  // que Paramètres (et toute section ajoutée ensuite) reste accessible
  // sur un téléphone étroit, sans comprimer les libellés.
  const tabBarNav = (
    <View style={[styles.tabBarWrap, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      {tabOverflow.left ? <TabBarEdgeFade side="left" color={theme.surface} /> : null}
      <ScrollView
        ref={tabScrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        style={styles.tabBarScroll}
        contentContainerStyle={styles.tabBarContent}
        onLayout={handleTabBarLayout}
        onContentSizeChange={handleTabBarContentSizeChange}
        onScroll={handleTabBarScroll}
        scrollEventThrottle={16}
        accessibilityRole="tablist"
        accessibilityLabel="Sections"
      >
        {visibleSections.map((section, index) => sectionButton(section, index, true))}
      </ScrollView>
      {tabOverflow.right ? <TabBarEdgeFade side="right" color={theme.surface} /> : null}
    </View>
  );

  return (
    <View
      style={[styles.root, { backgroundColor: theme.background }, isWide ? styles.rowLayout : styles.columnLayout]}
    >
      {/* Fond d'écran du mode (v0.4.30) — image absolue derrière TOUT, +
          voile d'assombrissement réglable : la lisibilité du texte prime.
          backgroundMode/image vaut 'color' (ou papier absent) tant que le
          profil ne demande pas d'image — la couche ne rend alors rien. */}
      {theme.wallpaper && theme.backgroundMode === 'image' && (
        <>
          <Image
            source={{ uri: theme.wallpaper }}
            style={styles.wallpaperLayer}
            resizeMode="cover"
          />
          <View style={[styles.wallpaperDim, { opacity: theme.backgroundDim }]} />
        </>
      )}
      {isWide && (
        <>
          <View style={styles.sidebarClip}>{sidebarNav}</View>
          {/* Poignée de redimensionnement : web/desktop uniquement — elle
              repose sur les évènements souris du DOM (useResizablePanel),
              inexistants en natif (barre figée constatée en paysage). La
              largeur du panneau reste à sa valeur enregistrée sur mobile. */}
          {Platform.OS === 'web' && (
            <ResizeHandle
              theme={theme}
              side="left"
              collapsed={navPanel.collapsed}
              isDragging={navPanel.isDragging}
              onMouseDown={navPanel.onHandleMouseDown}
              onToggleCollapsed={navPanel.toggleCollapsed}
            />
          )}
        </>
      )}
      {/* Vue simple (pas de ScrollView) : chaque écran gère son propre
          scroll interne (NotesScreen.tsx a déjà le sien pour l'explorateur
          ET pour l'éditeur, SettingsScreen.tsx/CalendarScreen.tsx idem) —
          un ScrollView imbriquant un autre ScrollView casse la chaîne
          flex:1 dont dépend un scroll indépendant sur le web : c'était le
          scroll EXTÉRIEUR ici qui captait la molette au lieu du scroll
          propre à l'explorateur de fichiers. */}
      <View style={styles.content}>{children}</View>
      {!isWide && (
        <View style={[styles.narrowSyncRow, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <SyncStatusChip compact />
        </View>
      )}
      {!isWide && tabBarNav}

      {commandPaletteOpen && (
        <CommandPalette
          theme={theme}
          sections={sections}
          activeId={activeId}
          onSelect={onSelect}
          notesActionsRef={notesActionsRef}
          onRequestOpenNote={onRequestOpenNote}
          onRequestOpenTask={onRequestOpenTask}
          onRequestOpenCalendarDate={onRequestOpenCalendarDate}
          onRequestNewTask={onRequestNewTask}
          onRequestNewEvent={onRequestNewEvent}
          onClose={() => setCommandPaletteOpen(false)}
        />
      )}
    </View>
  );
}

//////// 3. SyncStatusChip — la puce de statut de synchro /////////////////////////////////

// Puce de statut de synchro globale — voir SyncStatusContext.tsx. N'affiche
// RIEN tant qu'aucun coffre cloud n'est effectivement lié (cloudSyncConfigured
// à `false`) : un "Non synchronisé" permanent n'aurait aucun sens puisque
// rien n'est configuré (même garde-fou que AccountSyncSection.tsx).
// `compact` (barre du bas, écrans étroits) masque le libellé texte et ne
// garde que l'icône, pour ne pas déborder d'une barre déjà dense.
function SyncStatusChip({ compact }: { compact?: boolean }) {
  const { theme } = usePreferences();
  const syncStatus = useSyncStatus();

  // Session expirée sur un coffre lié : la synchro est EN PAUSE — l'indicateur
  // le dit au lieu de disparaître (syncPause.ts).
  if (!syncStatus.cloudSyncConfigured && syncStatus.pause?.kind !== 'signed-out') return null;

  let icon = '○';
  let label = 'Non synchronisé';
  let color = theme.textMuted;
  const pause = syncStatus.pause;

  if (syncStatus.status === 'syncing') {
    icon = '⟳';
    label = syncStatus.progressLabel ?? 'Synchronisation…';
    color = theme.accent;
  } else if (pause) {
    // EN PAUSE (et pourquoi) — avant toute erreur ou « À jour » : un cycle
    // ignoré n'est pas une synchro réussie.
    icon = '⏸';
    label = pause.label;
    color = pause.blocking || pause.kind === 'deletion-review' ? theme.danger : theme.accent;
  } else if (syncStatus.status === 'success' && syncStatus.pauseWarning) {
    icon = '⚠';
    label = 'Pause proche (erreurs)';
    color = theme.danger;
  } else if (syncStatus.status === 'error') {
    icon = '⚠';
    label = 'Erreur de sync';
    color = theme.danger;
    } else if (syncStatus.status === 'success' && syncStatus.lastSyncedAt) {
      if ((syncStatus.lastSummary?.pendingRemoteDeletions ?? 0) > 0) {
        // Badge : suppressions venues d'autres appareils à valider (fichiers
        // conservés) — Paramètres → Journal de synchronisation.
        icon = '🗑';
        label = `${syncStatus.lastSummary?.pendingRemoteDeletions} suppression(s) à valider`;
        color = theme.danger;
      } else if (syncStatus.lastConflicts > 0) {
        icon = '⚠';
        label = `${syncStatus.lastConflicts} conflit(s)`;
        color = theme.danger;
      } else if (syncStatus.lastSummary && (syncStatus.lastSummary.pushed > 0 || syncStatus.lastSummary.pulled > 0)) {
        // Dernière sync avec du contenu échangé : le détail parle plus que
        // « Synchronisé » — la puce raconte ce qui s'est passé, pas juste
        // un horodatage.
        const synced = new Date(syncStatus.lastSyncedAt);
        const hh = String(synced.getHours()).padStart(2, '0');
        const mm = String(synced.getMinutes()).padStart(2, '0');
        icon = '✓';
        label = `${syncStatus.lastSummary.pushed} envoyée(s), ${syncStatus.lastSummary.pulled} reçue(s) · ${hh}:${mm}`;
        color = theme.textMuted;
      } else {
        const synced = new Date(syncStatus.lastSyncedAt);
        const hh = String(synced.getHours()).padStart(2, '0');
        const mm = String(synced.getMinutes()).padStart(2, '0');
        icon = '✓';
        label = `À jour · ${hh}:${mm}`;
        color = theme.textMuted;
    }
  }

  return (
    <Pressable
      onPress={() => void syncStatus.runSync('manuel')}
      style={[styles.syncChip, compact && styles.syncChipCompact]}
      accessibilityLabel={pause ? `Synchro en pause : ${pause.detail}` : (syncStatus.pauseWarning ?? label)}
    >
      <Text style={[styles.syncChipIcon, { color }]}>{icon}</Text>
      {!compact && (
        <Text style={[styles.syncChipLabel, { color }]} numberOfLines={1}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

//////// 4. TabBarEdgeFade — dégradé d'indication de défilement ///////////////

// Petit dégradé en couches (pas de dépendance LinearGradient) : signale
// qu'il reste des onglets de ce côté, sans intercepter les appuis.
function TabBarEdgeFade({ side, color }: { side: 'left' | 'right'; color: string }) {
  const steps = side === 'left' ? [0.9, 0.65, 0.4, 0.15] : [0.15, 0.4, 0.65, 0.9];
  return (
    <View
      pointerEvents="none"
      style={[styles.tabBarFade, side === 'left' ? styles.tabBarFadeLeft : styles.tabBarFadeRight]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {steps.map((opacity, index) => (
        <View key={index} style={{ flex: 1, backgroundColor: color, opacity }} />
      ))}
    </View>
  );
}

//////// 5. Les styles ////////////////////////////////////////////////////////////////////

const styles = StyleSheet.create({
  root: {
    flex: 1,
    position: 'relative',
  },
  wallpaperLayer: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    width: '100%',
    height: '100%',
  },
  wallpaperDim: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#000000',
  },
  rowLayout: {
    flexDirection: 'row',
  },
  columnLayout: {
    flexDirection: 'column',
  },
  // `overflow: hidden` : masque proprement le contenu de la nav pendant
  // qu'elle se réduit vers 0 au glisser/repli, plutôt que de le laisser
  // déborder par-dessus le contenu principal.
  sidebarClip: {
    overflow: 'hidden',
  },
  sidebar: {
    width: 220,
    flex: 1,
    borderRightWidth: 1,
    paddingTop: 16,
    paddingBottom: 8,
  },
  sidebarScroll: {
    flex: 1,
  },
  sidebarScrollContent: {
    paddingBottom: 8,
  },
  sidebarFooter: {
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
  navItemDragging: {
    opacity: 0.45,
  },
  tabBarWrap: {
    position: 'relative',
    borderTopWidth: 1,
  },
  tabBarScroll: {
    flexGrow: 0,
  },
  tabBarContent: {
    flexDirection: 'row',
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  tabBarFade: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 20,
    flexDirection: 'row',
    zIndex: 1,
  },
  tabBarFadeLeft: {
    left: 0,
  },
  tabBarFadeRight: {
    right: 0,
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
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 8,
    flexShrink: 0,
  },
  navIcon: {
    fontSize: 18,
  },
  navLabel: {
    fontSize: 14,
    fontWeight: '500',
  },
  navLabelNarrow: {
    fontSize: 11,
  },
  content: {
    flex: 1,
  },
  // Puce de statut de synchro — voir SyncStatusChip ci-dessus. Placée sous
  // VaultSwitcher en mode large (même colonne, même largeur).
  syncChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: 8,
    marginBottom: 8,
    paddingVertical: 4,
    paddingHorizontal: 10,
  },
  syncChipCompact: {
    marginHorizontal: 0,
    marginBottom: 0,
    paddingVertical: 2,
    paddingHorizontal: 0,
  },
  syncChipIcon: {
    fontSize: 13,
  },
  syncChipLabel: {
    flex: 1,
    fontSize: 11,
  },
  // Barre du bas, écrans étroits : rangée fine juste au-dessus des onglets
  // pour l'indicateur compact (icône seule) — évite de surcharger la
  // barre d'onglets elle-même, déjà dense (voir tabBarWrap ci-dessus).
  narrowSyncRow: {
    alignItems: 'center',
    paddingVertical: 2,
    borderTopWidth: 1,
  },
});
