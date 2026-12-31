import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';

import { DEFAULT_CANVAS_TOOLBAR_ORDER, mergeCanvasToolbarOrder } from '../lib/editor/canvasToolbarActions';
import { remapPathsAfterRename } from '../lib/notes/renameTarget';
import { normalizeLockedPaths, remapAiLocks, toggleAiLock as toggleAiLockPure } from '../lib/ai/aiLock';
import { normalizeAiGateway, remapGatewayFolderPaths, type AiGatewaySettings } from '../lib/ai/aiPolicy';
import { normalizeAiChat, type AiChatSettings } from '../lib/ai/aiSettings';
import { DEFAULT_CHART_TOOLBAR_ORDER } from '../lib/editor/chartToolbarActions';
import { normalizeGraphGroups, type GraphGroup } from '../lib/graph/graphGroups';
import { normalizeGraphSettings, type GraphSettings } from '../lib/graph/graphSettings';
import {
  DEFAULT_NOTES_TOOLBAR_ORDER,
  DEFAULT_NOTES_TOOLBAR_GROUPS,
  migrateNotesToolbarGroups,
  NOTES_TOOLBAR_ACTION_IDS,
  normalizeNotesToolbarGroups,
  normalizeNotesToolbarOrder,
} from '../lib/editor/notesToolbarActions';
import {
  normalizeCollapsedRelPaths,
  resolveExplorerCollapsedPaths,
} from '../lib/notes/explorerCollapsed';
import {
  buildTheme,
  parseVaultAppearance,
  resolveAppearanceProfile,
  resolveProfileWithVault,
  type AppearanceProfile,
  type AppearanceTokens,
  type VaultAppearanceFile,
} from '../lib/theme/appearance';
import { useVaults } from '../lib/sync/VaultsContext';
import { darkTheme, lightTheme, type Theme } from '../theme';
import { writeNoteIfChanged } from '../lib/storage/writeIfChanged';
import { themeShownBeforeMigration, vaultPreferencesPayload, withDeviceTheme } from './deviceTheme';

// Point central de la personnalisation de l'interface (voir
// docs/ARCHITECTURE.md §7 et l'écran Paramètres → Personnalisation) :
// résout le thème effectif (mode clair/sombre/système + couleur d'accent)
// et l'ordre/visibilité de la barre d'outils Notes, et fournit les setters
// qui persistent côté Electron (window.preferences) quand disponible. Sur
// web/mobile (pas de window.preferences), tout reste en mémoire pour la
// session — pas de crash, juste pas de persistance.

// Exporté pour nativePreferencesAdapter (pont natif de persistance —
// avant lui, les préférences restaient en mémoire sur Android et
// l'apparence se réinitialisait à chaque relance, vécu 2026-10-03).
export const DEFAULT_PREFERENCES: Preferences = {
  themeMode: 'system',
  accentColor: lightTheme.accent,
  notesToolbarOrder: DEFAULT_NOTES_TOOLBAR_ORDER,
  notesToolbarGroups: DEFAULT_NOTES_TOOLBAR_GROUPS.map((group) => ({ ...group, buttons: [...group.buttons] })),
  canvasToolbarOrder: DEFAULT_CANVAS_TOOLBAR_ORDER,
  chartToolbarOrder: DEFAULT_CHART_TOOLBAR_ORDER,
  attachmentsFolder: 'attachments',
  autoCreateWikilinkTarget: true,
  newNoteLocation: 'vaultRoot',
  newNoteCustomFolder: '',
  templatesFolder: '',
  defaultNewNoteTemplate: '',
  templateRules: [],
  aiLockedPaths: [],
  fileSortMode: 'alphabetical',
  // Explorateur : 'last' (défaut historique) restaure les dossiers repliés
  // persistés par coffre ; 'all' / 'none' déplient/replient tout au
  // chargement — voir NotesScreen.tsx pour l'application.
  explorerExpandMode: 'last',
  // Paramètres › Gestion des propriétés : tri de la liste (bouton à côté de
  // « Revérifier le coffre »), voir lib/properties/propertySort.ts.
  propertiesSortMode: 'alpha-asc',
  // Écran Tâches : tri par échéance + masquage des terminées, persistés
  // (voir TasksScreen.tsx — c'étaient des états de session avant cette
  // préférence, une utilisatrice qui trie toujours par échéance ne devait
  // pas le refaire à chaque lancement).
  tasksSortByDueDate: false,
  tasksHideCompleted: false,
  // Notifications mobiles (rappels d'échéance des tâches) — désactivées par
  // défaut : la demande de permission système ne doit jamais surprendre,
  // c'est un réglage explicite (settings/NotificationsSection.tsx).
  tasksNotifyEnabled: false,
  tasksNotifyTime: '09:00',
  defaultOpenMode: 'lastOpened',
  defaultOpenSpecificPath: '',
  editorFontSize: 15,
  editorFontFamily: 'system',
  editorDefaultMode: 'source',
  editorCloseBrackets: true,
  editorInlineTitle: false,
  notifySaveSuccess: true,
  sidebarLayout: {
    nav: { width: 220, collapsed: false },
    explorer: { width: 260, collapsed: false },
    rightPanel: { width: 280, collapsed: false },
  },
  favoriteRelPaths: [],
  // Sync manuelle par défaut — choix déjà tranché (voir CLAUDE.md), ne
  // JAMAIS passer à `true` ici.
  autoSyncEnabled: true,
};

