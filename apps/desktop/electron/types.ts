//////////////////////////////////////////////////////////////////////////////
//                                 types.ts                                  //  
//////////////////////////////////////////////////////////////////////////////

// Types partagés entre les fichiers du process principal Electron —
// regroupés ici pour éviter de les redéclarer dans chaque module (ex.
// `VaultRegistryEntry` utilisé par vaults.js ET vault.js). PAS partagés
// avec apps/mobile/types/global.d.ts (pas de `packages/shared-types`
// aujourd'hui) : chaque bout de l'app type ses propres frontières, une
// discipline de cohérence plutôt qu'un couplage technique — voir le plan de
// cette conversion. Les FORMES doivent malgré tout rester en phase avec
// leurs équivalents côté renderer (mêmes noms de champs) puisqu'elles
// traversent le pont IPC telles quelles (voir preload.ts).

export type VaultEntryKind = 'markdown' | 'canvas' | 'chart' | 'excalidraw' | 'code' | 'model';

export interface VaultNoteNode {
  type: 'note';
  relPath: string;
  name: string;
  modifiedAt: number;
  kind: VaultEntryKind;
}

export interface VaultFolderNode {
  type: 'folder';
  relPath: string;
  name: string;
  children: VaultTreeNode[];
}

export type VaultTreeNode = VaultNoteNode | VaultFolderNode;

// `.123ecriture/order.json` — une entrée par dossier PARENT (chemin
// relatif, "" pour la racine du vault), voir vault.ts.
export type VaultOrder = Record<string, string[]>;

export interface VaultRegistryEntry {
  id: string;
  name: string;
  path: string;
  cloudLinked: boolean;
  remoteVaultId: string | null;
}

export interface VaultIdentity {
  id: string;
  name: string;
  createdAt: string;
}

// Identité de l'APPAREIL (pas du coffre) pour le suivi « appareils
// connectés » d'un coffre distant : id stable générée une fois et persistée
// dans config.json, nom lisible = nom de la machine (os.hostname()).
export interface DeviceInfo {
  id: string;
  name: string;
}

// Config app-level (userData/config.json, voir config.ts) — `vaultPath`
// est l'ancien format (avant les coffres multiples), migré à la volée par
// vaults.ts ; gardé optionnel ici pour typer fidèlement ce qu'on peut
// effectivement lire d'un fichier existant.
export interface AppConfig {
  vaults?: VaultRegistryEntry[];
  activeVaultId?: string | null;
  vaultPath?: string;
  preferences?: Partial<Preferences>;
  // Option « mise à jour automatique » pilotée par updater.ts (défaut : true).
  autoUpdate?: boolean;
  // Identité stable de l'appareil (voir DeviceInfo) — absente au premier
  // lancement, générée alors par getOrCreateDeviceInfo().
  deviceId?: string;
}

export interface Subtask {
  id: string;
  text: string;
  done: boolean;
}

export interface TaskAttachment {
  relPath: string;
  name: string;
}

export interface Task {
  id: string;
  text: string;
  done: boolean;
  createdAt: string;
  listId: string;
  // Ajoutés pour la refonte façon Microsoft To Do — voir tasks.ts,
  // `normalizeTask` : absents des tâches créées avant cette fonctionnalité,
  // toujours normalisés (repli sur ''/[]/null) à la LECTURE plutôt que
  // migrés sur disque, même esprit tolérant que frontmatter.ts.
  description: string;
  subtasks: Subtask[];
  attachments: TaskAttachment[];
  // Date d'échéance optionnelle (AAAA-MM-JJ, null = pas d'échéance) —
  // normalisée elle aussi pour les tâches plus anciennes.
  dueDate?: string | null;
}

export interface TaskList {
  id: string;
  name: string;
  createdAt: string;
  // Navigateur hiérarchique (v0.4.48) : un item est soit une LISTE de
  // tâches, soit un DOSSIER de listes (isFolder) ; folderId = null à la
  // racine. order = position manuelle dans son scope (glisser-déposer).
  isFolder?: boolean;
  folderId?: string | null;
  order?: number;
  // Association à des notes du coffre (relPath, séparateurs « / ») — voir
  // apps/mobile/lib/tasks/taskNoteLinks.ts. Absent = aucune note associée.
  // Jamais écrit dans les notes ; une note supprimée laisse son chemin ici.
  linkedNotes?: string[];
}

export interface TaskListsData {
  lists: TaskList[];
  activeListId: string | null;
}

export interface CalendarEvent {
  id: string;
  title: string;
  date: string;
  time: string | null;
  allDay: boolean;
  notes: string;
  createdAt: string;
}

