// Registre des raccourcis clavier personnalisables.
// Les combinaisons sont stockées sous forme canonique : "Mod+K", "Alt+1",
// "Mod+Shift+X". "Mod" = Ctrl hors macOS, Cmd sur macOS, comme CodeMirror.

export type ShortcutScope = 'global' | 'editor' | 'canvas';

export type ShortcutDef = {
  id: string;
  label: string;
  group: string;
  scope: ShortcutScope;
  defaultChord: string;
};

export type ShortcutOverrides = Record<string, string>;

export const SHORTCUTS: ShortcutDef[] = [
  { id: 'nav.1', label: 'Aller à la 1re section', group: 'Navigation', scope: 'global', defaultChord: 'Alt+1' },
  { id: 'nav.2', label: 'Aller à la 2e section', group: 'Navigation', scope: 'global', defaultChord: 'Alt+2' },
  { id: 'nav.3', label: 'Aller à la 3e section', group: 'Navigation', scope: 'global', defaultChord: 'Alt+3' },
  { id: 'nav.4', label: 'Aller à la 4e section', group: 'Navigation', scope: 'global', defaultChord: 'Alt+4' },
  { id: 'nav.5', label: 'Aller à la 5e section', group: 'Navigation', scope: 'global', defaultChord: 'Alt+5' },
  { id: 'nav.6', label: 'Aller à la 6e section', group: 'Navigation', scope: 'global', defaultChord: 'Alt+6' },
  { id: 'nav.7', label: 'Aller à la 7e section', group: 'Navigation', scope: 'global', defaultChord: 'Alt+7' },
  { id: 'nav.8', label: 'Aller à la 8e section', group: 'Navigation', scope: 'global', defaultChord: 'Alt+8' },
  { id: 'nav.9', label: 'Aller à la 9e section', group: 'Navigation', scope: 'global', defaultChord: 'Alt+9' },
  { id: 'nav.0', label: 'Ouvrir Paramètres', group: 'Navigation', scope: 'global', defaultChord: 'Alt+0' },
  { id: 'app.palette', label: 'Palette de commandes et recherche globale', group: 'Généraux', scope: 'global', defaultChord: 'Mod+K' },
  { id: 'app.newNote', label: 'Nouvelle note', group: 'Généraux', scope: 'global', defaultChord: 'Mod+N' },
  { id: 'app.save', label: 'Enregistrer la note', group: 'Généraux', scope: 'global', defaultChord: 'Mod+S' },
  { id: 'app.closeTab', label: 'Fermer l’onglet', group: 'Généraux', scope: 'global', defaultChord: 'Mod+W' },
  { id: 'app.nextTab', label: 'Onglet suivant', group: 'Généraux', scope: 'global', defaultChord: 'Mod+Tab' },
  { id: 'app.prevTab', label: 'Onglet précédent', group: 'Généraux', scope: 'global', defaultChord: 'Mod+Shift+Tab' },
  { id: 'editor.find', label: 'Rechercher dans la note', group: 'Éditeur', scope: 'editor', defaultChord: 'Mod+F' },
  { id: 'editor.h1', label: 'Titre 1', group: 'Éditeur', scope: 'editor', defaultChord: 'Mod+1' },
  { id: 'editor.h2', label: 'Titre 2', group: 'Éditeur', scope: 'editor', defaultChord: 'Mod+2' },
  { id: 'editor.h3', label: 'Titre 3', group: 'Éditeur', scope: 'editor', defaultChord: 'Mod+3' },
  { id: 'editor.h4', label: 'Titre 4', group: 'Éditeur', scope: 'editor', defaultChord: 'Mod+4' },
  { id: 'editor.h5', label: 'Titre 5', group: 'Éditeur', scope: 'editor', defaultChord: 'Mod+5' },
  { id: 'editor.h6', label: 'Titre 6', group: 'Éditeur', scope: 'editor', defaultChord: 'Mod+6' },
  { id: 'editor.bold', label: 'Gras', group: 'Éditeur', scope: 'editor', defaultChord: 'Mod+B' },
  { id: 'editor.italic', label: 'Italique', group: 'Éditeur', scope: 'editor', defaultChord: 'Mod+I' },
  { id: 'editor.strike', label: 'Barré', group: 'Éditeur', scope: 'editor', defaultChord: 'Mod+Shift+X' },
  { id: 'editor.underline', label: 'Souligné', group: 'Éditeur', scope: 'editor', defaultChord: 'Mod+U' },
  { id: 'editor.code', label: 'Code', group: 'Éditeur', scope: 'editor', defaultChord: 'Mod+E' },
  { id: 'editor.quote', label: 'Citation', group: 'Éditeur', scope: 'editor', defaultChord: 'Mod+Shift+9' },
  { id: 'editor.bullet', label: 'Liste à puces', group: 'Éditeur', scope: 'editor', defaultChord: 'Mod+Shift+8' },
  { id: 'editor.numbered', label: 'Liste numérotée', group: 'Éditeur', scope: 'editor', defaultChord: 'Mod+Shift+7' },
  { id: 'editor.link', label: 'Insérer un lien', group: 'Éditeur', scope: 'editor', defaultChord: 'Mod+K' },
  { id: 'editor.table', label: 'Tableau', group: 'Éditeur', scope: 'editor', defaultChord: 'Mod+Shift+T' },
  { id: 'canvas.undo', label: 'Annuler', group: 'Canvas', scope: 'canvas', defaultChord: 'Mod+Z' },
  { id: 'canvas.redo', label: 'Rétablir', group: 'Canvas', scope: 'canvas', defaultChord: 'Mod+Shift+Z' },
  { id: 'canvas.redoAlt', label: 'Rétablir (autre combinaison)', group: 'Canvas', scope: 'canvas', defaultChord: 'Mod+Y' },
  { id: 'canvas.duplicate', label: 'Dupliquer la sélection', group: 'Canvas', scope: 'canvas', defaultChord: 'Mod+D' },
];

