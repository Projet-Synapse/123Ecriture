// ✒️ 123ECRITURE — lib/editor/slashCommands.ts — commandes slash de l'éditeur (logique pure)
//////////////////////////////////////////////////////////////////////////////
//
// Catalogue, déclenchement, filtrage et application des commandes slash
// (« / » en début de ligne ou après un espace → menu flottant). La partie
// CodeMirror (popup, clavier, bouton « / » de la barre) est dans
// lib/editor/slashMenu.ts ; tout ce qui se teste sans éditeur est ici.
//
// Invariants du fichier :
//   • RÉUTILISE le registre de la barre d'outils (NOTES_TOOLBAR_ACTIONS) pour
//     tout ce qui existe déjà (titres, listes, gras, alignement, tableau…) :
//     jamais une seconde implémentation d'une mise en forme. Seules les
//     insertions sans équivalent en barre viennent de slashInsertions.ts.
//   • Trois sortes de commandes : `run` (transforme le texte), `app` (action
//     de l'appli — pièce jointe, modèle, formatage du fichier — exécutée par
//     l'appelant APRÈS retrait du `/xxx`).
//   • Le texte `/requête` est TOUJOURS retiré avant la commande. Pour une
//     commande « de ligne » (titre, liste, citation, case, alignement), les
//     espaces laissés en fin de ligne par ce retrait sont supprimés.
//   • Le menu ne s'ouvre jamais dans un frontmatter, un bloc de code, du
//     code en ligne, un lien (`[texte]`, `](url)`), un lien interne `[[…`,
//     une occurrence `{{…` ni une balise HTML — voir isSlashBlocked.
//   • Filtrage : accents et casse ignorés, tous les mots de la saisie doivent
//     apparaître dans le nom ou les mots-clés ; le préfixe du nom passe devant.
//
// SOMMAIRE :
//   1. Types
//   2. Catalogue
//   3. Déclenchement (findSlashTrigger, isSlashBlocked)
//   4. Filtrage
//   5. Application
//
//////////////////////////////////////////////////////////////////////////////

import type { FormattingResult, Selection } from './mdxFormatting';
import { NOTES_TOOLBAR_ACTIONS, type ToolbarActionId } from './notesToolbarActions';
import {
  applyBulletList,
  applyChecklist,
  applyNumberedList,
  applyQuote,
  insertCallout,
  insertCodeBlock,
  insertDate,
  insertOccurrenceSkeleton,
  insertSeparator,
  insertTableBlock,
  insertTagSkeleton,
  insertTime,
  insertWikilinkSkeleton,
  type CalloutType,
} from './slashInsertions';

//////// 1. Types /////////////////////////////////////////////////////////////

export type SlashSection = 'Titres' | 'Listes' | 'Blocs' | 'Insérer' | 'Mise en forme' | 'Application';

// Actions de l'appli lancées APRÈS retrait du `/xxx` (l'appelant les branche).
export type SlashAppId = 'attach' | 'template' | 'lint';

export type SlashCommand = {
  id: string;
  label: string;
  // Court texte à droite du nom (aperçu de la syntaxe ou raccourci).
  hint?: string;
  // Icône / glyphe affiché à gauche.
  glyph: string;
  section: SlashSection;
  // Mots (accents/casse ignorés) qui font retrouver la commande.
  keywords: string[];
  // Transformation du texte (absente pour une action de l'appli).
  run?: (text: string, selection: Selection, now: Date) => FormattingResult;
  app?: SlashAppId;
  // Commande « de ligne » : espaces de fin de ligne retirés avec le `/xxx`.
  lineLevel?: boolean;
  // Après insertion, rouvrir l'autocomplétion (liens internes, occurrences).
  thenComplete?: boolean;
};

export const SLASH_SECTIONS: SlashSection[] = ['Titres', 'Listes', 'Blocs', 'Insérer', 'Mise en forme', 'Application'];

//////// 2. Catalogue /////////////////////////////////////////////////////////

function registryRun(id: ToolbarActionId): (text: string, selection: Selection) => FormattingResult {
  const action = NOTES_TOOLBAR_ACTIONS.find((candidate) => candidate.id === id);
  if (!action) throw new Error(`Action de barre inconnue : ${id}`);
  return action.run;
}

function callout(type: CalloutType, label: string, keywords: string[]): SlashCommand {
  return {
    id: `callout-${type}`,
    label: `Callout : ${label}`,
    hint: `> [!${type}]`,
    glyph: '💬',
    section: 'Blocs',
    keywords: ['callout', 'encadre', 'bloc', 'admonition', ...keywords],
    run: (text, selection) => insertCallout(text, selection, type),
  };
}

