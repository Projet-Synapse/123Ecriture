import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from '@codemirror/view';
import { EditorState, StateField } from '@codemirror/state';

import { isImageEmbedTarget } from '../notes/embedResolution';
import { ficheCardField, findRenderedFiche } from './ficheWidget';
import { unsupportedImageMessage, withImageMime } from '../files/imageFormats';
import {
  calloutAccent,
  findAlignedBlocks,
  findLiveMatches,
  findQuoteBlocks,
  findTableBlocks,
  planInline,
  planMark,
  type InlinePiece,
  type LiveMatch,
  type TokenType,
} from './liveDecorations';

// ✒️ 123ECRITURE — lib/editor/mdxLivePreview.ts — Live Preview inline CodeMirror (mode "Intermédiaire")
//////////////////////////////////////////////////////////////////////////////
//
// Le vrai Live Preview inline (mode "Intermédiaire", voir components/
// MdxEditor.tsx) : un `ViewPlugin` CodeMirror qui décore le document selon
// les correspondances pures de lib/liveDecorations.ts — gras/italique
// stylés (marqueurs masqués), titres agrandis (préfixe "#…" masqué),
// liens/tags/occurrences remplacés par une pastille cliquable, EMBEDS
// IMAGES affichés en vrai (`![[photo.png]]` → l'image elle-même, façon
// Obsidian) — SAUF quand le curseur touche la syntaxe concernée, où le
// texte brut reste visible pour pouvoir l'éditer normalement.
//
// Invariants du fichier :
//   • Toutes les plages sont COLLECTÉES puis triées via
//     `Decoration.set(ranges, true)` : les plages d'un même mark ne sont
//     plus contiguës avec celles du token qu'il entoure, et un ajout non
//     trié déclenche « Ranges must be added sorted by `from` position and
//     `startSide` » — crash qui désactive le ViewPlugin ENTIERS et en
//     silence. Le tri par CodeMirror lui-même élimine cette classe de bug
//     par construction, et permet le découpage imbriqué des titres
//     (segments gras/italique).
//   • La révélation est STRICTEMENT intérieure : le curseur collé à
//     l'extérieur de la syntaxe laisse la mise en forme en place.
//   • Au-delà de MAX_LIVE_PREVIEW_CHARS, texte brut : la détection est
//     linéaire sur tout le document à chaque frappe.
//   • Les tableaux rendus vivent dans un StateField : les replace BLOC
//     sont interdits depuis un ViewPlugin.
//
// SOMMAIRE :
//   1. Types, icônes et callbacks
//   2. Widgets (pastille de token, image d'embed, tableau GFM)
//   3. Révélation et garde-fou
//   4. Découpage récursif des marqueurs imbriqués (pushMarkedRanges)
//   5. buildDecorations — décorations inline
//   6. Tables BLOC via StateField
//   7. createLivePreviewExtension — assemblage
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Types, icônes et callbacks ////////////////////////////////////////

const ICON_BY_TOKEN_TYPE: Record<TokenType, string> = {
  wikilink: '🔗',
  tag: '#',
  occurrence: '🔤',
  embed: '📎',
};

export type LivePreviewColors = {
  accent: string;
  surface: string;
  border: string;
  textMuted: string;
};

export type LivePreviewCallbacks = {
  onOpenWikilink?: (target: string) => void;
  onOpenOccurrence?: (word: string) => void;
  // Résolution d'une cible d'embed en URI `data:` affichable — le widget
  // image du Live Preview l'appelle au montage. Le cache (éviter de relire
  // le fichier à CHAQUE frappe : le widget est recréé à chaque
  // buildDecorations) vit chez le fournisseur (NotesScreen.tsx), qui sait
  // quand le coffre actif change et peut l'invalider.
  resolveEmbedUrl?: (target: string) => Promise<string | null>;
  // Bouton « Ouvrir » de la carte de repli d'une image que ce moteur ne
  // sait pas décoder (TIFF/HEIC dans Chromium…). Absent = pas de bouton.
  onOpenAttachment?: (target: string) => void;
  // La cible d'un [[lien]] existe-t-elle ? false = pastille ATTÉNUÉE
  // (lien vers une fiche pas encore créée, façon Obsidian). Fourni par
  // NotesScreen (même résolveur que le clic, lib/notes/
  // wikilinkResolution.ts) ; absent = tous les liens au style normal.
  isWikilinkResolved?: (target: string) => boolean;
};

