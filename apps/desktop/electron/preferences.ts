//////////////////////////////////////////////////////////////////////////////
//                             preferences.ts                               //  
//////////////////////////////////////////////////////////////////////////////

import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import fsSync from 'fs';
import path from 'path';

import { getConfigPath, readConfig, writeConfig } from './config';
import type { Preferences, ToolbarItemConfig } from './types';

// Personnalisation de l'interface — voir docs/ARCHITECTURE.md §7. Stockée
// pour l'instant dans le config.json app-level (userData), pas encore
// vault-scopée (`.123ecriture/theme.json`) comme prévu à terme dans
// l'architecture : ça fonctionne même sans vault sélectionné, et évite de
// coupler la personnalisation à la présence d'un vault tant que la sync
// compte (Phase 3) n'existe pas. À revisiter quand la personnalisation
// devra suivre l'utilisateur·rice plutôt que la machine.
export const DEFAULT_PREFERENCES: Preferences = {
  themeMode: 'system',
  accentColor: '#4f46e5',
  // Ordre + visibilité des boutons de la barre d'outils Notes. La liste des
  // ids possibles vit côté renderer (apps/mobile/lib/notesToolbarActions.ts)
  // — le process principal ne connaît que la structure générique.
  notesToolbarOrder: [
    // 'heading-group' remplace les anciennes entrées h1/h2/h3 séparées —
    // un seul bouton "H" qui déploie H1-H6 (voir
    // apps/mobile/lib/notesToolbarActions.ts et EditorToolbar.tsx). Les
    // configs déjà enregistrées avec les anciens ids h1/h2/h3 les
    // perdent silencieusement (id inconnu, filtré au rendu — voir
    // NotesScreen.tsx) et gagnent 'heading-group' à la fin via
    // mergeToolbarOrder ci-dessous.
    { id: 'heading-group', visible: true },
    { id: 'bold', visible: true },
    { id: 'italic', visible: true },
    { id: 'code', visible: true },
    { id: 'quote', visible: true },
    { id: 'bullet', visible: true },
    { id: 'numbered', visible: true },
    { id: 'link', visible: true },
    { id: 'table', visible: true },
  ],
  // Même principe pour Canvas et Graphiques (voir
  // apps/mobile/lib/canvasToolbarActions.ts / chartToolbarActions.ts).
  canvasToolbarOrder: [
    { id: 'add-text', visible: true },
    { id: 'add-note', visible: true },
    { id: 'add-media', visible: true },
    { id: 'add-link', visible: true },
    { id: 'add-group', visible: true },
    { id: 'undo', visible: true },
    { id: 'redo', visible: true },
    { id: 'fit', visible: true },
  ],
  chartToolbarOrder: [
    { id: 'add-column', visible: true },
    { id: 'add-row', visible: true },
    { id: 'create-chart', visible: true },
  ],
  attachmentsFolder: 'attachments',
  autoCreateWikilinkTarget: true,
  newNoteLocation: 'vaultRoot',
  newNoteCustomFolder: '',
  templatesFolder: '',
  defaultNewNoteTemplate: '',
  templateRules: [],
  aiLockedPaths: [],
  fileSortMode: 'alphabetical',
  // Écran Tâches (tri par échéance / masquage des terminées) — voir
  // TasksScreen.tsx pour la consommation réelle.
  tasksSortByDueDate: false,
  tasksHideCompleted: false,
  defaultOpenMode: 'lastOpened',
  defaultOpenSpecificPath: '',
  editorFontSize: 15,
  editorFontFamily: 'system',
  editorDefaultMode: 'source',
  editorCloseBrackets: true,
  editorInlineTitle: false,
  notifySaveSuccess: true,
  // Voir apps/mobile/lib/useResizablePanel.ts pour la logique de
  // redimensionnement/repli au curseur elle-même — ceci n'est que l'état
  // persisté par défaut.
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

// Les 3 listes `*ToolbarOrder` (Notes/Canvas/Graphiques) ont besoin d'une
// fusion plus fine que le reste : une config déjà enregistrée AVANT l'ajout
// d'un nouveau bouton par défaut (ex. "table") ne le contient pas encore —
// une fusion superficielle prendrait la liste stockée telle quelle et le
// nouveau bouton disparaîtrait silencieusement. On l'ajoute plutôt à la fin
// (règle CLAUDE.md : un nouveau bouton doit être visible et fonctionnel, pas
// juste présent dans le code).
function mergeToolbarOrder(
  defaults: ToolbarItemConfig[],
  stored: ToolbarItemConfig[] | undefined,
): ToolbarItemConfig[] {
  if (!stored) return defaults;
  const knownIds = new Set(stored.map((item) => item.id));
  const missing = defaults.filter((item) => !knownIds.has(item.id));
  return [...stored, ...missing];
}

export function getPreferences(): Preferences {
  const stored = readConfig().preferences;
  // Fusion superficielle : tolère qu'une version future ajoute un champ par
  // défaut sans planter sur une config plus ancienne qui ne l'a pas encore.
  const merged: Preferences = { ...DEFAULT_PREFERENCES, ...stored };

  merged.notesToolbarOrder = mergeToolbarOrder(DEFAULT_PREFERENCES.notesToolbarOrder, stored?.notesToolbarOrder);
  merged.canvasToolbarOrder = mergeToolbarOrder(DEFAULT_PREFERENCES.canvasToolbarOrder, stored?.canvasToolbarOrder);
  merged.chartToolbarOrder = mergeToolbarOrder(DEFAULT_PREFERENCES.chartToolbarOrder, stored?.chartToolbarOrder);

  return merged;
}

export function registerPreferencesHandlers(): void {
  ipcMain.handle('preferences:get', () => getPreferences());

  ipcMain.handle('preferences:set', (_event, partial: Partial<Preferences>) => {
    const next = { ...getPreferences(), ...partial };
    writeConfig({ preferences: next });
    return next;
  });

  // Paramètres → Confidentialité et données : remet uniquement la
  // personnalisation (préférences) aux valeurs par défaut, sans toucher aux
  // coffres ni au contenu des notes — voir DEFAULT_PREFERENCES ci-dessus.
  ipcMain.handle('preferences:reset', () => {
    writeConfig({ preferences: DEFAULT_PREFERENCES });
    return DEFAULT_PREFERENCES;
  });

  ipcMain.handle('preferences:get-config-path', () => getConfigPath());

  ipcMain.handle('preferences:reveal-config-folder', () => {
    shell.showItemInFolder(getConfigPath());
  });

  // ---- Fonds d'écran par mode (v0.4.30) --------------------------------
  // Les images sont bien trop lourdes pour config.json : chacune vit dans
  // un fichier dédié du dossier de configuration (`wallpaper-light.dat`…),
  // rendue au renderer en dataURL. Limite 12 Mo : un fond d'écran de la
  // taille d'un écran compressé tient très largement dedans, et ça protège
  // le renderer d'un dataURL démesuré.
  const wallpaperPath = (mode: 'light' | 'dark'): string =>
    path.join(app.getPath('userData'), `wallpaper-${mode}.dat`);

  const readWallpaper = (mode: 'light' | 'dark'): string | undefined => {
    try {
      const buf = fsSync.readFileSync(wallpaperPath(mode));
      return `data:image;base64,${buf.toString('base64')}`;
    } catch {
      return undefined;
    }
  };

  ipcMain.handle('appearance:get-wallpapers', () => ({
    light: readWallpaper('light'),
    dark: readWallpaper('dark'),
  }));

  ipcMain.handle('appearance:import-wallpaper', async (event, mode: 'light' | 'dark') => {
    void event;
    if (mode !== 'light' && mode !== 'dark') return null;
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: mode === 'dark' ? 'Fond d’écran du mode sombre' : 'Fond d’écran du mode clair',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }],
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return null;
    const stat = fsSync.statSync(result.filePaths[0]);
    if (stat.size > 12 * 1024 * 1024) {
      throw new Error('Image trop lourde (maximum 12 Mo).');
    }
    fsSync.copyFileSync(result.filePaths[0], wallpaperPath(mode));
    return readWallpaper(mode) ?? null;
  });

  ipcMain.handle('appearance:clear-wallpaper', (_event, mode: 'light' | 'dark') => {
    try {
      fsSync.unlinkSync(wallpaperPath(mode));
    } catch {
      // Déjà absent — nettoyer deux fois n'est pas une erreur.
    }
    return true;
  });
}