export const SLASH_COMMANDS: SlashCommand[] = [
  { id: 'h1', label: 'Titre 1', hint: '#', glyph: 'H1', section: 'Titres', keywords: ['titre', 'heading', 'h1', 'grand'], run: registryRun('h1'), lineLevel: true },
  { id: 'h2', label: 'Titre 2', hint: '##', glyph: 'H2', section: 'Titres', keywords: ['titre', 'heading', 'h2', 'moyen'], run: registryRun('h2'), lineLevel: true },
  { id: 'h3', label: 'Titre 3', hint: '###', glyph: 'H3', section: 'Titres', keywords: ['titre', 'heading', 'h3', 'petit'], run: registryRun('h3'), lineLevel: true },

  { id: 'bullet', label: 'Liste à puces', hint: '-', glyph: '•', section: 'Listes', keywords: ['liste', 'puces', 'puce', 'bullet', 'ul'], run: applyBulletList, lineLevel: true },
  { id: 'numbered', label: 'Liste numérotée', hint: '1.', glyph: '1.', section: 'Listes', keywords: ['liste', 'numero', 'numerotee', 'ordonnee', 'ol'], run: applyNumberedList, lineLevel: true },
  { id: 'checkbox', label: 'Case à cocher', hint: '- [ ]', glyph: '☑', section: 'Listes', keywords: ['tache', 'todo', 'checkbox', 'cocher', 'task', 'liste'], run: applyChecklist, lineLevel: true },

  { id: 'quote', label: 'Citation', hint: '>', glyph: '❝', section: 'Blocs', keywords: ['quote', 'blockquote', 'citer'], run: applyQuote, lineLevel: true },
  callout('note', 'note', ['note']),
  callout('info', 'info', ['info', 'information']),
  callout('tip', 'astuce', ['astuce', 'tip', 'conseil']),
  callout('warning', 'attention', ['attention', 'warning', 'avertissement']),
  callout('danger', 'danger', ['danger', 'erreur']),
  { id: 'code-block', label: 'Bloc de code', hint: '```', glyph: '{ }', section: 'Blocs', keywords: ['code', 'snippet', 'fence', 'programme'], run: insertCodeBlock },
  { id: 'table', label: 'Tableau', hint: '| a | b |', glyph: '▦', section: 'Blocs', keywords: ['table', 'grille', 'colonnes'], run: insertTableBlock },
  { id: 'separator', label: 'Séparateur', hint: '---', glyph: '―', section: 'Blocs', keywords: ['ligne', 'trait', 'hr', 'divider', 'regle', 'horizontale'], run: insertSeparator },

  { id: 'wikilink', label: 'Lien interne', hint: '[[ ]]', glyph: '🔗', section: 'Insérer', keywords: ['lien', 'note', 'wikilink', 'liaison', 'lier'], run: insertWikilinkSkeleton, thenComplete: true },
  { id: 'occurrence', label: 'Occurrence', hint: '{{ }}', glyph: '🔤', section: 'Insérer', keywords: ['dictionnaire', 'mot', 'definition', 'occurrence', 'lexique'], run: insertOccurrenceSkeleton, thenComplete: true },
  { id: 'tag', label: 'Tag', hint: '#tag', glyph: '＃', section: 'Insérer', keywords: ['etiquette', 'hashtag', 'supertag', 'tag'], run: insertTagSkeleton },
  { id: 'link', label: 'Lien web', hint: '[texte](url)', glyph: '🌐', section: 'Insérer', keywords: ['url', 'http', 'externe', 'lien', 'adresse'], run: registryRun('link') },
  { id: 'date', label: 'Date du jour', hint: 'AAAA-MM-JJ', glyph: '📅', section: 'Insérer', keywords: ['aujourd', 'today', 'date', 'jour'], run: (text, selection, now) => insertDate(text, selection, now) },
  { id: 'time', label: 'Heure actuelle', hint: 'HH:MM', glyph: '🕒', section: 'Insérer', keywords: ['heure', 'time', 'maintenant'], run: (text, selection, now) => insertTime(text, selection, now) },
  { id: 'attach', label: 'Image ou pièce jointe', hint: '![[fichier]]', glyph: '📎', section: 'Insérer', keywords: ['image', 'img', 'photo', 'fichier', 'piece', 'jointe', 'attachement', 'joindre', 'pdf'], app: 'attach' },
  { id: 'template', label: 'Insérer un modèle', glyph: '📋', section: 'Insérer', keywords: ['modele', 'template', 'gabarit'], app: 'template' },

  { id: 'bold', label: 'Gras', hint: '**', glyph: 'G', section: 'Mise en forme', keywords: ['bold', 'strong', 'fort'], run: registryRun('bold') },
  { id: 'italic', label: 'Italique', hint: '_', glyph: 'I', section: 'Mise en forme', keywords: ['italic', 'emphase', 'oblique'], run: registryRun('italic') },
  { id: 'strike', label: 'Barré', hint: '~~', glyph: 'S̶', section: 'Mise en forme', keywords: ['barre', 'strike', 'rature'], run: registryRun('strike') },
  { id: 'underline', label: 'Souligné', hint: '<u>', glyph: 'U̲', section: 'Mise en forme', keywords: ['souligne', 'underline'], run: registryRun('underline') },
  { id: 'code', label: 'Code en ligne', hint: '`', glyph: '</>', section: 'Mise en forme', keywords: ['code', 'monospace', 'inline'], run: registryRun('code') },
  { id: 'align-center', label: 'Centrer le paragraphe', glyph: '↔', section: 'Mise en forme', keywords: ['aligner', 'alignement', 'centre', 'centrer', 'milieu'], run: registryRun('align-center'), lineLevel: true },
  { id: 'align-right', label: 'Aligner à droite', glyph: '⇥', section: 'Mise en forme', keywords: ['aligner', 'alignement', 'droite'], run: registryRun('align-right'), lineLevel: true },
  { id: 'align-justify', label: 'Justifier le paragraphe', glyph: '☰', section: 'Mise en forme', keywords: ['aligner', 'alignement', 'justifie', 'justifier'], run: registryRun('align-justify'), lineLevel: true },

  { id: 'lint', label: 'Formater le fichier', glyph: '✨', section: 'Application', keywords: ['linter', 'formater', 'nettoyer', 'corriger', 'mise en page'], app: 'lint' },
];

