// Types des ponts exposés par apps/desktop/electron/preload.js via
// contextBridge. N'existent que côté Electron desktop (window.vault,
// window.updater, window.preferences, window.contextMenu sont undefined
// sur web/mobile — Phase 2 pour ces plateformes).
import type { NotesToolbarGroup as SharedNotesToolbarGroup } from '../lib/editor/notesToolbarActions';
export {};

declare global {
  // Type de fichier reconnu par le vault, dérivé de l'extension (voir
  // walkTree dans apps/desktop/electron/vault.js) — pilote l'aiguillage de
  // NotesScreen.tsx vers l'éditeur MDX, CanvasEditor.tsx ou ChartEditor.tsx,
  // et l'icône affichée par VaultTreeView.tsx. 'code' = fichiers de
  // programmation (.py/.ts/.js/…, voir lib/codeLanguages.ts — éditeur
  // CodeEditor.tsx avec coloration + soulignements d'erreurs).
  type VaultEntryKind = 'markdown' | 'canvas' | 'chart' | 'excalidraw' | 'code' | 'model';

  interface VaultEntry {
    relPath: string;
    name: string;
    modifiedAt: number;
    kind: VaultEntryKind;
    size?: number;
  }

  interface VaultFolderEntry {
    relPath: string;
    name: string;
  }

  type VaultNoteNode = { type: 'note' } & VaultEntry;
  type VaultFolderNode = { type: 'folder'; relPath: string; name: string; children: VaultTreeNode[] };
  type VaultTreeNode = VaultNoteNode | VaultFolderNode;

  interface VaultBridge {
    // Android 100 % cloud (v0.4.96) : poignée de synchro du coffre cloud.
    // Absente sur desktop (le moteur classique hash/diff s’applique).
    cloudSync?: import("../lib/storage/cloud/cloudVaultCore").CloudSyncHandle;
    chooseFolder: () => Promise<string | null>;
    getCurrentPath: () => Promise<string | null>;
    listTree: () => Promise<VaultTreeNode[]>;
    readNote: (relPath: string) => Promise<string>;
    writeNote: (relPath: string, content: string) => Promise<void>;
    // v0.4.66 — PIÈCES JOINTES SYNCHRONISÉES : lecture/écriture BINAIRE
    // (base64) pour les fichiers non-texte (images, PDF, audio…) — le moteur
    // de synchro les utilise pour les push/pull des pièces jointes
    // (SYNC_ATTACHMENT_EXTENSIONS). Optionnels : leur absence (web) fait
    // passer ces fichiers en « non synchronisés sur cet appareil ».
    readNoteBinary?: (relPath: string) => Promise<string>;
    writeNoteBinary?: (relPath: string, base64: string) => Promise<void>;
    createNote: (name: string, parentRelPath?: string, kind?: VaultEntryKind) => Promise<VaultEntry>;
    createFolder: (name: string, parentRelPath?: string) => Promise<VaultFolderEntry>;
    rename: (relPath: string, newName: string) => Promise<{ relPath: string; name: string }>;
    move: (
      relPath: string,
      destinationParentRelPath?: string,
    ) => Promise<{ relPath: string; name: string }>;
    setPath: (relPath: string, newRelPath: string) => Promise<{ relPath: string; name: string }>;
    // Confirmation NATIVE (dialog.showMessageBox) déjà gérée côté main
    // process (voir vault.ts, `vault:delete`) — `deleted: false` si
    // l'utilisatrice a annulé, jamais de suppression silencieuse.
    // `options.silent` (v0.4.25) : réservé au moteur de synchro (tombestones
    // distantes appliquées en masse) — pas de confirmation par fichier, et
    // élagage des dossiers parents devenus vides.
    // v0.4.26 : supprimer = DÉPLACER vers `.trash/` (corbeille du coffre,
    // synchronisée) ; `options.permanent` détruit réellement (réservé à la
    // corbeille). Toute cible déjà sous `.trash/` est détruite.
    delete: (
      relPath: string,
      options?: { silent?: boolean; permanent?: boolean },
    ) => Promise<{ deleted: boolean }>;
    // Corbeille du coffre actif (v0.4.26) — fichiers sous `.trash/`
    // (relPath préfixés `.trash/`, séparateurs `/`), triés du plus récent au
    // plus ancien. [] si pas de corbeille. Optionnel : pont desktop seul
    // (web/mobile n'ont pas de corbeille synchronisée).
    listTrash?: () => Promise<{ relPath: string; sizeBytes: number; modifiedAt: string }[]>;
    // Voir Preferences.defaultOpenMode==='lastOpened' — par coffre (voir
    // vault.ts, .123ecriture/state.json), pas app-level.
    getLastOpened: () => Promise<string | null>;
    setLastOpened: (relPath: string | null) => Promise<void>;
    // Dossiers repliés de l'explorateur, même fichier state.json (par
    // coffre) — persistés pour retrouver l'arborescence au redémarrage.
    getCollapsedPaths: () => Promise<string[]>;
    setCollapsedPaths: (relPaths: string[]) => Promise<void>;
    // Onglets de notes ouverts (relPaths ordonnés), même fichier
    // state.json (par coffre) — persistés pour retrouver les onglets au
    // redémarrage (voir NotesScreen.tsx, barre d'onglets).
    getOpenTabs: () => Promise<string[]>;
    setOpenTabs: (relPaths: string[]) => Promise<void>;
    ensureDailyNote: (dateIso: string) => Promise<VaultEntry>;
    reorder: (parentRelPath: string | undefined, orderedNames: string[]) => Promise<VaultTreeNode[]>;
    // Rescan SAF complet du coffre — natif uniquement (optionnel : le pont
    // Electron relit le disque à chaque listTree, pas besoin).
    rescan?: () => Promise<void>;
    // `format` (cartographie) : filtre le sélecteur sur un format d'image.
    importAttachment: (format?: string) => Promise<{ relPath: string; name: string } | null>;
    // Pièce jointe déjà lue (collage, glisser-déposer, bouton Android) :
    // copiée dans `<attachmentsFolder>/` (créé s'il manque), nom libre
    // (`photo 2.jpg`). Optionnel : le coffre web ne l'implémente pas.
    importAttachmentData?: (name: string, base64: string, mimeType?: string) => Promise<{ relPath: string; name: string }>;
    readAttachmentDataUrl: (relPath: string) => Promise<string>;
    // Ouvre une pièce jointe hors de l'app (bouton « Ouvrir » des images non
    // affichables) — desktop : application par défaut ; web : téléchargement.
    // Absent sur Android (pas d'ouverture par intent pour l'instant).
    openAttachment?: (relPath: string) => Promise<void>;
    // Voir "Dupliquer" dans le menu contextuel de NotesScreen.tsx — copie
    // dans le MÊME dossier, suffixée " (copie)"/" (copie 2)"...
    duplicate: (relPath: string) => Promise<VaultEntry>;
    // Voir la bascule Fichiers/Tags de NotesScreen.tsx — chargé à la
    // demande (pas de flux poussé), voir apps/desktop/electron/search.ts.
    listTags: () => Promise<TagGroup[]>;
    // Dates du fichier (matérialisation de created/modified dans le
    // frontmatter à la sauvegarde, voir NotesScreen.tsx). OPTIONNEL :
    // l'adaptateur natif Android ne l'implémente pas encore — le renderer
    // retombe alors sur Date.now() (pas de matérialisation fiable, jamais
    // de crash).
    getTimestamps?: (relPath: string) => Promise<NoteTimestamps>;
  }

  interface NoteTimestamps {
    // Millisecondes epoch (birthtime côté desktop ; le web n'expose pas de
    // date de création → fallback sur la date de modification).
    createdAt: number;
    modifiedAt: number;
  }

  interface VaultRegistryEntry {
    id: string;
    name: string;
    path: string;
    cloudLinked: boolean;
    remoteVaultId: string | null;
  }

  // Identité de l'appareil pour « appareils connectés » (voir
  // apps/desktop/electron/vaults.ts getOrCreateDeviceInfo / pont web).
  interface DeviceInfo {
    id: string;
    name: string;
  }

  interface VaultsBridge {
    list: () => Promise<VaultRegistryEntry[]>;
    getActive: () => Promise<string | null>;
    // `title` optionnel : question affichée par le sélecteur de dossier
    // (« Où placer les fichiers de « X » ? » lors de la connexion d'un
    // coffre distant) — ignoré par le pont web (pas de titre natif).
    addExisting: (title?: string) => Promise<VaultRegistryEntry[]>;
    deviceInfo: () => Promise<DeviceInfo>;
    // Crée un coffre : sélecteur d'emplacement natif, puis sous-dossier
    // `name` créé à cet endroit. `title` = question affichée par le
    // sélecteur ; `vaultName` = nom AFFICHÉ du coffre quand il doit différer
    // du dossier (connexion d'un coffre distant : garde le nom original même
    // si le dossier est dédoublonné « X 2 »). Titre/nom ignorés par les ponts
    // sans sélecteur titré (web/natif).
    createNew: (name: string, title?: string, vaultName?: string) => Promise<VaultRegistryEntry[]>;
    switch: (id: string) => Promise<VaultRegistryEntry[]>;
    rename: (id: string, name: string) => Promise<VaultRegistryEntry[]>;
    remove: (id: string) => Promise<VaultRegistryEntry[]>;
    setCloudLink: (
      id: string,
      payload: { linked: boolean; remoteVaultId?: string | null },
    ) => Promise<VaultRegistryEntry[]>;
    // Déconnexion d'un coffre distant : SUPPRIME le contenu visible du
    // dossier (voir vaults.ts clearVaultContent) — desktop uniquement pour
    // l'instant, optionnel car les ponts web/natifs ne l'implémentent pas.
    clearVaultContent?: (id: string) => Promise<void>;
    // Santé des emplacements (desktop) : 'missing' = dossier enregistré
    // disparu, 'no-identity' = dossier témoin vide d'identité (coffre
    // déplacé). Voir vaults.ts checkVaultFolders.
    checkVaultFolders?: () => Promise<Record<string, 'ok' | 'missing' | 'no-identity'>>;
    // Retrouve un coffre déplacé (sélecteur natif + validation d'identité).
    // Retourne la liste mise à jour, ou null si annulé.
    relocateVault?: (id: string) => Promise<VaultRegistryEntry[] | null>;
    onChanged: (callback: (vaults: VaultRegistryEntry[]) => void) => () => void;
    // Android 100 % cloud (v0.4.96) : plus de dossiers locaux ; import
    // UNIQUE (lecture seule) d'un ancien coffre SAF non lié.
    cloudOnly?: boolean;
    importLegacy?: (
      id: string,
      ownerId: string,
      onProgress?: (done: number, total: number) => void,
    ) => Promise<import("../lib/storage/cloud/legacyImportCore").ImportReport | null>;
  }

  interface AuthBridge {
    openExternal: (url: string) => Promise<void>;
    onCallback: (callback: (url: string) => void) => () => void;
    // Desktop uniquement : URL de callback reçue au démarrage à froid via
    // argv (voir apps/desktop/electron/auth.ts) — absente en navigateur pur,
    // où le retour OAuth passe par le rechargement de page.
    takePendingUrl?: () => Promise<string | null>;
  }

  interface HashedNote {
    relPath: string;
    contentHash: string;
    sizeBytes: number;
    modifiedAt: number;
  }

  interface SyncBridge {
    hashVaultTree: () => Promise<HashedNote[]>;
    // Dossiers du coffre (chemins relatifs, y compris vides) — optionnel.
    listFolders?: () => Promise<string[]>;
    // Premier parcours COMPLET du coffre réussi ? Sinon aucune suppression
    // n'est propagée (Android VaultFs) — absent = considéré complet.
    isFullyIndexed?: () => boolean;
    // Verrou anti-bascule (v0.4.54) : posé par le moteur au début de chaque
    // cycle, retiré à la fin — pendant le cycle, changer de coffre actif
    // est refusé (desktop ; les autres plateformes l'omettent et
    // dégradent).
    setVaultLock?: (active: boolean) => Promise<boolean>;
    // Synchro continue (v0.4.20, desktop) : surveillance du coffre actif et
    // notification de chaque modification de contenu — optionnels, les
    // autres plateformes dégradent vers le cycle minute.
    watchRestart?: () => Promise<boolean>;
    watchPause?: () => Promise<boolean>;
    watchResume?: () => Promise<boolean>;
    onLocalChanged?: (callback: (filename: string) => void) => () => void;
  }

  interface CalendarEvent {
    id: string;
    title: string;
    date: string; // AAAA-MM-JJ
    time: string | null; // HH:MM, null si allDay
    allDay: boolean;
    notes: string;
    createdAt: string;
  }

  interface CalendarEventInput {
    title: string;
    date: string;
    time?: string | null;
    allDay?: boolean;
    notes?: string;
  }

  interface CalendarBridge {
    listEvents: () => Promise<CalendarEvent[]>;
    addEvent: (input: CalendarEventInput) => Promise<CalendarEvent[]>;
    updateEvent: (id: string, patch: Partial<CalendarEventInput>) => Promise<CalendarEvent[]>;
    removeEvent: (id: string) => Promise<CalendarEvent[]>;
  }

  // Schéma global de propriétés typées (voir PropertiesPanel.tsx) — ne
  // porte que la DÉFINITION (nom + type) ; les valeurs vivent dans le
  // frontmatter YAML de chaque note (voir lib/frontmatter.ts).
  type PropertyType =
    | 'text'
    | 'list'
    | 'number'
    | 'checkbox'
    | 'date'
    | 'datetime'
    | 'path'
    | 'options'
    // v0.4.50 : 'multi-options' = comme 'options' mais PLUSIEURS choix
    // possibles (valeur = tableau) ; 'bubbles' = liste de valeurs rendue en
    // bulles ajoutables/supprimables (tags, aliases…).
    | 'multi-options'
    | 'bubbles';

  interface PropertyDefinition {
    id: string;
    name: string;
    type: PropertyType;
    createdAt: string;
    // Uniquement pour type==='options' — liste des valeurs proposées (ex.
    // ["🟠 En cours", "🔴 Bloqué"]), configurée dans Paramètres → Gestion
    // des propriétés.
    options?: string[];
    // Fonction de propriété AU NIVEAU DU COFFRE (2026-12-12) : formule par
    // défaut de toutes les notes qui portent la propriété — voir
    // lib/properties/formulas/vaultFormulas.ts. Absente = aucune.
    formula?: PropertyFormula;
  }

  interface PropertyFormula {
    formule: string;
    // Recalcul automatique à l'ouverture / l'enregistrement d'une note.
    auto?: boolean;
    updatedAt?: string;
  }

  interface PropertyPatch {
    name?: string;
    type?: PropertyType;
    options?: string[];
    // null = retirer la fonction du coffre.
    formula?: PropertyFormula | null;
  }

  // Résumé honnête de la migration du frontmatter des notes déclenchée par
  // un RENOMMAGE de propriété (voir apps/desktop/electron/properties.ts,
  // `migrateRenamedPropertyInVault`) — jamais un simple "OK" qui masquerait
  // des notes non migrées.
  interface PropertyRenameMigrationSummary {
    // Notes dont la clé de frontmatter a été renommée et réécrites sur
    // disque.
    migratedCount: number;
    // Notes qui avaient l'ancienne clé MAIS où la nouvelle portait déjà une
    // valeur — jamais écrasée, donc jamais touchées.
    skippedCount: number;
    // Notes où la lecture/écriture a échoué — migration interrompue pour
    // CETTE note seulement, jamais pour tout le coffre.
    errorCount: number;
  }

  // `migration` n'est présent que si CET appel a effectivement renommé la
  // propriété (patch.name différent du nom existant) ; un simple changement
  // de type/d'options n'a rien à migrer côté notes.
  interface PropertyUpdateResult {
    properties: PropertyDefinition[];
    migration?: PropertyRenameMigrationSummary;
  }

  // Résultat du scan du coffre (PropertiesBridge.scanVault) : enregistre
  // automatiquement les clés de frontmatter trouvées dans les notes qui
  // n'ont pas encore de définition (types déduits, voir
  // lib/propertyTypes.ts inferPropertyType) et compte, pour CHAQUE
  // propriété, le nombre de notes qui la portent (demande utilisateur :
  // « un petit chiffre » dans la Gestion des propriétés).
  interface PropertyScanResult {
    properties: PropertyDefinition[];
    // Clé = nom EXACT de la propriété ; les clés système created/modified
    // (matérialisées par l'app) ne sont ni enregistrées ni comptées.
    usage: Record<string, number>;
    createdCount: number;
  }

  interface PropertiesBridge {
    list: () => Promise<PropertyDefinition[]>;
    create: (name: string, type: PropertyType, options?: string[]) => Promise<PropertyDefinition[]>;
    update: (id: string, patch: PropertyPatch) => Promise<PropertyUpdateResult>;
    remove: (id: string) => Promise<PropertyDefinition[]>;
    scanVault: () => Promise<PropertyScanResult>;
  }

  // Dictionnaire personnel des {{occurrences}} (voir OccurrencesPanel.tsx,
  // lib/markdownPlugins.ts, lib/mdxLivePreview.ts). Renommer un mot
  // (`update` avec `word`) réécrit `{{ancien}}`→`{{nouveau}}` dans tout le
  // vault côté main process (apps/desktop/electron/occurrences.js) — pas
  // juste dans le registre.
  interface OccurrenceEntry {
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

  interface OccurrencePatch {
    word?: string;
    description?: string;
    keywords?: string[];
    notePath?: string | null;
    color?: string | null;
  }

  interface OccurrencesBridge {
    list: () => Promise<OccurrenceEntry[]>;
    create: (word: string, description?: string) => Promise<OccurrenceEntry[]>;
    update: (id: string, patch: OccurrencePatch) => Promise<OccurrenceEntry[]>;
    remove: (id: string) => Promise<OccurrenceEntry[]>;
    findNotes: (word: string) => Promise<string[]>;
  }

  // Recherche globale (voir SearchDialog.tsx, CommandPalette.tsx,
  // apps/desktop/electron/search.ts) — un résultat peut être un dossier ou
  // une pièce jointe, aucun VaultEntryKind ne les couvre, d'où ce type
  // élargi. 'task'/'calendar-event' étendent la recherche aux modules
  // Tâches/Calendrier — ni l'un ni l'autre n'a de fichier associé, d'où
  // `relPath` vide ('') pour ces deux kinds (voir lib/searchResults.ts pour
  // la logique d'ouverture partagée).
  type SearchResultKind = VaultEntryKind | 'folder' | 'attachment' | 'task' | 'calendar-event';
  type SearchMatchType = 'title' | 'content' | 'tag' | 'property';

  interface SearchResult {
    relPath: string;
    name: string;
    kind: SearchResultKind;
    matchType: SearchMatchType;
    snippet?: string;
    // Nombre de correspondances dans le fichier (extrait), et termes à
    // surligner (requête structurée : plusieurs aiguilles possibles).
    matchCount?: number;
    needles?: string[];
    // Position dans le fichier brut (pour ouvrir l'éditeur au bon endroit).
    offset?: number;
    // Uniquement kind==='task' — une tâche n'existe que dans le contexte de
    // sa LISTE (voir TaskListsBridge.switch), les deux identifiants sont
    // donc nécessaires pour la rouvrir.
    taskId?: string;
    taskListId?: string;
    // Uniquement kind==='calendar-event' — `eventDate` (AAAA-MM-JJ) suffit à
    // révéler le bon jour dans le Calendrier (CalendarScreen.tsx, openDay).
    eventId?: string;
    eventDate?: string;
  }

  interface SearchOptions {
    propertyId?: string;
    propertyValue?: string;
    caseSensitive?: boolean;
    // Plafond de résultats renvoyés (après tri : les meilleurs d'abord).
    limit?: number;
  }

  // Entrée de l'index des NOMS (recherche par lettres, lib/search/nameSearch.ts).
  interface SearchFileEntry {
    relPath: string;
    name: string;
    fileName: string;
    kind: SearchResultKind;
  }

  interface SearchBridge {
    // Recherche DANS LE CONTENU (opérateurs, extraits) : bouton explicite
    // « Contenu » de l'explorateur. Hors thread UI, annulée par la requête
    // suivante ou par `cancel()` ; une recherche annulée répond [].
    run: (query: string, options?: SearchOptions) => Promise<SearchResult[]>;
    cancel?: () => void | Promise<void>;
    // Noms de TOUS les fichiers, pièces jointes comprises (aucun contenu lu).
    // Absent sur Android : l'arborescence du coffre suffit.
    listFiles?: () => Promise<SearchFileEntry[]>;
  }

  // Vue dédiée aux tags (voir NotesScreen.tsx, bascule Fichiers/Tags à côté
  // du bouton de tri ⇅) — un `#mot-clé` peut apparaître dans plusieurs
  // notes, d'où ce regroupement (voir VaultBridge.listTags,
  // apps/desktop/electron/search.ts).
  interface TagNoteRef {
    relPath: string;
    name: string;
  }

  interface TagGroup {
    tag: string;
    notes: TagNoteRef[];
  }

  // Contenu d'un fichier `.chart` (voir defaultContentForKind dans
  // apps/desktop/electron/vault.js) — plus de registre multi-feuilles
  // séparé (SheetListsBridge/SheetBridge supprimés) : un `.chart` est lu/
  // écrit via VaultBridge.readNote/writeNote comme n'importe quel fichier
  // du vault, son CONTENU (texte JSON) a cette forme.
  interface SheetColumn {
    id: string;
    name: string;
  }

  interface SheetRow {
    id: string;
    cells: Record<string, string>;
  }

  type SheetChartType = 'bar' | 'line' | 'pie';

  interface SheetChartConfig {
    type: SheetChartType;
    labelColumnId: string | null;
    valueColumnIds: string[];
  }

  interface SheetData {
    columns: SheetColumn[];
    rows: SheetRow[];
    chart: SheetChartConfig | null;
  }

  // Champs alignés sur JSON Canvas (spec ouverte publiée par Obsidian,
  // https://jsoncanvas.org — voir lib/canvas.ts) : un `.canvas` est un
  // fichier du vault comme un autre (plus de registre séparé, voir
  // CanvasEditor.tsx), lu/écrit via VaultBridge.readNote/writeNote comme
  // n'importe quelle note — son CONTENU (texte JSON) a cette forme.
  // Obsidian écrit aussi 'link' (url) et 'group' (cadre avec label).
  type CanvasNodeType = 'text' | 'file' | 'link' | 'group';

  interface CanvasNode {
    id: string;
    type: CanvasNodeType;
    x: number;
    y: number;
    width: number;
    height: number;
    text?: string; // type 'text'
    file?: string; // type 'file' — relPath de la note référencée
    title?: string; // type 'file' — titre affiché, mis en cache au choix de la note
    subpath?: string; // type 'file' — ancre (#Titre) dans la note
    url?: string; // type 'link'
    label?: string; // type 'group'
    collapsed?: boolean; // type 'group' — groupe replié (champ 123Écriture, ignoré par Obsidian)
    expandedHeight?: number; // type 'group' — hauteur avant repli
    collapsedSections?: string[]; // type 'text' — sections repliées de la carte
    // Couleur JSON Canvas : préréglage '1'…'6' ou hex '#rrggbb'.
    color?: string;
  }

  type CanvasEdgeSide = 'top' | 'right' | 'bottom' | 'left';

  interface CanvasEdge {
    id: string;
    fromNode: string;
    fromSide?: CanvasEdgeSide;
    toNode: string;
    toSide?: CanvasEdgeSide;
    fromEnd?: 'none' | 'arrow';
    toEnd?: 'none' | 'arrow';
    color?: string;
    label?: string;
  }

  interface CanvasData {
    nodes: CanvasNode[];
    edges: CanvasEdge[];
  }

  // Scène Excalidraw minimale (voir ExcalidrawEditor.tsx) — forme du
  // fichier natif `.excalidraw` (https://excalidraw.com), pour rester
  // compatible si le vrai outil de dessin (`@excalidraw/excalidraw`) est
  // intégré plus tard ; `elements`/`appState` volontairement non typés
  // finement tant qu'aucun outil ne les manipule vraiment (scaffolding
  // seulement cette session, voir docs/ARCHITECTURE.md §4).
  interface ExcalidrawData {
    type: 'excalidraw';
    version: number;
    elements: unknown[];
    appState: Record<string, unknown>;
  }

  type UpdaterStatus =
    | { state: 'idle' }
    | { state: 'checking' }
    | { state: 'up-to-date' }
    // Uniquement en mise à jour manuelle (option désactivée) : le
    // téléchargement attend le clic sur « Télécharger ».
    | { state: 'available'; version: string }
    | { state: 'downloading'; version?: string; percent: number }
    | { state: 'ready'; version: string }
    | { state: 'error'; message: string };

  interface UpdaterBridge {
    getVersion: () => Promise<string>;
    getStatus: () => Promise<UpdaterStatus>;
    check: () => Promise<void>;
    quitAndInstall: () => Promise<void>;
    getAutoUpdate: () => Promise<boolean>;
    setAutoUpdate: (enabled: boolean) => Promise<boolean>;
    download: () => Promise<{ ok: boolean; error?: string }>;
    // Bouton de secours (v0.4.55) : ouvre la page des releases dans le
    // navigateur quand le flux automatique échoue.
    openReleasesPage?: () => Promise<boolean>;
    onStatusChange: (callback: (status: UpdaterStatus) => void) => () => void;
  }

  type ThemeMode = 'system' | 'light' | 'dark';

  interface ToolbarItemConfig {
    id: string;
    visible: boolean;
    // v0.4.39 : groupe COLLAPSIBLE personnalise (Parametres -> Editeur) :
    // les items partageant le meme `group` sont regroupes sous UN bouton
    // (libelle = nom du groupe) qui deploie une seconde rangee. Absent =
    // bouton individuel. Le groupement auto des titres (Hn) reste applique
    // en plus quand les Hx n'ont pas de groupe explicite.
    group?: string;
  }

  // Groupes CONTENEURS de la barre d'outils Notes (v0.4.43) — ordonnés,
  // nommables, dépliants ou non, portant leurs boutons dans l'ordre (voir
  // lib/notesToolbarActions.ts). Un bouton absent des groupes est masqué.
  type NotesToolbarGroup = SharedNotesToolbarGroup;

  type NewNoteLocation = 'vaultRoot' | 'sameFolder' | 'custom';

  type EditorViewMode = 'source' | 'split' | 'reading';

  // Police de l'éditeur (voir MdxEditor.tsx, `.cm-scroller`) — polices web-
  // safe/multiplateforme uniquement (pas de chargement de fichier de police
  // custom pour l'instant), 'system' garde le comportement actuel
  // (`fontFamily: 'inherit'`, hérite de la police système du thème).
  type EditorFontFamily = 'system' | 'sans' | 'serif' | 'mono' | 'dyslexic';

  // Ordre des fichiers/dossiers dans l'explorateur (voir walkTree dans
  // apps/desktop/electron/vault.ts) — 'manual' applique la réorganisation
  // glisser-déposer déjà enregistrée ; les deux autres modes l'ignorent
  // (sans la perdre : re-choisir 'manual' la restaure).
  type FileSortMode = 'alphabetical' | 'recent' | 'oldest' | 'manual';

  // "Fichier ouvert par défaut" (voir NotesScreen.tsx, effet d'ouverture au
  // démarrage) : 'lastOpened' rouvre la dernière note active de CE coffre
  // (voir VaultBridge.getLastOpened/setLastOpened, .123ecriture/state.json
  // côté vault.ts — par coffre, pas app-level, puisque "la dernière note"
  // n'a de sens que dans le coffre où elle a été ouverte) ; 'newNote' crée
  // une note vierge à chaque démarrage ; 'specific' ouvre toujours
  // `defaultOpenSpecificPath` ci-dessous.
  type DefaultOpenMode = 'lastOpened' | 'newNote' | 'specific';

  // État d'ouverture des dossiers de l'explorateur au chargement d'un coffre
  // (Paramètres → Gestion des fichiers et des liens) : 'last' restaure les
  // replis persistés (preferences.json, avec migration depuis
  // .123ecriture/state.json — voir lib/notes/explorerCollapsed.ts),
  // 'all' déplie toute l'arborescence, 'none' la démarre entièrement repliée.
  type ExplorerExpandMode = 'last' | 'all' | 'none';

  // Tri de la liste de Paramètres › Gestion des propriétés — voir
  // lib/properties/propertySort.ts.
  type PropertySortMode = 'alpha-asc' | 'alpha-desc' | 'type' | 'usage';

  interface Preferences {
    themeMode: ThemeMode;
    accentColor: string;
    notesToolbarOrder: ToolbarItemConfig[];
    notesToolbarGroups: NotesToolbarGroup[];
    // Boutons existants lors du dernier enregistrement des groupes : un
    // bouton hors groupe ET connu reste masqué ; un bouton inconnu (version
    // plus récente) est ajouté visible (normalizeNotesToolbarGroups).
    notesToolbarKnownButtons?: string[];
    canvasToolbarOrder: ToolbarItemConfig[];
    chartToolbarOrder: ToolbarItemConfig[];
    // Paramètres → Gestion des fichiers et des liens.
    attachmentsFolder: string;
    autoCreateWikilinkTarget: boolean;
    newNoteLocation: NewNoteLocation;
    newNoteCustomFolder: string;
    // Paramètres → Templates : dossier des modèles ('' = détection
    // automatique MODÈLES/TEMPLATES) et modèle appliqué aux nouveaux
    // fichiers (relPath, '' = aucun). Optionnels : configurations anciennes.
    templatesFolder?: string;
    defaultNewNoteTemplate?: string;
    // Paramètres → Formatage (v0.4.100, lib/editor/formatter.ts) — lu via
    // normalizeFormattingSettings (absent = réglages par défaut).
    formatting?: {
      rules: Record<string, boolean>;
      customRules: { id: string; name: string; pattern: string; replacement: string; flags: string; enabled: boolean }[];
      formatOnSave: boolean;
      includeFrontmatter: boolean;
      includeCode: boolean;
    };
    // Règles « dossier du coffre → fichier template » (v0.4.100) : la plus
    // spécifique s'applique à la création, sinon defaultNewNoteTemplate.
    templateRules?: { folder: string; template: string }[];
    // Dossiers/fichiers verrouillés pour l'IA (lib/ai/aiLock.ts) — hérités par les sous-dossiers.
    aiLockedPaths?: string[];
    // Vue graphique : groupes de couleurs par requête (lib/graph/graphGroups.ts), ordre = priorité.
    graphGroups?: { id: string; query: string; color: string; shape?: string; hidden?: boolean; parentId?: string }[];
    // Autres réglages du graphe (lib/graph/graphSettings.ts) : forme globale, formes par note…
    graphSettings?: import('../lib/graph/graphSettings').GraphSettings;
    // Passerelle IA (lib/ai/aiPolicy.ts) — jeton stocké en SHA-256 seulement.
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
    // Chat Assistant (lib/ai/aiSettings.ts) — connexion Ollama / LM Studio.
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
      reasoning?: boolean;
      webSearch?: 'off' | 'duckduckgo' | 'searxng';
      searxngUrl?: string;
    };
    fileSortMode: FileSortMode;
    // Ouverture des dossiers de l'explorateur au chargement du coffre —
    // voir ExplorerExpandMode ci-dessus et NotesScreen.tsx pour l'application
    // (au chargement ET à chaud quand le réglage change).
    explorerExpandMode: ExplorerExpandMode;
    // Dossiers repliés de l'explorateur (relPaths), persistés DANS le coffre
    // (.123ecriture/preferences.json, synchronisé) pour survivre aux mises
    // à jour. Optionnel : absent des configurations antérieures — dans ce
    // cas on migre depuis .123ecriture/state.json (voir
    // lib/notes/explorerCollapsed.ts). `[]` = tout déplié volontairement ;
    // ne pas confondre avec l'absence du champ.
    explorerCollapsedRelPaths?: string[];
    // Tri de la liste des propriétés (Paramètres › Gestion des propriétés),
    // mémorisé — optionnel : absent des configurations plus anciennes et du
    // côté Electron (qui conserve les champs qu'il ne connaît pas).
    propertiesSortMode?: PropertySortMode;
    // Écran Tâches : tri par échéance et masquage des terminées — mémorisés
    // d'une session à l'autre (ce sont des préférences de lecture stables,
    // comme fileSortMode pour les fichiers, pas des besoins d'une session).
    tasksSortByDueDate: boolean;
    tasksHideCompleted: boolean;
    // Notifications mobiles (mobile natif uniquement — voir
    // lib/taskNotifications.ts et settings/NotificationsSection.tsx) :
    // rappel local le jour de l'échéance d'une tâche non terminée, à
    // l'heure configurée. `tasksNotifyTime` est « HH:MM ».
    tasksNotifyEnabled: boolean;
    tasksNotifyTime: string;
    // Aperçu des occurrences sous le curseur (apps/mobile/lib/editor/
    // occurrencePreview.ts) : délai (ms), survol souris, soulignement en
    // pointillés. Facultatif : absent = valeurs par défaut (1500 ms, survol
    // activé, soulignement désactivé).
  occurrencePreview?: { delayMs?: number; mouseHover?: boolean; underline?: boolean };
    defaultOpenMode: DefaultOpenMode;
    // relPath du fichier à ouvrir quand defaultOpenMode==='specific' — '' si
    // aucun choisi (repli silencieux sur l'écran "Sélectionne ou crée une
    // note", pas de crash).
    defaultOpenSpecificPath: string;
    // Paramètres → Éditeur.
    editorFontSize: number;
    editorFontFamily: EditorFontFamily;
    editorDefaultMode: EditorViewMode;
    editorCloseBrackets: boolean;
    editorInlineTitle: boolean;
    // Bulle « Note enregistrée » (discrète, lib/notify) — Paramètres → Notifications.
    notifySaveSuccess: boolean;
    // Largeur/repli des 3 barres latérales redimensionnables au curseur
    // (voir lib/useResizablePanel.ts, components/ResizeHandle.tsx) : la
    // nav générale (AppShell.tsx), l'explorateur de fichiers et le panneau
    // droit Propriétés/Occurrences (les deux dans NotesScreen.tsx).
    // `collapsed` est un état séparé de `width` (pas juste width===0) pour
    // pouvoir mémoriser la dernière largeur "dépliée" et la restaurer telle
    // quelle en rouvrant.
    sidebarLayout: SidebarLayoutState;
    // Notes épinglées (voir NotesScreen.tsx, section "⭐ Favoris" en tête de
    // l'explorateur) — relPaths bruts ; un chemin qui ne correspond plus à
    // rien (renommé/supprimé depuis) est ignoré silencieusement à
    // l'affichage (findNodeByPath), jamais purgé automatiquement ici.
    favoriteRelPaths: string[];
    // Paramètres → Compte et synchronisation : synchronise automatiquement
    // (au démarrage + à intervalle régulier) plutôt que seulement sur clic
    // de "Synchroniser maintenant" — voir lib/sync/SyncStatusContext.tsx
    // pour le déclenchement réel. `false` par défaut : la sync manuelle
    // reste le comportement historique, ce choix n'est jamais fait à la
    // place de l'utilisatrice.
    autoSyncEnabled: boolean;
    // v0.4.30 : apparence PAR MODE (clair/sombre distincts) — profils
    // partiels volontairement (une ancienne config n'a aucun des deux : les
    // défauts de lib/appearance.ts s'appliquent, avec migration de
    // l'ancienne accentColor unique vers le mode clair).
    appearanceLight?: import('../lib/theme/appearance').AppearanceProfile;
    appearanceDark?: import('../lib/theme/appearance').AppearanceProfile;
    // Ordre & visibilité personnalisés de la barre latérale et des sections
    // Paramètres (lib/ui/navigationLayout.ts). Optionnels : rétrocompatibles.
    sidebarOrder?: string[];
    hiddenSidebarItems?: string[];
    settingsSectionOrder?: string[];
    hiddenSettingsSections?: string[];
    shortcutOverrides?: Record<string, string>;
  }

  interface SidebarPanelLayout {
    width: number;
    collapsed: boolean;
  }

  type SidebarPanelId = 'nav' | 'explorer' | 'rightPanel';

  type SidebarLayoutState = Record<SidebarPanelId, SidebarPanelLayout>;

  // Pont d'apparence (v0.4.30) — fonds d'écran : fichiers dédiés dans le
  // dossier de configuration (jamais dans config.json, trop lourd).
  // Optionnel : web/mobile n'ont pas d'image de fond (couleur uniquement).
  interface AppearanceBridge {
    getWallpapers: () => Promise<{ light?: string; dark?: string }>;
    // Sélecteur natif (images), enregistre le fichier, renvoie la dataURL —
    // null si annulé. Fichiers > 12 Mo refusés (alerte côté renderer).
    importWallpaper: (mode: 'light' | 'dark') => Promise<string | null>;
    clearWallpaper: (mode: 'light' | 'dark') => Promise<boolean>;
  }

  interface PreferencesBridge {
    get: () => Promise<Preferences>;
    set: (partial: Partial<Preferences>) => Promise<Preferences>;
    reset: () => Promise<Preferences>;
    getConfigPath: () => Promise<string>;
    revealConfigFolder: () => Promise<void>;
  }

  interface ContextMenuItem {
    id: string;
    label: string;
  }

  interface ContextMenuBridge {
    show: (items: ContextMenuItem[]) => Promise<string | null>;
  }

  interface Subtask {
    id: string;
    text: string;
    done: boolean;
  }

  interface TaskAttachment {
    relPath: string;
    name: string;
  }

  interface Task {
    id: string;
    text: string;
    done: boolean;
    createdAt: string;
    listId: string;
    description: string;
    subtasks: Subtask[];
    attachments: TaskAttachment[];
    // Date d'échéance optionnelle (AAAA-MM-JJ, null = pas d'échéance) —
    // miroir manuel de apps/desktop/electron/types.ts (voir CLAUDE.md).
    dueDate?: string | null;
  }

  interface TasksBridge {
    list: () => Promise<Task[]>;
    // `listId` optionnel : ajoute dans CETTE liste sans changer la liste
    // active (aperçu de tâches de l'éditeur) ; absent = liste active.
    add: (text: string, listId?: string) => Promise<Task[]>;
    toggle: (id: string) => Promise<Task[]>;
    remove: (id: string) => Promise<Task[]>;
    update: (
      id: string,
      patch: { text?: string; description?: string; dueDate?: string | null; listId?: string },
    ) => Promise<Task[]>;
    addSubtask: (taskId: string, text: string) => Promise<Task[]>;
    renameSubtask: (taskId: string, subtaskId: string, text: string) => Promise<Task[]>;
    toggleSubtask: (taskId: string, subtaskId: string) => Promise<Task[]>;
    removeSubtask: (taskId: string, subtaskId: string) => Promise<Task[]>;
    addAttachment: (taskId: string, attachment: TaskAttachment) => Promise<Task[]>;
    removeAttachment: (taskId: string, relPath: string) => Promise<Task[]>;
  }

  interface TaskList {
    id: string;
    name: string;
    createdAt: string;
    // Navigateur hiérarchique (v0.4.48, miroir manuel de
    // apps/desktop/electron/types.ts) : isFolder = DOSSIER de listes ;
    // folderId = null à la racine ; order = position manuelle dans son
    // scope (glisser-déposer, persistée dans tasklists.json).
    isFolder?: boolean;
    folderId?: string | null;
    order?: number;
    // Association à des notes du coffre (relPath, séparateurs « / ») — voir
    // apps/mobile/lib/tasks/taskNoteLinks.ts. Absent = aucune note associée.
    // Jamais écrit dans les notes ; une note supprimée laisse son chemin ici.
    linkedNotes?: string[];
  }

  interface TaskListsBridge {
    list: () => Promise<TaskList[]>;
    getActive: () => Promise<string | null>;
    create: (name: string, isFolder?: boolean) => Promise<TaskList[]>;
    rename: (id: string, name: string) => Promise<TaskList[]>;
    remove: (id: string) => Promise<TaskList[]>;
    switch: (id: string) => Promise<TaskList[]>;
    // Déplace une liste/dossier dans un dossier (null = racine). Refuse les
    // cycles (un dossier dans lui-même ou ses descendants).
    moveList: (id: string, folderId: string | null) => Promise<TaskList[]>;
    // Persiste l'ordre manuel (glisser-déposer) : ordre final par item.
    setOrder: (entries: { id: string; order: number }[]) => Promise<TaskList[]>;
    // Associe la liste à des notes du coffre (chemins relatifs, remplace
    // l'ensemble ; [] = dissocier tout). N'écrit jamais dans les notes.
    setLinkedNotes: (id: string, relPaths: string[]) => Promise<TaskList[]>;
    // Suit le renommage/déplacement d'une note ou d'un dossier : réécrit les
    // chemins associés (et ceux situés dessous). N'écrit RIEN s'il n'y a
    // aucune association concernée.
    remapNotePath: (from: string, to: string) => Promise<TaskList[]>;
    onChanged: (callback: (lists: TaskList[]) => void) => () => void;
  }

  interface AiGatewayStatus {
    listening: boolean;
    host: string;
    port: number;
    lanActive: boolean;
    localUrls: string[];
    pendingCount: number;
  }

  interface AiGatewayBridge {
    status: () => Promise<AiGatewayStatus>;
    listPending: () => Promise<import('../lib/ai/aiWriteQueue').AiPendingWriteRequest[]>;
    approve: (id: string) => Promise<{ ok: boolean; message: string }>;
    reject: (id: string) => Promise<{ ok: boolean; message: string }>;
    onPendingChanged: (callback: (pending: import('../lib/ai/aiWriteQueue').AiPendingWriteRequest[]) => void) => () => void;
    callTool: (
      name: string,
      args: Record<string, unknown>,
      client?: string,
      options?: import('../lib/ai/mcpCore').McpToolRunOptions,
    ) => Promise<import('../lib/ai/mcpCore').McpToolRun>;
    logEntry?: (entry: import('../lib/ai/aiPolicy').AiJournalEntry) => Promise<void>;
    listJournal?: () => Promise<import('../lib/ai/aiPolicy').AiJournalEntry[]>;
    clearJournal?: () => Promise<void>;
    onJournalEntry?: (callback: (entry: import('../lib/ai/aiPolicy').AiJournalEntry) => void) => () => void;
    onJournalCleared?: (callback: () => void) => () => void;
  }

  interface Window {
    aiGateway?: AiGatewayBridge;
    vault?: VaultBridge;
    vaults?: VaultsBridge;
    updater?: UpdaterBridge;
    preferences?: PreferencesBridge;
    appearance?: AppearanceBridge;
    contextMenu?: ContextMenuBridge;
    tasks?: TasksBridge;
    taskLists?: TaskListsBridge;
    auth?: AuthBridge;
    sync?: SyncBridge;
    calendar?: CalendarBridge;
    properties?: PropertiesBridge;
    occurrences?: OccurrencesBridge;
    search?: SearchBridge;
    // Proxy HTTP du chat Assistant (process principal, voir electron/aiProxy.ts).
    // Pas d'AbortSignal ici : le pont le clone en objet plat. L'annulation
    // passe par `abort(id)` depuis le renderer (createElectronAiHttp).
    aiHttp?: {
      request: (input: { id?: string; url: string; method: string; headers: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; text: string }>;
      streamLines: (
        input: { id: string; url: string; method: string; headers: Record<string, string>; body: string },
        onLine: (line: string) => void,
      ) => Promise<{ ok: boolean; status: number; text: string }>;
      abort: (id: string) => void;
    };
  }
}