// Opacité d'un lien non résolu — la couleur reste celle du thème (accent),
// seulement plus claire. Même valeur que NoteRenderer (UNRESOLVED_LINK_ALPHA).
const UNRESOLVED_LINK_OPACITY = '0.5';

//////// 2. Widgets (pastille de token, image d'embed, tableau GFM) /////////////

class TokenPillWidget extends WidgetType {
  constructor(
    private readonly type: TokenType,
    private readonly label: string,
    private readonly target: string,
    private readonly colors: LivePreviewColors,
    private readonly callbacks: LivePreviewCallbacks,
    private readonly unresolved: boolean = false,
  ) {
    super();
  }

  eq(other: TokenPillWidget): boolean {
    return (
      other.type === this.type &&
      other.label === this.label &&
      other.target === this.target &&
      other.unresolved === this.unresolved
    );
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.textContent = `${ICON_BY_TOKEN_TYPE[this.type]} ${this.label}`;
    span.style.color = this.colors.accent;
    span.style.backgroundColor = `${this.colors.accent}1a`;
    span.style.border = `1px solid ${this.colors.accent}55`;
    span.style.borderRadius = '4px';
    span.style.padding = '0 4px';
    span.style.fontSize = '0.9em';
    span.style.cursor = this.type === 'wikilink' || this.type === 'occurrence' ? 'pointer' : 'default';
    // Tag : nom exposé pour la couleur des supertags (supertagHighlight.ts).
    if (this.type === 'tag') span.dataset.tag = this.label.replace(/^#/, '').toLowerCase();
    if (this.unresolved) {
      span.style.opacity = UNRESOLVED_LINK_OPACITY;
      span.style.borderStyle = 'dashed';
      span.title = 'Fiche inexistante — cliquer pour la créer';
      span.dataset.unresolved = 'true';
    }
    if (this.type === 'wikilink' && this.callbacks.onOpenWikilink) {
      const handler = this.callbacks.onOpenWikilink;
      span.addEventListener('mousedown', (event) => {
        event.preventDefault();
        handler(this.target);
      });
    }
    if (this.type === 'occurrence' && this.callbacks.onOpenOccurrence) {
      const handler = this.callbacks.onOpenOccurrence;
      span.addEventListener('mousedown', (event) => {
        event.preventDefault();
        handler(this.target);
      });
    }
    return span;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

// Image affichée en vrai dans le flux du texte (`![[photo.png]]`), façon
// Obsidian — le chemin passe par le même resolver que l'aperçu
// (readAttachmentDataUrl, qui cherche aussi par nom dans tout le coffre,
// voir lib/embedResolution.ts). La lecture est asynchrone : le <img> est
// créé vide puis alimenté quand la data URL arrive ; en cas d'échec, on
// retombe sur la pastille pièce jointe. Le widget est recréé à chaque
// frappe : c'est le cache du RESOLVER (fourni par NotesScreen) qui
// empêche la relecture disque.
function buildImageFallback(target: string, colors: LivePreviewColors, callbacks: LivePreviewCallbacks): HTMLElement {
  const card = document.createElement('span');
  card.className = 'cm-embed-image-fallback';
  card.style.display = 'inline-flex';
  card.style.alignItems = 'center';
  card.style.gap = '8px';
  card.style.padding = '6px 10px';
  card.style.border = `1px solid ${colors.border}`;
  card.style.borderRadius = '6px';
  card.style.background = colors.surface;
  card.style.maxWidth = '100%';

  const icon = document.createElement('span');
  icon.textContent = '🖼️';
  const text = document.createElement('span');
  text.style.display = 'inline-flex';
  text.style.flexDirection = 'column';
  text.style.minWidth = '0';
  const name = document.createElement('strong');
  name.textContent = target.slice(target.lastIndexOf('/') + 1);
  name.style.overflow = 'hidden';
  name.style.textOverflow = 'ellipsis';
  name.style.whiteSpace = 'nowrap';
  const reason = document.createElement('span');
  reason.textContent = unsupportedImageMessage(target, 'browser');
  reason.style.fontSize = '0.8em';
  reason.style.color = colors.textMuted;
  text.append(name, reason);
  card.append(icon, text);

  const open = callbacks.onOpenAttachment;
  if (open) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Ouvrir';
    button.style.border = `1px solid ${colors.accent}`;
    button.style.color = colors.accent;
    button.style.background = 'transparent';
    button.style.borderRadius = '5px';
    button.style.padding = '2px 8px';
    button.style.cursor = 'pointer';
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      open(target);
    });
    card.append(button);
  }
  return card;
}