// Commandes proposées selon ce que l'appelant sait faire : sans pont pour
// les actions de l'appli (éditeur isolé), elles disparaissent du menu.
export function availableSlashCommands(hasAppActions: boolean): SlashCommand[] {
  return hasAppActions ? SLASH_COMMANDS : SLASH_COMMANDS.filter((command) => !command.app);
}

//////// 3. Déclenchement (findSlashTrigger, isSlashBlocked) //////////////////////

export type SlashTrigger = {
  // Index du « / » dans la ligne.
  index: number;
  // Saisie après le « / » (peut être vide ou contenir des espaces).
  query: string;
};

const TRIGGER_RE = /(?:^|\s)\/([^\s/][^/]*)?$/;

// `lineBeforeCursor` : texte de la ligne jusqu'au curseur. Le « / » doit
// être en début de ligne ou précédé d'un espace ; une saisie qui commence
// par un espace (« 1 / 2 ») ou qui contient un autre « / » (chemin, URL)
// ne déclenche rien.
export function findSlashTrigger(lineBeforeCursor: string): SlashTrigger | null {
  const match = TRIGGER_RE.exec(lineBeforeCursor);
  if (!match) return null;
  const slash = match.index + match[0].indexOf('/');
  return { index: slash, query: match[1] ?? '' };
}

// Frontmatter YAML : première ligne `---` jusqu'à la ligne `---`/`...` suivante.
function isInFrontmatter(doc: string, position: number): boolean {
  if (!/^---[ \t]*(\r?\n|$)/.test(doc)) return false;
  const close = /\r?\n(---|\.\.\.)[ \t]*(?=\r?\n|$)/g;
  close.lastIndex = 3;
  const match = close.exec(doc);
  if (!match) return false;
  return position < match.index + match[0].length;
}