export interface CalendarEventInput {
  title: string;
  date: string;
  time?: string | null;
  allDay?: boolean;
  notes?: string;
}

// v0.4.50 : 'multi-options' (plusieurs choix) et 'bubbles' (valeurs en
// bulles) — miroir manuel de types/global.d.ts côté renderer (CLAUDE.md).
export type PropertyType =
  | 'text'
  | 'list'
  | 'number'
  | 'checkbox'
  | 'date'
  | 'datetime'
  | 'path'
  | 'options'
  | 'multi-options'
  | 'bubbles';

export interface PropertyDefinition {
  id: string;
  name: string;
  type: PropertyType;
  createdAt: string;
  // Uniquement pour type==='options' — liste des valeurs proposées (ex.
  // ["🟠 En cours", "🔴 Bloqué", "🟡 En attente"]), configurée dans
  // Paramètres → Gestion des propriétés. Absent/vide pour les autres types.
  options?: string[];
  // Fonction de propriété au niveau du coffre (voir
  // apps/mobile/lib/properties/formulas/vaultFormulas.ts).
  formula?: PropertyFormula;
}

export interface PropertyFormula {
  formule: string;
  auto?: boolean;
  updatedAt?: string;
}

export interface PropertyPatch {
  name?: string;
  type?: PropertyType;
  options?: string[];
  // null = retirer la fonction du coffre.
  formula?: PropertyFormula | null;
}

// Résumé honnête de la migration du frontmatter des notes déclenchée par un
// RENOMMAGE de propriété (voir properties:update dans properties.ts) —
// jamais un simple "OK" qui masquerait des notes non migrées (CLAUDE.md,
// "sauvegarde et gestion des données").
export interface PropertyRenameMigrationSummary {
  // Notes dont la clé de frontmatter a été renommée (ancienne → nouvelle)
  // et réécrites sur disque.
  migratedCount: number;
  // Notes qui avaient l'ancienne clé MAIS où la nouvelle portait déjà une
  // valeur — jamais écrasée, donc jamais touchées.
  skippedCount: number;
  // Notes où la lecture/écriture a échoué (fichier verrouillé, permissions,
  // disparu entre le listage et l'accès...) — migration interrompue pour
  // CETTE note seulement, jamais pour tout le coffre.
  errorCount: number;
}

// Réponse de properties:update — `migration` n'est présent que si CET appel
// a effectivement renommé la propriété (patch.name différent du nom
// existant) ; un simple changement de type/d'options n'a rien à migrer côté
// notes.
export interface PropertyUpdateResult {
  properties: PropertyDefinition[];
  migration?: PropertyRenameMigrationSummary;
}

export interface OccurrenceEntry {
  id: string;
  word: string;
  description: string;
  createdAt: string;
  // Depuis les occurrences reconnues dans le texte (2026-12) : mots-clés
  // (absents = le nom seul), note liée et couleur facultatives, date de
  // dernière modification (fusion de synchro). Voir
  // apps/mobile/lib/occurrences/occurrenceModel.ts.
  keywords?: string[];
  notePath?: string;
  color?: string;
  updatedAt?: string;
}

export interface OccurrencePatch {
  word?: string;
  description?: string;
  keywords?: string[];
  notePath?: string | null;
  color?: string | null;
}

export type ThemeMode = 'system' | 'light' | 'dark';

export interface ToolbarItemConfig {
  id: string;
  visible: boolean;
  // v0.4.39 : groupe collapsible personnalise (miroir de global.d.ts).
  group?: string;
}

export type NewNoteLocation = 'vaultRoot' | 'sameFolder' | 'custom';

export type EditorViewMode = 'source' | 'split' | 'reading';

// Police de l'éditeur — voir apps/mobile/components/MdxEditor.tsx
// (EDITOR_FONT_STACKS) pour les piles CSS correspondantes.
export type EditorFontFamily = 'system' | 'sans' | 'serif' | 'mono' | 'dyslexic';

// Ordre des fichiers/dossiers dans l'explorateur (voir walkTree dans
// vault.ts) — 'manual' applique la réorganisation glisser-déposer déjà
// enregistrée (.123ecriture/order.json) ; les autres modes l'ignorent
// (sans la perdre : re-choisir 'manual' la restaure). 'oldest' est le
// symétrique de 'recent' (plus ancien d'abord plutôt que plus récent).
export type FileSortMode = 'alphabetical' | 'recent' | 'oldest' | 'manual';