const BY_ID = new Map(SHORTCUTS.map((item) => [item.id, item]));

export function normalizeOverrides(raw: unknown): ShortcutOverrides {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: ShortcutOverrides = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!BY_ID.has(id) || typeof value !== 'string') continue;
    const chord = normalizeChord(value);
    if (chord) out[id] = chord;
  }
  return out;
}

export function normalizeChord(chord: string): string | null {
  const parts = chord.split('+').map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const mods = new Set<string>();
  let key = '';
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === 'mod' || lower === 'ctrl' || lower === 'cmd' || lower === 'control' || lower === 'meta') mods.add('Mod');
    else if (lower === 'alt' || lower === 'option') mods.add('Alt');
    else if (lower === 'shift' || lower === 'maj') mods.add('Shift');
    else key = part.length === 1 ? part.toUpperCase() : part;
  }
  if (!key) return null;
  const ordered = ['Mod', 'Alt', 'Shift'].filter((mod) => mods.has(mod));
  return [...ordered, key === ' ' ? 'Space' : key].join('+');
}

export function chordOf(id: string, overrides: ShortcutOverrides | undefined): string {
  const def = BY_ID.get(id);
  if (!def) return '';
  return overrides?.[id] ?? def.defaultChord;
}

export type KeyLike = {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
};

export function chordFromEvent(event: KeyLike): string | null {
  const key = event.key;
  if (key === 'Control' || key === 'Meta' || key === 'Alt' || key === 'Shift') return null;
  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) parts.push('Mod');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  let name = key;
  if (name === ' ') name = 'Space';
  else if (name.length === 1) name = name.toUpperCase();
  parts.push(name);
  return parts.join('+');
}

export function eventMatches(event: KeyLike, chord: string): boolean {
  const got = chordFromEvent(event);
  if (!got) return false;
  return got === normalizeChord(chord);
}

export function matchesShortcut(event: KeyLike, id: string, overrides: ShortcutOverrides | undefined): boolean {
  return eventMatches(event, chordOf(id, overrides));
}

// Deux raccourcis entrent en conflit s'ils ont la même combinaison et
// peuvent être actifs en même temps. L'éditeur et la palette partagent
// volontairement Mod+K : l'éditeur a la priorité quand il a le focus.
const ALLOWED_SHARED = new Set(['app.palette|editor.link', 'editor.link|app.palette']);

export function findConflicts(id: string, chord: string, overrides: ShortcutOverrides | undefined): ShortcutDef[] {
  const target = BY_ID.get(id);
  const normalized = normalizeChord(chord);
  if (!target || !normalized) return [];
  return SHORTCUTS.filter((other) => {
    if (other.id === id) return false;
    if (chordOf(other.id, overrides) !== normalized) return false;
    if (ALLOWED_SHARED.has(target.id + '|' + other.id)) return false;
    if (target.scope === 'global' || other.scope === 'global') return true;
    return target.scope === other.scope;
  });
}

const RESERVED = new Set([
  'Mod+T',
  'Mod+Shift+T',
  'Mod+R',
  'Mod+Shift+R',
  'Mod+L',
  'Mod+Shift+N',
  'Mod+P',
  'Alt+ArrowLeft',
  'Alt+ArrowRight',
  'F5',
  'F11',
  'F12',
]);

export function reservedWarning(chord: string, id: string): string | null {
  const normalized = normalizeChord(chord);
  if (!normalized || !RESERVED.has(normalized)) return null;
  const def = BY_ID.get(id);
  if (def && def.defaultChord === normalized) return null;
  return 'Cette combinaison est souvent réservée par le navigateur ou par Electron.';
}

export function formatChord(chord: string, mac = false): string {
  return chord
    .split('+')
    .map((part) => (part === 'Mod' ? (mac ? 'Cmd' : 'Ctrl') : part === 'Shift' ? 'Maj' : part))
    .join(' + ');
}

export function toCodeMirrorKey(chord: string): string {
  return chord
    .split('+')
    .map((part) => (part === 'Mod' ? 'Mod' : part === 'Shift' ? 'Shift' : part === 'Alt' ? 'Alt' : part.length === 1 ? part.toLowerCase() : part))
    .join('-');
}

export function editorActionId(toolbarId: string): string {
  return 'editor.' + toolbarId;
}