type PreferencesContextValue = {
  preferences: Preferences;
  theme: Theme & AppearanceTokens;
  colorScheme: 'light' | 'dark';
  // Toutes renvoient une Promise qui se résout une fois l'écriture DISQUE
  // terminée (pas seulement l'état React local) — voir `persist` plus bas
  // pour pourquoi c'est nécessaire (course avec `vault:reorder`, qui relit
  // `fileSortMode` depuis le disque à chaque appel).
  setThemeMode: (mode: ThemeMode) => Promise<void>;
  setAccentColor: (color: string) => Promise<void>;
  // v0.4.30 — apparence par mode (voir lib/appearance.ts) et fonds d'écran
  // (pont `window.appearance`, fichiers hors config.json).
  setAppearance: (mode: 'light' | 'dark', patch: Partial<AppearanceProfile>) => Promise<void>;
  importWallpaper: (mode: 'light' | 'dark') => Promise<boolean>;
  clearWallpaper: (mode: 'light' | 'dark') => Promise<void>;
  // v0.4.32 : apparence PAR COFFRE (fichier .123ecriture/appearance.json du
  // coffre actif — overlay champ par champ sur le global). reset = retour
  // à la personnalisation globale.
  vaultAppearance: VaultAppearanceFile | null;
  // Relecture du fichier d'apparence du coffre — appelé après un cycle de
  // synchro qui a rapatrié des fichiers (l'apparence par coffre est
  // synchronisée depuis v0.4.42, le thème suit sans changer de coffre).
  reloadVaultAppearance: () => void;
  resetVaultAppearance: () => Promise<void>;
  // Application immédiate (thème live) + écriture disque regroupée.
  updateVaultAppearance: (file: VaultAppearanceFile) => void;
  // Écriture IMMÉDIATE et awaitée (bouton « Sauvegarder » de la carte
  // Personnalisation) — flush le regroupement et résout après le disque,
  // pour pouvoir afficher succès/échec.
  saveVaultAppearance: () => Promise<void>;
  // dataURLs des fonds d'écran par mode (l'écran Personnalisation affiche
  // celui du mode SÉLECTIONNÉ, pas forcément actif).
  wallpapers: { light?: string; dark?: string };
  setNotesToolbarOrder: (order: ToolbarItemConfig[]) => Promise<void>;
  setNotesToolbarGroups: (groups: NotesToolbarGroup[]) => Promise<void>;
  setCanvasToolbarOrder: (order: ToolbarItemConfig[]) => Promise<void>;
  setChartToolbarOrder: (order: ToolbarItemConfig[]) => Promise<void>;
  setAttachmentsFolder: (folder: string) => Promise<void>;
  setAutoCreateWikilinkTarget: (value: boolean) => Promise<void>;
  setNewNoteLocation: (location: NewNoteLocation) => Promise<void>;
  setNewNoteCustomFolder: (folder: string) => Promise<void>;
  setTemplatesFolder: (folder: string) => Promise<void>;
  setDefaultNewNoteTemplate: (relPath: string) => Promise<void>;
  setFormatting: (formatting: NonNullable<Preferences['formatting']>) => Promise<void>;
  setTemplateRules: (rules: { folder: string; template: string }[]) => Promise<void>;
  // Verrouillage IA (lib/ai/aiLock.ts).
  toggleAiLock: (relPath: string) => Promise<void>;
  setAiLockedPaths: (paths: string[]) => Promise<void>;
  // Vue graphique : groupes de couleurs par requête (lib/graph/graphGroups.ts),
  // répliqués dans le coffre avec le reste des préférences.
  setGraphGroups: (groups: GraphGroup[]) => Promise<void>;
  // Autres réglages du graphe (formes, épingles…) : `update` reçoit la valeur
  // la plus récente (jamais une copie périmée d'un rendu antérieur).
  updateGraphSettings: (update: (current: GraphSettings) => GraphSettings) => Promise<void>;
  remapAiLocksAfterPathChange: (oldRelPath: string, newRelPath: string) => Promise<void>;
  setAiGateway: (settings: AiGatewaySettings) => Promise<void>;
  setAiChat: (settings: AiChatSettings) => Promise<void>;
  setFileSortMode: (mode: FileSortMode) => Promise<void>;
  setExplorerExpandMode: (mode: ExplorerExpandMode) => Promise<void>;
  setPropertiesSortMode: (mode: PropertySortMode) => Promise<void>;
  setTasksSortByDueDate: (value: boolean) => Promise<void>;
  setTasksHideCompleted: (value: boolean) => Promise<void>;
  setTasksNotifyEnabled: (value: boolean) => Promise<void>;
  setTasksNotifyTime: (value: string) => Promise<void>;
  setDefaultOpenMode: (mode: DefaultOpenMode) => Promise<void>;
  setDefaultOpenSpecificPath: (relPath: string) => Promise<void>;
  setEditorFontSize: (size: number) => Promise<void>;
  setEditorFontFamily: (family: EditorFontFamily) => Promise<void>;
  setEditorDefaultMode: (mode: EditorViewMode) => Promise<void>;
  setEditorCloseBrackets: (value: boolean) => Promise<void>;
  // Aperçu des occurrences (fusion avec la valeur actuelle).
  setOccurrencePreview: (patch: { delayMs?: number; mouseHover?: boolean; underline?: boolean }) => Promise<void>;
  setNotifySaveSuccess: (value: boolean) => Promise<void>;
  setEditorInlineTitle: (value: boolean) => Promise<void>;
  setSidebarPanelLayout: (id: SidebarPanelId, layout: SidebarPanelLayout) => Promise<void>;
  // Ordre et visibilité personnalisés de la barre latérale et des sections
  // Paramètres (lib/ui/navigationLayout.ts).
  setSidebarOrder: (order: string[]) => Promise<void>;
  setHiddenSidebarItems: (hidden: string[]) => Promise<void>;
  resetSidebarLayout: () => Promise<void>;
  setSettingsSectionOrder: (order: string[]) => Promise<void>;
  setHiddenSettingsSections: (hidden: string[]) => Promise<void>;
  resetSettingsLayout: () => Promise<void>;
  setShortcutOverrides: (overrides: Record<string, string>) => Promise<void>;
  // Notes épinglées (voir NotesScreen.tsx, menu contextuel "Ajouter aux
  // favoris"/"Retirer des favoris" + section "⭐ Favoris" de l'explorateur) —
  // bascule l'appartenance de `relPath` à `favoriteRelPaths` en une seule
  // opération, plutôt que de laisser chaque appelant reconstruire le
  // tableau à la main (même esprit que les autres setters ci-dessus, qui
  // persistent directement).
  toggleFavorite: (relPath: string) => Promise<void>;
  // Renommage/déplacement d'une note ou d'un dossier : les favoris suivent
  // (même règle que les onglets, lib/notes/renameTarget.ts) au lieu de
  // disparaître silencieusement.
  remapFavoritesAfterRename: (oldRelPath: string, newRelPath: string) => Promise<void>;
  // Paramètres → Compte et synchronisation, bascule "Synchroniser
  // automatiquement" — voir lib/sync/SyncStatusContext.tsx pour l'effet qui
  // la consomme réellement (démarrage + intervalle).
  setAutoSyncEnabled: (value: boolean) => Promise<void>;
  // Paramètres → Confidentialité et données. `undefined` si non disponible
  // (pas de pont Electron, ex. web/mobile) — laissé à la charge de l'écran
  // d'afficher/masquer les actions correspondantes, même logique de
  // dégradation que le reste des préférences.
  resetPreferences: () => void;
  // Relecture du fichier .123ecriture/preferences.json du coffre actif —
  // appelé après un cycle de sync qui a rapatrié des fichiers (les
  // préférences par coffre sont synchronisées depuis la v0.4.65).
  reloadVaultPreferences: () => void;
  getConfigPath: (() => Promise<string>) | undefined;
  revealConfigFolder: (() => Promise<void>) | undefined;
  // `false` tant que le premier `bridge.get()` n'a pas résolu (true
  // immédiatement sans pont — web/mobile, rien à charger). Distingue "on ne
  // sait pas encore" de "vraiment DEFAULT_PREFERENCES" : `preferences`
  // vaut `DEFAULT_PREFERENCES` dans LES DEUX cas le temps du premier
  // chargement, ce qui a fait planter une fois "Fichier ouvert par défaut"
  // (NotesScreen.tsx) — un effet lisant `preferences.defaultOpenMode` trop
  // tôt (avant la résolution du bridge) l'ouvrait toujours en 'lastOpened'
  // (la valeur par défaut), jamais le VRAI mode configuré, et son verrou
  // "une fois par coffre" empêchait tout second essai une fois les vraies
  // préférences arrivées.
  preferencesLoaded: boolean;
  // `true` une fois le fichier .123ecriture/preferences.json du coffre
  // actif lu (ou constaté absent), y compris la migration des dossiers
  // repliés depuis state.json. L'explorateur attend ce signal avant de
  // considérer l'option « Derniers ouverts » comme vraiment chargée, pour
  // ne pas appliquer une liste vide pendant que le coffre n'est pas prêt.
  vaultPreferencesLoaded: boolean;
  // Persistance des dossiers repliés de l'explorateur (option « Derniers
  // ouverts ») dans preferences.json — voir lib/notes/explorerCollapsed.ts.
  setExplorerCollapsedRelPaths: (relPaths: string[]) => Promise<void>;
};