// "Fichier ouvert par défaut" — voir apps/mobile/components/NotesScreen.tsx
// et VaultBridge.getLastOpened/setLastOpened (.123ecriture/state.json,
// PAR coffre, voir vault.ts).
export type DefaultOpenMode = 'lastOpened' | 'newNote' | 'specific';

export interface Preferences {
  themeMode: ThemeMode;
  accentColor: string;
  notesToolbarOrder: ToolbarItemConfig[];
  canvasToolbarOrder: ToolbarItemConfig[];
  chartToolbarOrder: ToolbarItemConfig[];
  // Paramètres → Gestion des fichiers et des liens (voir SettingsScreen.tsx).
  attachmentsFolder: string;
  autoCreateWikilinkTarget: boolean;
  newNoteLocation: NewNoteLocation;
  newNoteCustomFolder: string;
  // Paramètres → Templates (miroir de apps/mobile/types/global.d.ts).
  templatesFolder?: string;
  defaultNewNoteTemplate?: string;
  // Paramètres → Formatage (miroir de apps/mobile/types/global.d.ts).
  formatting?: {
    rules: Record<string, boolean>;
    customRules: { id: string; name: string; pattern: string; replacement: string; flags: string; enabled: boolean }[];
    formatOnSave: boolean;
    includeFrontmatter: boolean;
    includeCode: boolean;
  };
  templateRules?: { folder: string; template: string }[];
  aiLockedPaths?: string[];
  graphGroups?: { id: string; query: string; color: string; shape?: string; hidden?: boolean; parentId?: string }[];
  graphSettings?: Record<string, unknown>;
  aiGateway?: {
    enabled: boolean;
    permissions: Record<'read' | 'search' | 'create' | 'edit' | 'move' | 'delete' | 'template' | 'format', 'deny' | 'ask' | 'allow'>;
    lockedFolders: string[];
    allowedVaultIds?: string[];
    lanEnabled?: boolean;
    lanAllowedIps?: string[];
    tokenHash?: string;
    tokenHint?: string;
    tokenCreatedAt?: string;
  };
  aiChat?: {
    provider: 'ollama' | 'openai' | 'gemini';
    baseUrl: string;
    model: string;
    name: string;
    systemPrompt: string;
    includeCurrentNote: boolean;
    apiKey?: string;
    temperature?: number;
    repeatPenalty?: number;
  };
  fileSortMode: FileSortMode;
  // Miroir de apps/mobile/types/global.d.ts — optionnels : une config
  // antérieure ne les a pas encore. explorerCollapsedRelPaths survit aux
  // mises à jour (écrit dans preferences.json du coffre).
  explorerExpandMode?: 'last' | 'all' | 'none';
  // Aperçu des occurrences sous le curseur (apps/mobile/lib/editor/
  // occurrencePreview.ts) : délai (ms), survol souris, soulignement en
  // pointillés. Facultatif : absent = valeurs par défaut (1500 ms, survol
  // activé, soulignement désactivé).
  occurrencePreview?: { delayMs?: number; mouseHover?: boolean; underline?: boolean };
  explorerCollapsedRelPaths?: string[];
  // Écran Tâches : tri par échéance et masquage des terminées — miroir de
  // apps/mobile/types/global.d.ts (types non partagés, à maintenir des deux
  // côtés).
  tasksSortByDueDate: boolean;
  tasksHideCompleted: boolean;
  defaultOpenMode: DefaultOpenMode;
  defaultOpenSpecificPath: string;
  // Paramètres → Éditeur.
  editorFontSize: number;
  editorFontFamily: EditorFontFamily;
  editorDefaultMode: EditorViewMode;
  editorCloseBrackets: boolean;
  editorInlineTitle: boolean;
  notifySaveSuccess: boolean;
  sidebarLayout: SidebarLayoutState;
  // Notes épinglées (voir NotesScreen.tsx, section "⭐ Favoris" en tête de
  // l'explorateur) — relPaths bruts plutôt qu'un registre séparé sous
  // .123ecriture/ : une préférence app-level comme le reste de ce fichier,
  // pas du contenu de vault. Un chemin qui ne correspond plus à rien
  // (renommé/supprimé depuis) est ignoré silencieusement à l'affichage
  // (voir findNodeByPath côté renderer), jamais purgé automatiquement ici.
  favoriteRelPaths: string[];
  // Paramètres → Compte et synchronisation : synchronise automatiquement
  // (au démarrage + à intervalle régulier) plutôt que seulement sur clic de
  // "Synchroniser maintenant" — voir apps/mobile/lib/sync/SyncStatusContext.tsx
  // pour le déclenchement réel. `false` par défaut : la sync manuelle reste
  // le comportement historique, ce choix n'est jamais fait à la place de
  // l'utilisatrice.
  autoSyncEnabled: boolean;
  // v0.4.30 : apparence PAR MODE — miroir de apps/mobile/lib/appearance.ts
  // (types non partagés, à maintenir des deux côtés, même convention que
  // le reste de cette interface). Optionnels : une config antérieure à la
  // v0.4.30 n'a aucun des deux.
  appearanceLight?: AppearanceProfile;
  appearanceDark?: AppearanceProfile;
  // Ordre & visibilité personnalisés de la barre latérale et des sections
  // Paramètres (lib/ui/navigationLayout.ts). Optionnels : rétrocompatibles.
  sidebarOrder?: string[];
  hiddenSidebarItems?: string[];
  settingsSectionOrder?: string[];
  hiddenSettingsSections?: string[];
  shortcutOverrides?: Record<string, string>;
}