class EmbedImageWidget extends WidgetType {
  constructor(
    private readonly target: string,
    private readonly colors: LivePreviewColors,
    private readonly callbacks: LivePreviewCallbacks,
  ) {
    super();
  }

  eq(other: EmbedImageWidget): boolean {
    return other.target === this.target;
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement('span');
    wrap.style.display = 'inline-block';
    wrap.style.maxWidth = '100%';
    wrap.style.verticalAlign = 'top';

    const img = document.createElement('img');
    img.alt = this.target;
    img.style.display = 'block';
    img.style.maxWidth = '100%';
    // Plafond raisonnable : une photo pleine définition ne doit pas prendre
    // tout l'écran (comme Obsidian, qui limite aussi à la largeur du panneau).
    img.style.maxHeight = '360px';
    img.style.borderRadius = '6px';
    img.style.border = `1px solid ${this.colors.border}`;
    wrap.appendChild(img);

    const resolver = this.callbacks.resolveEmbedUrl;
    if (!resolver) {
      wrap.textContent = `${ICON_BY_TOKEN_TYPE.embed} ${this.target}`;
      return wrap;
    }
    // Format refusé par le moteur (TIFF/HEIC hors Safari…) : carte de repli
    // lisible (nom + raison + « Ouvrir »), jamais un cadre vide.
    img.onerror = () => {
      wrap.replaceChildren(buildImageFallback(this.target, this.colors, this.callbacks));
    };
    resolver(this.target)
      .then((url) => {
        if (url) {
          img.src = withImageMime(url, this.target);
        } else {
          wrap.textContent = `⚠️ ${this.target}`;
          wrap.style.color = this.colors.textMuted;
        }
      })
      .catch(() => {
        wrap.textContent = `${ICON_BY_TOKEN_TYPE.embed} ${this.target}`;
        wrap.style.color = this.colors.accent;
      });
    return wrap;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

// Tableau GFM rendu EN VRAI dans le flux. Comme chez Obsidian : le
// tableau rendu remplace le texte brut TANT QUE la sélection est hors du
// bloc — dès qu'on clique dedans, le texte brut revient pour éditer les
// cellules (voir buildDecorations). C'est un widget BLOC
// (Decoration.replace({ block: true })) : seule forme autorisée par
// CodeMirror pour remplacer plusieurs lignes d'un coup.
class TableWidget extends WidgetType {
  constructor(
    private readonly source: string,
    private readonly colors: LivePreviewColors,
  ) {
    super();
  }

  eq(other: TableWidget): boolean {
    return other.source === this.source;
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement('span');
    wrap.style.display = 'block';
    wrap.style.overflowX = 'auto';
    wrap.style.padding = '2px 0';

    const lines = this.source.split('\n');
    const splitRow = (line: string): string[] =>
      line
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((cell) => cell.trim());

    const table = document.createElement('table');
    table.style.borderCollapse = 'collapse';
    table.style.margin = '4px 0';

    const cellStyle = (cell: HTMLTableCellElement, isHeader: boolean) => {
      cell.style.border = `1px solid ${this.colors.border}`;
      cell.style.padding = '3px 8px';
      if (isHeader) {
        cell.style.fontWeight = '700';
        cell.style.backgroundColor = `${this.colors.accent}14`;
      }
    };

    const buildRow = (line: string, tag: 'th' | 'td', isHeader: boolean): HTMLTableRowElement => {
      const tr = document.createElement('tr');
      for (const content of splitRow(line)) {
        const cell = document.createElement(tag);
        cell.textContent = content;
        cellStyle(cell, isHeader);
        tr.appendChild(cell);
      }
      return tr;
    };

    // Lignes 0/1 : en-tête + séparateur (garantis par findTableBlocks) ;
    // au-delà : les rangées. Le séparateur n'est jamais rendu.
    if (lines.length >= 2) {
      table.appendChild(buildRow(lines[0], 'th', true));
      for (let i = 2; i < lines.length; i += 1) {
        table.appendChild(buildRow(lines[i], 'td', false));
      }
    } else {
      // Garde défensive (findTableBlocks n'émet jamais ce cas) : texte brut.
      wrap.textContent = this.source;
      return wrap;
    }
    wrap.appendChild(table);
    return wrap;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

//////// 3. Révélation et garde-fou /////////////////////////////////////////////

// Révélation STRICTEMENT intérieure (comme Obsidian) : le texte brut ne
// réapparaît que si la sélection chevauche l'intérieur de la syntaxe — le
// curseur collé à l'EXTÉRIEUR (juste avant le premier marqueur ou juste
// après le dernier) laisse la mise en forme en place. Une condition
// inclusive aux bornes (`<=`/`>=`) réveillerait les marqueurs dès qu'on
// approche le curseur : en se déplaçant dans une note, la mise en forme
// s'affiche/se masque en cascade. Le curseur ENTRE les marqueurs (ex. sur
// le second `*` du `**` ouvrant) ou dans le contenu révèle toujours, pour
// pouvoir éditer la syntaxe elle-même.
function selectionTouches(view: EditorView, from: number, to: number): boolean {
  return view.state.selection.ranges.some((range) => range.from < to && range.to > from);
}

// Mise en forme (gras, italique…) : révélée aussi quand le curseur est
// COLLÉ à un bord (juste avant le premier marqueur, juste après le
// dernier) — comportement Obsidian demandé (v0.4.100) : cliquer au bout
// d'un mot en gras montre ses `**`. Les pastilles (liens, tags) et blocs
// gardent la règle stricte ci-dessus.
function selectionTouchesInclusive(view: EditorView, from: number, to: number): boolean {
  return view.state.selection.ranges.some((range) => range.from <= to && range.to >= from);
}

type DecorationRange = { from: number; to: number; decoration: Decoration };

// Garde-fou : les décorations du Live Preview coûtent une passe de
// détection sur TOUT le document à chaque frappe — linéaire et
// négligeable sur une note normale, mais lente au-delà. Au-delà de ce
// seuil, on retombe volontairement sur du texte brut (comportement
// Obsidian sur les notes énormes) : la frappe redevient instantanée, la
// mise en forme réapparaît dans les modes Source/Aperçu.
const MAX_LIVE_PREVIEW_CHARS = 500_000;

//////// 4. Découpage récursif des marqueurs imbriqués (pushMarkedRanges) ///////

// Le découpage (marques imbriquées, styles cumulés, marqueurs masqués ou
// RÉVÉLÉS selon la sélection) est calculé hors CodeMirror par
// planMark/planInline (lib/editor/liveDecorations.ts, testés) ; ici on ne
// fait que traduire les morceaux en décorations.
function pushPieces(ranges: DecorationRange[], pieces: InlinePiece[]): void {
  for (const piece of pieces) {
    if (piece.from >= piece.to) continue;
    if (piece.kind === 'hide') ranges.push({ from: piece.from, to: piece.to, decoration: Decoration.replace({}) });
    else ranges.push({ from: piece.from, to: piece.to, decoration: Decoration.mark({ attributes: { style: piece.style } }) });
  }
}

//////// 5. buildDecorations — décorations inline ///////////////////////////////

function buildDecorations(view: EditorView, colors: LivePreviewColors, callbacks: LivePreviewCallbacks, colorize: boolean): DecorationSet {
  // doc.length est O(1) : le garde-fou court AVANT tout toString().
  if (view.state.doc.length > MAX_LIVE_PREVIEW_CHARS) {
    return Decoration.none;
  }
  const text = view.state.doc.toString();
  const matches: LiveMatch[] = findLiveMatches(text);
  const ranges: DecorationRange[] = [];

  // Tableaux GFM : les blocs SANS sélection dedans sont remplacés par une
  // table rendue — mais CodeMirror INTERDIT les décorations bloc depuis
  // un plugin (« Block decorations may not be specified via plugins ») :
  // elles passent donc par le StateField tableDecorationsField plus bas.
  // Ici on se contente d'ÉCARTER les correspondances de mise en forme qui
  // tombent dans un bloc rendu (elles décoreraient du texte masqué, et
  // des decorations qui se chevauchent avec un replace font planter
  // l'éditeur). Curseur dans le tableau : texte brut révélé, les
  // correspondances internes redeviennent actives comme partout.
  const renderedTables = findRenderedTables(view.state);
  const touches = (from: number, to: number) => selectionTouchesInclusive(view, from, to);
  // Fiche des supertags rendue en carte (lib/editor/ficheWidget) : même règle.
  const renderedFiche = findRenderedFiche(view.state);
  const insideRenderedTable = (from: number, to: number): boolean =>
    renderedTables.some((block) => from < block.to && to > block.from) ||
    (renderedFiche !== null && from < renderedFiche.to && to > renderedFiche.from);

  for (const match of matches) {
    if (insideRenderedTable(match.from, match.to)) continue;
    const active = selectionTouches(view, match.from, match.to);

    if (match.kind === 'mark') {
      // Marqueurs masqués, RÉVÉLÉS (visibles, éditables) dès que le
      // curseur est dedans ou collé aux bords — y compris les marqueurs
      // imbriqués (`**_x_**`) ; le contenu reste stylé (v0.4.100 : avant,
      // les marqueurs imbriqués ou dans un titre ne réapparaissaient
      // jamais, impossible de corriger un astérisque parasite).
      pushPieces(ranges, planMark(text, match, match.contentSpans, '', touches));
    } else if (match.kind === 'heading') {
      // Taille PAR NIVEAU, nettement graduée — une échelle plate fait
      // h5/h6 à 1em, invisibles dans les notes qui structurent leurs
      // sections en #####.
      const sizeByLevel = [0, '2em', '1.75em', '1.5em', '1.3em', '1.15em', '1em'];
      // Préfixe « ## » révélé dès que le curseur est sur le titre, bouts
      // de ligne compris (cliquer en fin de titre le montre aussi).
      if (!touches(match.from, match.to)) {
        ranges.push({ from: match.from, to: match.contentFrom, decoration: Decoration.replace({}) });
      }
      const headingStyle = `font-weight:700;font-size:${sizeByLevel[match.level]};text-decoration:none${colorize ? `;color:${colors.accent}` : ''}`;
      // Un titre contenant un token ([[lien]] etc.) est DÉCOUPÉ (voir
      // liveDecorations.ts) : seuls les segments hors token portent le
      // style — la plage du token porte sa propre décoration. Chaque
      // segment passe par le découpage récursif : ses `**`/`__`/`_`/`*`
      // imbriqués sont masqués et stylés.
      for (const span of match.contentSpans) {
        pushPieces(ranges, planInline(text, span.from, span.to, headingStyle, touches));
      }
    } else {
      // token : wikilink/tag/occurrence/embed
      if (active) continue; // texte brut révélé pendant l'édition
      const widget = isImageEmbedTarget(match.target)
        ? new EmbedImageWidget(match.target, colors, callbacks)
        : new TokenPillWidget(
            match.type,
            match.label,
            match.target,
            colors,
            callbacks,
            match.type === 'wikilink' && callbacks.isWikilinkResolved
              ? !callbacks.isWikilinkResolved(match.target)
              : false,
          );
      ranges.push({ from: match.from, to: match.to, decoration: Decoration.replace({ widget, side: 0 }) });
    }
  }

  // Paragraphes alignés (<p align="center">…</p>) : chaque ligne du bloc
  // reçoit text-align ; les balises sont masquées sauf quand la sélection
  // touche le bloc (édition de la syntaxe, comme le reste).
  for (const block of findAlignedBlocks(text)) {
    if (insideRenderedTable(block.from, block.to)) continue;
    const style = `text-align:${block.align}`;
    for (const lineStart of block.lineStarts) {
      ranges.push({ from: lineStart, to: lineStart, decoration: Decoration.line({ attributes: { style } }) });
    }
    if (!selectionTouches(view, block.from, block.to)) {
      ranges.push({ from: block.from, to: block.openTo, decoration: Decoration.replace({}) });
      ranges.push({ from: block.closeFrom, to: block.to, decoration: Decoration.replace({}) });
    }
  }

  // Citations `>` : lignes consécutives fusionnées, barre à gauche,
  // fond teinté, `>` (et `[!type]` d'un callout) masqués hors curseur,
  // révélés (estompés) quand le curseur est sur la ligne — même règle
  // que les marqueurs de mise en forme (#261).
  for (const block of findQuoteBlocks(text)) {
    if (insideRenderedTable(block.from, block.to)) continue;
    const accent = calloutAccent(block.callout?.type, colors.accent);
    block.lines.forEach((line, index) => {
      const pad = 8 + (line.depth - 1) * 14;
      const isFirst = index === 0;
      const isLast = index === block.lines.length - 1;
      const style = [
        `background-color:${accent}18`,
        `border-left:3px solid ${accent}`,
        `padding-top:${isFirst ? 6 : 2}px`,
        `padding-bottom:${isLast ? 6 : 2}px`,
        `padding-left:${pad}px`,
      ].join(';');
      ranges.push({ from: line.from, to: line.from, decoration: Decoration.line({ attributes: { style } }) });
      const reveal = selectionTouchesInclusive(view, line.from, line.to);
      const markMarker = (from: number, to: number) => {
        if (from >= to) return;
        ranges.push({
          from,
          to,
          decoration: reveal
            ? Decoration.mark({ attributes: { style: 'opacity:0.55' } })
            : Decoration.replace({}),
        });
      };
      markMarker(line.markerFrom, line.markerTo);
      if (isFirst && block.callout) markMarker(block.callout.syntaxFrom, block.callout.syntaxTo);
    });
  }

  return Decoration.set(
    ranges.map((range) => range.decoration.range(range.from, range.to)),
    true,
  );
}

//////// 6. Tables BLOC via StateField /////////////////////////////////////////

// Les replace BLOC (qui couvrent plusieurs lignes — notre table rendue)
// sont interdits depuis un ViewPlugin (« Block decorations may not be
// specified via plugins ») : ils vivent dans un StateField, seule source
// autorisée. Recalculé quand le document OU la sélection change — c'est
// la sélection qui décide de la révélation (curseur dans le tableau =
// texte brut, comme Obsidian).
function computeTableDecorations(state: EditorState, colors: LivePreviewColors): DecorationSet {
  // Même garde-fou que buildDecorations : au-delà du seuil, texte brut.
  if (state.doc.length > MAX_LIVE_PREVIEW_CHARS) return Decoration.none;
  const rendered = findRenderedTables(state);
  if (rendered.length === 0) return Decoration.none;
  return Decoration.set(
    rendered.map((block) =>
      Decoration.replace({ widget: new TableWidget(block.source, colors), block: true }).range(block.from, block.to),
    ),
    true,
  );
}

// Version partagée avec buildDecorations : les blocs rendus par le champ
// (et seulement eux) voient leurs correspondances inline écartées.
function findRenderedTables(state: EditorState): { from: number; to: number; source: string }[] {
  if (state.doc.length > MAX_LIVE_PREVIEW_CHARS) return [];
  return findTableBlocks(state.doc.toString()).filter((block) =>
    state.selection.ranges.every((range) => !(range.from < block.to && range.to > block.from)),
  );
}

//////// 7. createLivePreviewExtension — assemblage /////////////////////////////

export function createLivePreviewExtension(
  colors: LivePreviewColors,
  callbacks: LivePreviewCallbacks,
  options?: {
    // Mobile uniquement : titres/contenu colorés avec l'accent.
    colorize?: boolean;
  },
) {
  const colorize = options?.colorize === true;
  // Les DEUX extensions (champ des tables + plugin des décorations inline)
  // doivent vivre dans l'éditeur : renvoi en tableau, CodeMirror aplati.
  // Le champ se crée PAR INSTANCE (couleurs du thème en closure) — un
  // StateField est un singleton par jeu d'extensions, pas global au process.
  const tableField = StateField.define<DecorationSet>({
    create: (state) => computeTableDecorations(state, colors),
    update: (value, tr) =>
      tr.docChanged || tr.selection ? computeTableDecorations(tr.state, colors) : value,
    provide: (field) => EditorView.decorations.from(field),
  });
  return [
    tableField,
    // Carte de la fiche 123-fiche (lib/editor/ficheWidget).
    ficheCardField(colors, callbacks.onOpenWikilink),
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;

        constructor(view: EditorView) {
          this.decorations = buildDecorations(view, colors, callbacks, colorize);
        }

        update(update: ViewUpdate) {
          if (update.docChanged || update.selectionSet || update.viewportChanged) {
            this.decorations = buildDecorations(update.view, colors, callbacks, colorize);
          }
        }
      },
      { decorations: (instance) => instance.decorations },
    ),
  ];
}