// Dans une clôture ``` / ~~~ ouverte avant `position` ?
function isInFence(doc: string, position: number): boolean {
  const lineStart = position <= 0 ? 0 : doc.lastIndexOf('\n', position - 1) + 1;
  const head = doc.slice(0, lineStart);
  let open: string | null = null;
  for (const line of head.split('\n')) {
    const fence = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (!fence) continue;
    const marker = fence[1] as string;
    if (open === null) open = marker;
    else if (marker[0] === open[0] && marker.length >= open.length && /^\s{0,3}(`+|~+)\s*$/.test(line)) open = null;
  }
  return open !== null;
}

// Vrai si un « / » à `position` ne doit PAS ouvrir le menu (voir l'invariant du fichier).
export function isSlashBlocked(doc: string, position: number): boolean {
  if (isInFrontmatter(doc, position) || isInFence(doc, position)) return true;
  const lineStart = position <= 0 ? 0 : doc.lastIndexOf('\n', position - 1) + 1;
  const before = doc.slice(lineStart, position);
  // Code en ligne : nombre impair de ` avant le curseur.
  if ((before.match(/`/g)?.length ?? 0) % 2 === 1) return true;
  // [[lien interne et {{occurrence non refermés.
  if (before.lastIndexOf('[[') > before.lastIndexOf(']]')) return true;
  if (before.lastIndexOf('{{') > before.lastIndexOf('}}')) return true;
  // URL d'un lien Markdown : `](` sans `)`.
  if (before.lastIndexOf('](') > before.lastIndexOf(')')) return true;
  // Texte d'un lien `[texte` non refermé (hors `[[` et case `[ ]`).
  const lastOpen = before.replace(/\[\[/g, '\u0000\u0000').lastIndexOf('[');
  if (lastOpen > before.replace(/\]\]/g, '\u0000\u0000').lastIndexOf(']')) return true;
  // Balise HTML ou lien automatique `<…` non refermé.
  const lastLt = before.lastIndexOf('<');
  if (lastLt > before.lastIndexOf('>') && /^<\/?[A-Za-z]/.test(before.slice(lastLt))) return true;
  return false;
}

//////// 4. Filtrage ///////////////////////////////////////////////////////////

// Minuscules sans accents (œ/æ dépliés) pour comparer la saisie au catalogue.
export function normalizeForSlash(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/œ/gi, 'oe')
    .replace(/æ/gi, 'ae')
    .toLowerCase();
}

function scoreCommand(command: SlashCommand, tokens: string[]): number | null {
  const label = normalizeForSlash(command.label);
  const labelWords = label.split(/[^a-z0-9]+/).filter(Boolean);
  const keywords = command.keywords.map(normalizeForSlash);
  let total = 0;
  for (const token of tokens) {
    if (label.startsWith(token)) total += 0;
    else if (labelWords.some((word) => word.startsWith(token))) total += 1;
    else if (label.includes(token)) total += 2;
    else if (keywords.some((keyword) => keyword.startsWith(token))) total += 3;
    else if (keywords.some((keyword) => keyword.includes(token))) total += 4;
    else return null;
  }
  return total;
}

// Commandes correspondant à la saisie, les meilleures d'abord (ordre du
// catalogue à égalité). Saisie vide = tout le catalogue dans son ordre.
export function filterSlashCommands(commands: SlashCommand[], query: string): SlashCommand[] {
  const tokens = normalizeForSlash(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return commands;
  return commands
    .map((command, index) => ({ command, index, score: scoreCommand(command, tokens) }))
    .filter((entry): entry is { command: SlashCommand; index: number; score: number } => entry.score !== null)
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .map((entry) => entry.command);
}

//////// 5. Application ////////////////////////////////////////////////////////

export type SlashApplication = FormattingResult & {
  // Action de l'appli à lancer ensuite (le `/xxx` est déjà retiré du texte).
  app?: SlashAppId;
  // Rouvrir l'autocomplétion à la nouvelle position du curseur.
  thenComplete?: boolean;
};

// Retire `doc[from, to)` (le « /requête ») puis applique la commande à
// l'endroit du curseur. Pure : l'éditeur n'a qu'à appliquer le résultat.
export function applySlashCommand(doc: string, range: { from: number; to: number }, command: SlashCommand, now: Date = new Date()): SlashApplication {
  let text = doc.slice(0, range.from) + doc.slice(range.to);
  let cursor = range.from;
  if (command.lineLevel) {
    // Espaces de fin de ligne laissés par le retrait (« Mon texte /titre »).
    // Pas touché si la ligne n'a rien d'autre qu'une indentation ou un
    // marqueur de liste/citation (« - /case » garde son « - »).
    const lineStart = cursor === 0 ? 0 : text.lastIndexOf('\n', cursor - 1) + 1;
    const lineEnd = text.indexOf('\n', cursor) === -1 ? text.length : text.indexOf('\n', cursor);
    const before = text.slice(lineStart, cursor);
    if (text.slice(cursor, lineEnd).length === 0 && before.trim() !== '' && !/^\s*(?:[-*+>]|\d+\.)\s*$/.test(before)) {
      const trimmed = text.slice(0, cursor).replace(/[ \t]+$/, '');
      text = trimmed + text.slice(cursor);
      cursor = trimmed.length;
    }
  }
  const selection = { start: cursor, end: cursor };
  if (!command.run) return { text, selection, app: command.app };
  const done = command.run(text, selection, now);
  return { ...done, thenComplete: command.thenComplete };
}
