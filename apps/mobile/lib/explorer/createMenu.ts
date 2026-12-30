// ✒️ 123ECRITURE — lib/explorer/createMenu.ts — données & placement du menu « + » de l'explorateur
//////////////////////////////////////////////////////////////////////////////
//
// Liste des actions de création de l'explorateur (avec icônes cohérentes avec
// SEARCH_RESULT_ICON et la barre latérale), choix de langages pour les fichiers
// de code, et calcul pur du positionnement du popover ancré sous le bouton « + ».
//
//////////////////////////////////////////////////////////////////////////////

export type ExplorerCreateActionId =
  | 'new-note'
  | 'new-canvas'
  | 'new-chart'
  | 'new-excalidraw'
  | 'new-code'
  | 'new-folder';

export type ExplorerCreateItem = {
  id: ExplorerCreateActionId;
  icon: string;
  label: string;
  badge?: string;
  hasSubmenu?: boolean;
};

export const EXPLORER_CREATE_ITEMS: readonly ExplorerCreateItem[] = [
  { id: 'new-note', icon: '📝', label: 'Nouvelle note', badge: '.md' },
  { id: 'new-canvas', icon: '🎨', label: 'Nouveau canvas', badge: '.canvas' },
  { id: 'new-chart', icon: '📊', label: 'Nouveau graphique', badge: '.chart' },
  { id: 'new-excalidraw', icon: '🖍️', label: 'Nouvel excalidraw', badge: '.excalidraw' },
  { id: 'new-code', icon: '💻', label: 'Nouveau fichier de code…', hasSubmenu: true },
  { id: 'new-folder', icon: '📁', label: 'Nouveau dossier' },
];

export type CodeLanguageChoice = {
  id: string;
  label: string;
  icon: string;
};

export const CODE_LANGUAGE_CHOICES: readonly CodeLanguageChoice[] = [
  { id: '.py', label: 'Python (.py)', icon: '🐍' },
  { id: '.js', label: 'JavaScript (.js)', icon: '🟨' },
  { id: '.ts', label: 'TypeScript (.ts)', icon: '🔷' },
  { id: '.tsx', label: 'React/TypeScript (.tsx)', icon: '⚛️' },
  { id: '.html', label: 'HTML (.html)', icon: '🌐' },
  { id: '.css', label: 'CSS (.css)', icon: '🎨' },
  { id: '.json', label: 'JSON (.json)', icon: '🧾' },
  { id: '.sql', label: 'SQL (.sql)', icon: '🗄️' },
  { id: '.sh', label: 'Script shell (.sh)', icon: '🐚' },
  { id: '.java', label: 'Java (.java)', icon: '☕' },
  { id: '.cs', label: 'C# (.cs)', icon: '♯' },
  { id: '.cpp', label: 'C++ (.cpp)', icon: '⚙️' },
  { id: '.go', label: 'Go (.go)', icon: '🐹' },
  { id: '.rs', label: 'Rust (.rs)', icon: '🦀' },
  { id: '.php', label: 'PHP (.php)', icon: '🐘' },
  { id: '.rb', label: 'Ruby (.rb)', icon: '💎' },
  { id: '.yaml', label: 'YAML (.yaml)', icon: '📄' },
];

export type MenuAnchor = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type ViewportSize = {
  width: number;
  height: number;
};

export type MenuSize = {
  width: number;
  height: number;
};

const VIEWPORT_MARGIN = 10;
const ANCHOR_GAP = 6;

// Positionne le popover juste sous le bouton « + », en le gardant toujours
// visible dans la fenêtre (repli au-dessus si l'espace bas manque, bornage
// horizontal).
export function computeCreateMenuPosition(
  anchor: MenuAnchor,
  viewport: ViewportSize,
  menu: MenuSize,
): { left: number; top: number } {
  const maxLeft = Math.max(VIEWPORT_MARGIN, viewport.width - menu.width - VIEWPORT_MARGIN);
  const left = Math.min(Math.max(VIEWPORT_MARGIN, anchor.x), maxLeft);

  const belowTop = anchor.y + anchor.height + ANCHOR_GAP;
  const fitsBelow = belowTop + menu.height + VIEWPORT_MARGIN <= viewport.height;
  let top = belowTop;
  if (!fitsBelow) {
    const aboveTop = anchor.y - menu.height - ANCHOR_GAP;
    if (aboveTop >= VIEWPORT_MARGIN) {
      top = aboveTop;
    } else {
      top = Math.max(VIEWPORT_MARGIN, viewport.height - menu.height - VIEWPORT_MARGIN);
    }
  }
  return { left: Math.round(left), top: Math.round(top) };
}