// Miroir de AppearanceProfile (apps/mobile/lib/appearance.ts).
export interface AppearanceProfile {
  buttonColor: string;
  fontFamily:
    | 'system'
    | 'serif'
    | 'rounded'
    | 'monospace'
    | 'georgia'
    | 'verdana'
    | 'trebuchet'
    | 'courier';
  fontScale: number;
  backgroundColor: string;
  backgroundMode: 'color' | 'image';
  backgroundDim: number;
  borderColor: string;
  textColor: string;
  editorBackgroundColor: string;
  buttonStyle: 'filled' | 'outline' | 'ghost';
  buttonRadius: number;
}

export interface SidebarPanelLayout {
  width: number;
  collapsed: boolean;
}

export type SidebarPanelId = 'nav' | 'explorer' | 'rightPanel';

export type SidebarLayoutState = Record<SidebarPanelId, SidebarPanelLayout>;

export type UpdaterStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'up-to-date' }
  // Uniquement en mise à jour MANUELLE (option désactivée) : une version
  // plus récente existe, le téléchargement attend le clic sur « Télécharger ».
  | { state: 'available'; version: string }
  | { state: 'downloading'; version?: string; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string };

export interface ContextMenuItem {
  id: string;
  label: string;
}

export interface HashedNote {
  relPath: string;
  contentHash: string;
  sizeBytes: number;
  modifiedAt: number;
}

// Recherche globale (voir search.ts) — un résultat peut être un dossier ou
// une pièce jointe (aucun `VaultEntryKind` ne les couvre), d'où ce type
// élargi plutôt que de réutiliser VaultEntryKind tel quel. 'task'/
// 'calendar-event' étendent la recherche aux modules Tâches/Calendrier
// (electron/tasks.ts, electron/calendar.ts) — ni l'un ni l'autre n'a de
// fichier associé, d'où `relPath` vide ('') pour ces deux kinds.
export type SearchResultKind = VaultEntryKind | 'folder' | 'attachment' | 'task' | 'calendar-event';

export type SearchMatchType = 'title' | 'content' | 'tag' | 'property';

export interface SearchResult {
  relPath: string;
  name: string;
  kind: SearchResultKind;
  matchType: SearchMatchType;
  snippet?: string;
  matchCount?: number;
  needles?: string[];
  offset?: number;
  // Uniquement kind==='task' — de quoi rouvrir la tâche : une tâche n'existe
  // que dans le contexte de sa LISTE (voir tasklists:switch dans tasks.ts),
  // donc les deux identifiants sont nécessaires, pas juste `taskId`.
  taskId?: string;
  taskListId?: string;
  // Uniquement kind==='calendar-event' — `eventId` sert de clé de rendu,
  // `eventDate` (AAAA-MM-JJ) suffit à révéler le bon jour dans le
  // Calendrier (voir CalendarScreen.tsx, `openDay`).
  eventId?: string;
  eventDate?: string;
}

export interface SearchOptions {
  propertyId?: string;
  propertyValue?: string;
  caseSensitive?: boolean;
  // Plafond de résultats renvoyés (après tri : les meilleurs d'abord).
  limit?: number;
}

// Vue dédiée aux tags (voir NotesScreen.tsx, bascule Fichiers/Tags à côté
// du bouton de tri) — un `#mot-clé` peut apparaître dans plusieurs notes,
// d'où ce regroupement plutôt qu'une simple liste de notes. Construit par
// vault:list-tags (voir search.ts, qui réutilise déjà TAG_PATTERN/
// extractTags pour la recherche globale) à la demande, jamais tenu à jour
// en tâche de fond.
export interface TagNoteRef {
  relPath: string;
  name: string;
}

export interface TagGroup {
  tag: string;
  notes: TagNoteRef[];
}