const PreferencesReactContext = createContext<PreferencesContextValue | null>(null);

// Fusion d'une configuration stockée (locale ou fichier du coffre) avec les
// défauts — partagée par le chargement local (bridge.get) et le chargement
// du fichier .123ecriture/preferences.json (v0.4.65) pour des règles
// identiques.
function mergeStoredPreferences(stored: Partial<Preferences> | null | undefined): Preferences {
  const merged: Preferences = { ...DEFAULT_PREFERENCES, ...(stored && typeof stored === 'object' ? stored : {}) };
  // Voir notesToolbarActions.ts : convertit un ordre enregistré avant
  // l'éclatement du groupe "H" (id 'heading-group') vers les 6 niveaux
  // individuels, sans quoi ce bouton disparaîtrait de la barre pour une
  // utilisatrice ayant déjà personnalisé son ordre.
  merged.notesToolbarOrder = normalizeNotesToolbarOrder(merged.notesToolbarOrder);
  // Le fichier du coffre (.123ecriture/preferences.json) passe ici, pas par
  // mergeToolbarOrder des adaptateurs locaux : une ancienne liste canvas
  // (texte + note seulement) masquait les boutons ajoutés ensuite.
  merged.canvasToolbarOrder = mergeCanvasToolbarOrder(merged.canvasToolbarOrder);
  // Groupes v0.4.43 : si la préférence n'existe pas encore sur disque,
  // migration depuis l'ancien ordre plat (respect des masqués/groupes
  // d'alors) ; sinon simple complétion des boutons nouveaux.
  merged.notesToolbarGroups = stored?.notesToolbarGroups
    ? normalizeNotesToolbarGroups(stored.notesToolbarGroups, stored.notesToolbarKnownButtons)
    : migrateNotesToolbarGroups(stored?.notesToolbarOrder);
  // Ne pas inventer `[]` par défaut : l'absence du champ déclenche la
  // migration depuis state.json (voir hydrateExplorerCollapsed). Un
  // tableau déjà présent, même vide, est conservé tel quel.
  if (stored && Array.isArray(stored.explorerCollapsedRelPaths)) {
    merged.explorerCollapsedRelPaths = normalizeCollapsedRelPaths(stored.explorerCollapsedRelPaths);
  } else {
    delete merged.explorerCollapsedRelPaths;
  }
  const sanitizeIdList = (value: unknown): string[] | undefined =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : undefined;
  merged.sidebarOrder = sanitizeIdList(stored?.sidebarOrder);
  merged.hiddenSidebarItems = sanitizeIdList(stored?.hiddenSidebarItems);
  merged.settingsSectionOrder = sanitizeIdList(stored?.settingsSectionOrder);
  merged.hiddenSettingsSections = sanitizeIdList(stored?.hiddenSettingsSections);
  return merged;
}

// Complète les replis de l'explorateur depuis state.json si preferences.json
// n'a pas encore le champ (version antérieure, ou première écriture après
// mise à jour). Un tableau vide n'est pas copié : ce peut être une lecture
// trop tôt, avant que le coffre soit prêt.
async function hydrateExplorerCollapsed(
  prefs: Preferences,
  vault: { getCollapsedPaths?: () => Promise<string[]> } | undefined,
): Promise<Preferences> {
  if (Array.isArray(prefs.explorerCollapsedRelPaths)) {
    return {
      ...prefs,
      explorerCollapsedRelPaths: normalizeCollapsedRelPaths(prefs.explorerCollapsedRelPaths),
    };
  }
  if (!vault?.getCollapsedPaths) return prefs;
  try {
    const resolved = resolveExplorerCollapsedPaths(undefined, await vault.getCollapsedPaths());
    if (resolved.shouldMigrate) {
      return { ...prefs, explorerCollapsedRelPaths: resolved.paths };
    }
  } catch {
    // Lecture state.json impossible : on laisse le champ absent, l'explorateur
    // retentera au prochain chargement.
  }
  return prefs;
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const systemScheme = useColorScheme();
  // v0.4.32 : la personnalisation est PAR COFFRE — App.tsx place
  // VaultsProvider AU-DESSUS de ce fournisseur pour que le résolveur de
  // thème connaisse le coffre actif (son .123ecriture/appearance.json).
  const { activeVault } = useVaults();
  const bridge = typeof window !== 'undefined' ? window.preferences : undefined;
  const [preferences, setPreferences] = useState<Preferences>(DEFAULT_PREFERENCES);
  // Pas de pont (web/mobile) : rien à charger, "chargé" dès le départ.
  const [preferencesLoaded, setPreferencesLoaded] = useState(!bridge);

  // Fonds d'écran par mode (v0.4.30) — images trop lourdes pour config.json :
  // elles vivent dans des fichiers du dossier de configuration (pont
  // `window.appearance`), chargées ici en dataURL au démarrage. Web/mobile
  // (pas de pont) : pas d'image, seul le fond couleur fonctionne.
  const [wallpapers, setWallpapers] = useState<{ light?: string; dark?: string }>({});
  // Apparence DU COFFRE ACTIF (fichier .123ecriture/appearance.json du
  // dossier du coffre — jamais synchronisé). Rechargé à chaque changement
  // de coffre actif ; absent = la personnalisation globale s'applique.
  const [vaultAppearance, setVaultAppearance] = useState<VaultAppearanceFile | null>(null);
  const [appearanceReloadTick, setAppearanceReloadTick] = useState(0);
  const reloadVaultAppearance = useCallback(() => setAppearanceReloadTick((tick) => tick + 1), []);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (typeof window === 'undefined' || !window.vault?.readNote || !activeVault) {
        if (!cancelled) setVaultAppearance(null);
        return;
      }
      try {
        const raw = await window.vault.readNote('.123ecriture/appearance.json');
        if (!cancelled) setVaultAppearance(parseVaultAppearance(raw));
      } catch {
        if (!cancelled) setVaultAppearance(null);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
    // Seul l'IDENTIFIANT compte : le fichier d'apparence est relu au
    // changement de coffre, pas à chaque rendu de l'objet activeVault.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeVault?.id, appearanceReloadTick]);
  useEffect(() => {
    const appearance = typeof window !== 'undefined' ? window.appearance : undefined;
    if (!appearance?.getWallpapers) return;
    void appearance
      .getWallpapers()
      .then((w) => setWallpapers({ light: w?.light, dark: w?.dark }))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!bridge) return;
    void bridge
      .get()
      .then((stored) => {
        setPreferences(mergeStoredPreferences(stored));
      })
      .catch((error) => console.error('[preferences] échec du chargement :', error))
      .finally(() => setPreferencesLoaded(true));
  }, [bridge]);

  // v0.4.65 — PRÉFÉRENCES PAR COFFRE : le fichier
  // .123ecriture/preferences.json du coffre actif (synchronisé) PREVAUT sur
  // le stockage local une fois le coffre ouvert, et est rechargé à chaque
  // changement de coffre (chaque coffre a ses réglages — modèle validé par
  // l'utilisatrice) et après chaque cycle de sync qui a rapatrié des
  // fichiers (reloadVaultPreferences, appelé par SyncStatusContext).
  // `vaultPrefsSyncAllowed` verrouille la RÉPLICATION (l'effet qui réécrit
  // les préférences vers le coffre) tant que la première lecture du fichier
  // du coffre n'a pas eu lieu : sans lui, le démarrage écrirait le contenu
  // LOCAL par-dessus le fichier du coffre avant de l'avoir lu.
  const [vaultPrefsTick, setVaultPrefsTick] = useState(0);
  // Thème tel qu'écrit dans le fichier du coffre (conservé à la réplication).
  const vaultThemeRef = useRef<unknown>(undefined);
  const [vaultPrefsSyncAllowed, setVaultPrefsSyncAllowed] = useState(false);
  // Coffre dont les préférences (et la migration des replis) ont vraiment
  // été lues. Sert à (1) exposer vaultPreferencesLoaded, (2) verrouiller
  // la réplication dès qu'on change de coffre, AVANT les effets : sinon
  // preferences.json du nouveau coffre recevrait les réglages de l'ancien,
  // y compris les dossiers repliés.
  const [vaultPrefsForId, setVaultPrefsForId] = useState<string | null>(null);
  const activeVaultId = activeVault?.id ?? null;
  if (activeVaultId !== vaultPrefsForId && vaultPrefsSyncAllowed) {
    setVaultPrefsSyncAllowed(false);
  }
  const vaultPreferencesLoaded = !activeVaultId || (vaultPrefsSyncAllowed && vaultPrefsForId === activeVaultId);
  const reloadVaultPreferences = useCallback(() => setVaultPrefsTick((tick) => tick + 1), []);
  useEffect(() => {
    if (!preferencesLoaded) return;
    const vault = typeof window !== 'undefined' ? window.vault : undefined;
    if (!activeVaultId || !vault?.readNote) return;
    let cancelled = false;
    void (async () => {
      try {
        let fromFile: Preferences | null = null;
        vaultThemeRef.current = undefined;
        try {
          const raw = await vault.readNote('.123ecriture/preferences.json');
          if (cancelled) return;
          const stored = JSON.parse(raw) as Partial<Preferences>;
          vaultThemeRef.current = stored && typeof stored === 'object' ? stored.themeMode : undefined;
          if (stored && typeof stored === 'object') {
            fromFile = mergeStoredPreferences(stored);
          }
        } catch {
          // Fichier absent (première utilisation du coffre) ou coffre
          // inaccessible : les préférences locales restent appliquées,
          // mais les replis de l'ANCIEN coffre ne doivent pas déborder.
        }
        if (cancelled) return;
        if (fromFile) {
          const hydrated = await hydrateExplorerCollapsed(fromFile, vault);
          if (cancelled) return;
          // Thème propre à l'appareil : le fichier du coffre ne l'écrase plus.
          const localStored = bridge ? await bridge.get().catch(() => null) : null;
          const migrated = Boolean((localStored as { themeDeviceMigrated?: boolean } | null)?.themeDeviceMigrated);
          const localTheme = mergeStoredPreferences(localStored).themeMode;
          const deviceTheme = migrated
            ? localTheme
            : themeShownBeforeMigration(vaultThemeRef.current, localTheme);
          if (!migrated && bridge) {
            await bridge.set({ themeMode: deviceTheme, themeDeviceMigrated: true } as Partial<Preferences>).catch(() => undefined);
          }
          setPreferences(withDeviceTheme(hydrated, deviceTheme));
        } else {
          if (bridge) {
            const localStored = await bridge.get().catch(() => null);
            if (!(localStored as { themeDeviceMigrated?: boolean } | null)?.themeDeviceMigrated) {
              await bridge.set({ themeDeviceMigrated: true } as Partial<Preferences>).catch(() => undefined);
            }
          }
          const legacy = vault.getCollapsedPaths ? await vault.getCollapsedPaths() : [];
          if (cancelled) return;
          const resolved = resolveExplorerCollapsedPaths(undefined, legacy);
          setPreferences((prev) => {
            const next: Preferences = { ...prev };
            if (resolved.shouldMigrate) next.explorerCollapsedRelPaths = resolved.paths;
            else delete next.explorerCollapsedRelPaths;
            return next;
          });
        }
      } finally {
        if (!cancelled) {
          setVaultPrefsForId(activeVaultId);
          setVaultPrefsSyncAllowed(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // Seul l'IDENTIFIANT compte (même convention que l'apparence ci-dessus).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeVaultId, preferencesLoaded, vaultPrefsTick]);

  // v0.4.65 — DOUBLE PERSISTENCE : en plus du stockage local historique
  // (config desktop / stockage privé mobile), les préférences sont
  // RÉPLIQUÉES dans le coffre actif (.123ecriture/preferences.json,
  // synchronisé — cf. SYNCED_META_FILES) : la personnalisation « fait
  // partie du vault » et suit l'utilisatrice d'un appareil à l'autre
  // (demande 15/10/2026). La réplication passe par un EFFET (l'état React
  // est alors toujours le plus frais — pas de ref à réaligner) et ne
  // démarre qu'une fois le fichier du coffre lu (vaultPrefsSyncAllowed) :
  // sinon le démarrage écrirait le contenu local par-dessus celui du
  // coffre avant de l'avoir lu. Le local reste la source au démarrage (le
  // coffre s'ouvre après) et le filet si le coffre est inaccessible.
  useEffect(() => {
    if (!preferencesLoaded || !vaultPrefsSyncAllowed) return;
    const vault = typeof window !== 'undefined' ? window.vault : undefined;
    if (!vault?.writeNote) return;
    // Contenu identique (démarrage, rechargement après synchro) : AUCUNE
    // réécriture — le mtime ne bouge pas, la synchro ne voit rien.
    void writeNoteIfChanged(
      (p) => vault.readNote(p),
      (p, c) => vault.writeNote(p, c),
      '.123ecriture/preferences.json',
      JSON.stringify(
        vaultPreferencesPayload(preferences as unknown as Record<string, unknown>, vaultThemeRef.current),
        null,
        2,
      ),
    ).catch((error) => console.error('[preferences] échec d’écriture dans le coffre :', error));
  }, [preferences, preferencesLoaded, vaultPrefsSyncAllowed]);

  const persist = useCallback(
    (partial: Partial<Preferences>): Promise<void> => {
      setPreferences((prev) => ({ ...prev, ...partial }));
      if (!bridge) return Promise.resolve();
      return bridge.set(partial).then(
        () => undefined,
        (error) => {
          console.error('[preferences] échec de sauvegarde :', error);
        },
      );
    },
    [bridge],
  );

  const setThemeMode = useCallback((mode: ThemeMode) => persist({ themeMode: mode }), [persist]);
  const setAccentColor = useCallback((color: string) => persist({ accentColor: color }), [persist]);

  // v0.4.30 : apparence PAR MODE — modifie le profil du mode demandé (pas
  // forcément le mode actif : on peut préparer le mode sombre en clair),
  // fusionné sur le profil effectif pour ne jamais persister de champ
  // manquant.
  const setAppearance = useCallback(
    (mode: 'light' | 'dark', patch: Partial<AppearanceProfile>): Promise<void> => {
      const key = mode === 'dark' ? 'appearanceDark' : 'appearanceLight';
      const current = resolveAppearanceProfile(preferences, mode);
      return persist({ [key]: { ...current, ...patch } } as Partial<Preferences>);
    },
    [persist, preferences],
  );
  const importWallpaper = useCallback(
    async (mode: 'light' | 'dark'): Promise<boolean> => {
      const appearance = typeof window !== 'undefined' ? window.appearance : undefined;
      if (!appearance?.importWallpaper) return false;
      const dataUrl = await appearance.importWallpaper(mode);
      if (!dataUrl) return false;
      setWallpapers((prev) => ({ ...prev, [mode]: dataUrl }));
      return true;
    },
    [],
  );
  const clearWallpaper = useCallback(async (mode: 'light' | 'dark'): Promise<void> => {
    const appearance = typeof window !== 'undefined' ? window.appearance : undefined;
    await appearance?.clearWallpaper?.(mode).catch(() => undefined);
    setWallpapers((prev) => ({ ...prev, [mode]: undefined }));
  }, []);
  const setNotesToolbarOrder = useCallback(
    (order: ToolbarItemConfig[]) => persist({ notesToolbarOrder: order }),
    [persist],
  );
  const setNotesToolbarGroups = useCallback(
    // Boutons existants enregistrés avec les groupes : un bouton rangé hors
    // barre reste masqué, seul un bouton d'une version future apparaîtra
    // (normalizeNotesToolbarGroups).
    (groups: NotesToolbarGroup[]) =>
      persist({ notesToolbarGroups: groups, notesToolbarKnownButtons: [...NOTES_TOOLBAR_ACTION_IDS] }),
    [persist],
  );
  const setCanvasToolbarOrder = useCallback(
    (order: ToolbarItemConfig[]) => persist({ canvasToolbarOrder: order }),
    [persist],
  );
  const setChartToolbarOrder = useCallback(
    (order: ToolbarItemConfig[]) => persist({ chartToolbarOrder: order }),
    [persist],
  );
  const setAttachmentsFolder = useCallback(
    (folder: string) => persist({ attachmentsFolder: folder }),
    [persist],
  );
  const setAutoCreateWikilinkTarget = useCallback(
    (value: boolean) => persist({ autoCreateWikilinkTarget: value }),
    [persist],
  );
  const setNewNoteLocation = useCallback(
    (location: NewNoteLocation) => persist({ newNoteLocation: location }),
    [persist],
  );
  const setNewNoteCustomFolder = useCallback(
    (folder: string) => persist({ newNoteCustomFolder: folder }),
    [persist],
  );
  const setTemplatesFolder = useCallback((folder: string) => persist({ templatesFolder: folder }), [persist]);
  const setDefaultNewNoteTemplate = useCallback(
    (relPath: string) => persist({ defaultNewNoteTemplate: relPath }),
    [persist],
  );
  const setFormatting = useCallback(
    (formatting: NonNullable<Preferences['formatting']>) => persist({ formatting }),
    [persist],
  );
  // Verrouillage IA : la liste COURANTE est tenue dans un ref mis à jour
  // de façon synchrone — un déplacement groupé enchaîne plusieurs remaps
  // avant le prochain rendu, chacun doit partir du résultat du précédent.
  const aiLockedRef = useRef<string[]>(normalizeLockedPaths(preferences.aiLockedPaths));
  useEffect(() => {
    aiLockedRef.current = normalizeLockedPaths(preferences.aiLockedPaths);
  }, [preferences.aiLockedPaths]);
  const setAiLockedPaths = useCallback(
    (paths: string[]) => {
      const next = normalizeLockedPaths(paths);
      aiLockedRef.current = next;
      return persist({ aiLockedPaths: next });
    },
    [persist],
  );
  const setGraphGroups = useCallback(
    (groups: GraphGroup[]) => persist({ graphGroups: normalizeGraphGroups(groups) }),
    [persist],
  );
  // Même principe que aiLockedRef : plusieurs modifications rapprochées
  // (clic droit → forme, puis une autre) partent chacune du résultat de la
  // précédente, sans attendre le rendu.
  const graphSettingsRef = useRef<GraphSettings>(normalizeGraphSettings(preferences.graphSettings));
  useEffect(() => {
    graphSettingsRef.current = normalizeGraphSettings(preferences.graphSettings);
  }, [preferences.graphSettings]);
  const updateGraphSettings = useCallback(
    (update: (current: GraphSettings) => GraphSettings) => {
      const next = normalizeGraphSettings(update(graphSettingsRef.current));
      graphSettingsRef.current = next;
      return persist({ graphSettings: next });
    },
    [persist],
  );
  const toggleAiLock = useCallback(
    (relPath: string) => setAiLockedPaths(toggleAiLockPure(aiLockedRef.current, relPath)),
    [setAiLockedPaths],
  );
  const aiGatewayRef = useRef<AiGatewaySettings>(normalizeAiGateway(preferences.aiGateway));
  useEffect(() => {
    aiGatewayRef.current = normalizeAiGateway(preferences.aiGateway);
  }, [preferences.aiGateway]);
  const setAiGateway = useCallback(
    (settings: AiGatewaySettings) => {
      const next = normalizeAiGateway(settings);
      aiGatewayRef.current = next;
      return persist({ aiGateway: next });
    },
    [persist],
  );

  const remapAiLocksAfterPathChange = useCallback(
    (oldRelPath: string, newRelPath: string) => {
      const currentLocks = aiLockedRef.current;
      const nextLocks = remapAiLocks(currentLocks, oldRelPath, newRelPath);
      const locksChanged = nextLocks !== currentLocks;
      const currentGw = aiGatewayRef.current;
      const nextGw = remapGatewayFolderPaths(currentGw, oldRelPath, newRelPath, activeVaultId);
      const gwChanged = nextGw !== currentGw;
      if (!locksChanged && !gwChanged) return Promise.resolve();
      const patch: Partial<Preferences> = {};
      if (locksChanged) {
        aiLockedRef.current = [...nextLocks];
        patch.aiLockedPaths = [...nextLocks];
      }
      if (gwChanged) {
        aiGatewayRef.current = nextGw;
        patch.aiGateway = nextGw;
      }
      return persist(patch);
    },
    [activeVaultId, persist],
  );
  const setAiChat = useCallback(
    (settings: AiChatSettings) => persist({ aiChat: normalizeAiChat(settings) }),
    [persist],
  );

  const setTemplateRules = useCallback(
    (rules: { folder: string; template: string }[]) => persist({ templateRules: rules }),
    [persist],
  );
  const setFileSortMode = useCallback((mode: FileSortMode) => persist({ fileSortMode: mode }), [persist]);
  const setExplorerExpandMode = useCallback(
    (mode: ExplorerExpandMode) => persist({ explorerExpandMode: mode }),
    [persist],
  );
  const setExplorerCollapsedRelPaths = useCallback(
    (relPaths: string[]) => persist({ explorerCollapsedRelPaths: normalizeCollapsedRelPaths(relPaths) }),
    [persist],
  );
  const setPropertiesSortMode = useCallback(
    (mode: PropertySortMode) => persist({ propertiesSortMode: mode }),
    [persist],
  );
  const setTasksSortByDueDate = useCallback(
    (value: boolean) => persist({ tasksSortByDueDate: value }),
    [persist],
  );
  const setTasksHideCompleted = useCallback(
    (value: boolean) => persist({ tasksHideCompleted: value }),
    [persist],
  );
  const setTasksNotifyEnabled = useCallback(
    (value: boolean) => persist({ tasksNotifyEnabled: value }),
    [persist],
  );
  // L'heure arrive déjà validée (« HH:MM ») par la section Réglages.
  const setTasksNotifyTime = useCallback((value: string) => persist({ tasksNotifyTime: value }), [persist]);
  // Paramètres → Gestion des fichiers et des liens → "Fichier ouvert par
  // défaut" (voir NotesScreen.tsx, effet d'ouverture au démarrage) : quel
  // fichier ouvrir à chaque lancement de l'app / changement de coffre.
  const setDefaultOpenMode = useCallback(
    (mode: DefaultOpenMode) => persist({ defaultOpenMode: mode }),
    [persist],
  );
  const setDefaultOpenSpecificPath = useCallback(
    (relPath: string) => persist({ defaultOpenSpecificPath: relPath }),
    [persist],
  );
  const setEditorFontSize = useCallback((size: number) => persist({ editorFontSize: size }), [persist]);
  const setEditorFontFamily = useCallback(
    (family: EditorFontFamily) => persist({ editorFontFamily: family }),
    [persist],
  );
  const setEditorDefaultMode = useCallback(
    (mode: EditorViewMode) => persist({ editorDefaultMode: mode }),
    [persist],
  );
  const setOccurrencePreview = useCallback(
    (patch: { delayMs?: number; mouseHover?: boolean; underline?: boolean }) =>
      persist({ occurrencePreview: { ...preferences.occurrencePreview, ...patch } }),
    [persist, preferences.occurrencePreview],
  );
  const setEditorCloseBrackets = useCallback(
    (value: boolean) => persist({ editorCloseBrackets: value }),
    [persist],
  );
  const setNotifySaveSuccess = useCallback(
    (value: boolean) => persist({ notifySaveSuccess: value }),
    [persist],
  );
  const setEditorInlineTitle = useCallback(
    (value: boolean) => persist({ editorInlineTitle: value }),
    [persist],
  );
  // Un seul panneau à la fois (voir lib/useResizablePanel.ts) : merge sur
  // l'objet `sidebarLayout` courant plutôt que d'écraser les 3 entrées,
  // sinon redimensionner l'explorateur oublierait la largeur mémorisée du
  // panneau droit.
  const setSidebarPanelLayout = useCallback(
    (id: SidebarPanelId, layout: SidebarPanelLayout) =>
      persist({ sidebarLayout: { ...preferences.sidebarLayout, [id]: layout } }),
    [persist, preferences.sidebarLayout],
  );
  const setSidebarOrder = useCallback(
    (order: string[]) => persist({ sidebarOrder: order }),
    [persist],
  );
  const setHiddenSidebarItems = useCallback(
    (hidden: string[]) => persist({ hiddenSidebarItems: hidden }),
    [persist],
  );
  const resetSidebarLayout = useCallback(
    () => persist({ sidebarOrder: [], hiddenSidebarItems: [] }),
    [persist],
  );
  const setSettingsSectionOrder = useCallback(
    (order: string[]) => persist({ settingsSectionOrder: order }),
    [persist],
  );
  const setHiddenSettingsSections = useCallback(
    (hidden: string[]) => persist({ hiddenSettingsSections: hidden }),
    [persist],
  );
  const resetSettingsLayout = useCallback(
    () => persist({ settingsSectionOrder: [], hiddenSettingsSections: [] }),
    [persist],
  );
  const setShortcutOverrides = useCallback(
    (overrides: Record<string, string>) => persist({ shortcutOverrides: overrides }),
    [persist],
  );
  const toggleFavorite = useCallback(
    (relPath: string) => {
      const current = preferences.favoriteRelPaths;
      const next = current.includes(relPath)
        ? current.filter((path) => path !== relPath)
        : [...current, relPath];
      return persist({ favoriteRelPaths: next });
    },
    [persist, preferences.favoriteRelPaths],
  );
  const remapFavoritesAfterRename = useCallback(
    (oldRelPath: string, newRelPath: string) => {
      const current = preferences.favoriteRelPaths;
      const next = remapPathsAfterRename(current, oldRelPath, newRelPath);
      return next === current ? Promise.resolve() : persist({ favoriteRelPaths: next });
    },
    [persist, preferences.favoriteRelPaths],
  );

  const setAutoSyncEnabled = useCallback((value: boolean) => persist({ autoSyncEnabled: value }), [persist]);

  const resetPreferences = useCallback(() => {
    // La réplication par effet réécrira les défauts dans le coffre (et le
    // bridge.reset effacera le stockage local).
    setPreferences(DEFAULT_PREFERENCES);
    if (bridge) {
      bridge.reset().catch((error) => console.error('[preferences] échec de la réinitialisation :', error));
    }
  }, [bridge]);

  const getConfigPath = bridge?.getConfigPath;
  const revealConfigFolder = bridge?.revealConfigFolder;

  const colorScheme: 'light' | 'dark' =
    preferences.themeMode === 'system' ? (systemScheme === 'dark' ? 'dark' : 'light') : preferences.themeMode;

  const theme = useMemo<Theme & AppearanceTokens>(() => {
    const base = colorScheme === 'dark' ? darkTheme : lightTheme;
    const profile = resolveProfileWithVault(preferences, vaultAppearance, colorScheme);
    return buildTheme(base, profile, wallpapers[colorScheme]);
    // reloadVaultAppearance volontairement absent : le tick qu'il incrémente
    // relit appearance.json dans le state `vaultAppearance`, déjà dépendance
    // — le thème suit le rechargement sans dépendre du callback.
  }, [colorScheme, preferences, vaultAppearance, wallpapers]);

  // Application GLOBALE de l'apparence (v0.4.30) : une feuille de style
  // unique injectée/mise à jour — police racine (RNWeb hérite du body),
  // zoom = échelle de l'interface (proportionnel, Chromium), et rayon des
  // boutons (les Pressable rendent role="button" ; !important pour battre
  // les styles en ligne). L'éditeur de notes garde SES polices dédiées
  // (Paramètres → Éditeur) : elles priment sur la police globale.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const id = 'app-appearance';
    let style = document.getElementById(id) as HTMLStyleElement | null;
    if (!style) {
      style = document.createElement('style');
      style.id = id;
      document.head.appendChild(style);
    }
    style.textContent = [
      `body { font-family: ${theme.fontStack}; zoom: ${theme.fontScale}; }`,
    // Correctif v0.4.32 (vécu : « la police reste inchangée ») : les Text
    // RNWeb n'héritent PAS du font-family du body — on force l'héritage
    // sur tous les DESCENDANTS du body (jamais body lui-même : il
    // porterait la police par défaut du navigateur — vécu en test réel) sauf
    // l'éditeur CodeMirror (ses polices dédiées,
    // Paramètres → Éditeur, doivent primer).
      `body *:not(.cm-editor):not(.cm-content):not(.cm-gutters):not(.cm-tooltip) { font-family: inherit !important; }`,
      `[role="button"] { border-radius: ${theme.buttonRadius}px !important; }`,
    ].join('\n');
  }, [theme.fontStack, theme.fontScale, theme.buttonRadius]);

  // v0.4.34 (demande : « ne pas avoir à sauvegarder pour voir les effets ») :
  // application IMMÉDIATE en mémoire (le thème change à chaque réglage,
  // curseurs compris) + écriture disque REGROUPÉE (800 ms après le dernier
  // changement — un curseur tire des dizaines de valeurs par seconde).
  const vaultWriteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingVaultFile = useRef<VaultAppearanceFile | null>(null);
  // Écriture IMMÉDIATE (et awaitée) de l'apparence du coffre — utilisée par
  // le bouton « Sauvegarder » de la carte Personnalisation (demande
  // 2026-10-04 : sur Android l'écriture silencieuse pouvait échouer sans
  // aucun retour ; un bouton explicite montre le succès/échec) et par le
  // regroupement automatique ci-dessous. Résout APRÈS l'écriture disque.
  const saveVaultAppearance = useCallback(async (): Promise<void> => {
    if (vaultWriteTimer.current) {
      clearTimeout(vaultWriteTimer.current);
      vaultWriteTimer.current = null;
    }
    const toWrite = pendingVaultFile.current ?? vaultAppearance;
    pendingVaultFile.current = null;
    if (!toWrite) return; // rien à enregistrer (aucun réglage du coffre)
    if (typeof window === 'undefined' || !window.vault?.writeNote) return;
    const vaultApi = window.vault;
    await writeNoteIfChanged(
      (p) => vaultApi.readNote(p),
      (p, c) => vaultApi.writeNote(p, c),
      '.123ecriture/appearance.json',
      JSON.stringify(toWrite, null, 2),
    );
    // Le rechargement n'est pas nécessaire ici : setVaultAppearance a déjà
    // appliqué l'état (et writeNote invalide l'arbre côté adaptateur).
  }, [vaultAppearance]);
  const updateVaultAppearance = useCallback((file: VaultAppearanceFile): void => {
    setVaultAppearance(file);
    pendingVaultFile.current = file;
    if (vaultWriteTimer.current) clearTimeout(vaultWriteTimer.current);
    vaultWriteTimer.current = setTimeout(() => {
      // L'échec est DÉSORMAIS journalisé (avant : catch silencieux — une
      // écriture qui rate se voyait « réinitialisée » à la relance sans
      // aucune trace, vécu A13 2026-10-04).
      saveVaultAppearance().catch((error) => console.error('[apparence] échec de la sauvegarde :', error));
    }, 800);
  }, [saveVaultAppearance]);
  const resetVaultAppearance = useCallback(async (): Promise<void> => {
    if (typeof window === 'undefined' || !window.vault?.delete) return;
    await window.vault.delete('.123ecriture/appearance.json', { permanent: true, silent: true }).catch(() => undefined);
    setVaultAppearance(null);
  }, []);

  const value = useMemo<PreferencesContextValue>(
    () => ({
      preferences,
      preferencesLoaded,
      vaultPreferencesLoaded,
      setExplorerCollapsedRelPaths,
      theme,
      colorScheme,
      wallpapers,
      vaultAppearance,
      reloadVaultAppearance,
      updateVaultAppearance,
      saveVaultAppearance,
      resetVaultAppearance,
      setThemeMode,
      setAccentColor,
      setAppearance,
      importWallpaper,
      clearWallpaper,
      setNotesToolbarOrder,
      setNotesToolbarGroups,
      setCanvasToolbarOrder,
      setChartToolbarOrder,
      setAttachmentsFolder,
      setAutoCreateWikilinkTarget,
      setNewNoteLocation,
      setNewNoteCustomFolder,
      setTemplatesFolder,
      setDefaultNewNoteTemplate,
      setFormatting,
      setTemplateRules,
      toggleAiLock,
      setAiLockedPaths,
      setGraphGroups,
      updateGraphSettings,
      remapAiLocksAfterPathChange,
      setAiGateway,
      setAiChat,
      setFileSortMode,
      setExplorerExpandMode,
      setPropertiesSortMode,
      setTasksSortByDueDate,
      setTasksHideCompleted,
      setTasksNotifyEnabled,
      setTasksNotifyTime,
      setDefaultOpenMode,
      setDefaultOpenSpecificPath,
      setEditorFontSize,
      setEditorFontFamily,
      setEditorDefaultMode,
      setEditorCloseBrackets,
      setOccurrencePreview,
      setNotifySaveSuccess,
      setEditorInlineTitle,
      setSidebarPanelLayout,
      setSidebarOrder,
      setHiddenSidebarItems,
      resetSidebarLayout,
      setSettingsSectionOrder,
      setHiddenSettingsSections,
      resetSettingsLayout,
      setShortcutOverrides,
      toggleFavorite,
      remapFavoritesAfterRename,
      setAutoSyncEnabled,
      resetPreferences,
      reloadVaultPreferences,
      getConfigPath,
      revealConfigFolder,
    }),
    [
      preferences,
      preferencesLoaded,
      vaultPreferencesLoaded,
      setExplorerCollapsedRelPaths,
      theme,
      colorScheme,
      wallpapers,
      vaultAppearance,
      reloadVaultAppearance,
      updateVaultAppearance,
      saveVaultAppearance,
      resetVaultAppearance,
      setThemeMode,
      setAccentColor,
      setAppearance,
      importWallpaper,
      clearWallpaper,
      setNotesToolbarOrder,
      setNotesToolbarGroups,
      setCanvasToolbarOrder,
      setChartToolbarOrder,
      setAttachmentsFolder,
      setAutoCreateWikilinkTarget,
      setNewNoteLocation,
      setNewNoteCustomFolder,
      setTemplatesFolder,
      setDefaultNewNoteTemplate,
      setFormatting,
      setTemplateRules,
      toggleAiLock,
      setAiLockedPaths,
      setGraphGroups,
      updateGraphSettings,
      remapAiLocksAfterPathChange,
      setAiGateway,
      setAiChat,
      setFileSortMode,
      setExplorerExpandMode,
      setPropertiesSortMode,
      setTasksSortByDueDate,
      setTasksHideCompleted,
      setTasksNotifyEnabled,
      setTasksNotifyTime,
      setDefaultOpenMode,
      setDefaultOpenSpecificPath,
      setEditorFontSize,
      setEditorFontFamily,
      setEditorDefaultMode,
      setEditorCloseBrackets,
      setOccurrencePreview,
      setNotifySaveSuccess,
      setEditorInlineTitle,
      setSidebarPanelLayout,
      setSidebarOrder,
      setHiddenSidebarItems,
      resetSidebarLayout,
      setSettingsSectionOrder,
      setHiddenSettingsSections,
      resetSettingsLayout,
      setShortcutOverrides,
      toggleFavorite,
      remapFavoritesAfterRename,
      setAutoSyncEnabled,
      resetPreferences,
      reloadVaultPreferences,
      getConfigPath,
      revealConfigFolder,
    ],
  );

  return <PreferencesReactContext.Provider value={value}>{children}</PreferencesReactContext.Provider>;
}

export function usePreferences(): PreferencesContextValue {
  const ctx = useContext(PreferencesReactContext);
  if (!ctx) {
    throw new Error('usePreferences() doit être appelé sous <PreferencesProvider>');
  }
  return ctx;
}
