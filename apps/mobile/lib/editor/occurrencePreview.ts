// ✒️ 123ECRITURE — lib/editor/occurrencePreview.ts — aperçu de la définition d'une occurrence sous le curseur
//////////////////////////////////////////////////////////////////////////////
//
// Demande de l'utilisatrice : « sur n'importe quel fichier, si notre curseur
// se trouve pendant plusieurs secondes sur une occurrence, un petit aperçu
// de sa définition apparaîtra juste en dessous ».
//
// Extension CodeMirror partagée par MdxEditor.tsx (desktop/web) et la
// WebView de l'éditeur Android (webview/editor-entry.tsx) :
//   • CURSEUR DE SAISIE : quand il reste `delayMs` (1,5 s par défaut) sur un
//     mot-clé, une bulle s'ouvre JUSTE EN DESSOUS du mot. Elle se ferme dès
//     que le curseur bouge ou qu'on tape. Après une frappe, le minuteur
//     n'est PAS relancé (pas de bulle qui surgit pendant l'écriture) : il
//     faut déplacer le curseur (clic, appui, flèches).
//   • SURVOL SOURIS (desktop/web, option) : même bulle après le même délai.
//   • SOULIGNEMENT en pointillés (option, désactivée par défaut) : lignes
//     visibles seulement, recalcul différé après la frappe.
//   • SUGGESTION DE LIEN (option linkSuggest, 2026-12) : quand le mot sous
//     le curseur/la souris est une mention NON liée (texte brut, pas déjà
//     dans {{…}}, [[…]], un lien, un tag, du code), la MÊME bulle ajoute
//     « 🔗 Lier », « Tout lier (N) » et « Ignorer » (mémorisé pour cette
//     note, lib/occurrences/linkSuggestIgnore.ts). Choix : une seule bulle,
//     au même rythme que l'aperçu (curseur immobile ou survol) — jamais de
//     bulle qui surgit pendant la frappe, ni plusieurs à la fois. La note
//     n'est modifiée QUE sur clic (transaction annulable, Ctrl+Z).
//
// Performance : le dictionnaire est compilé une fois (occurrenceMatcher.ts)
// à la création de l'extension ; la détection sous le curseur ne lit que
// la ligne du curseur (+ un parcours léger des lignes précédentes pour
// savoir si on est dans un bloc de code / le frontmatter), et seulement
// à l'échéance du minuteur — jamais pendant la frappe.
//
// SOMMAIRE :
//   1. Options et état (bulle affichée)
//   2. Bulle (DOM)
//   3. Minuteur du curseur
//   4. Survol souris
//   5. Soulignement
//   6. Assemblage
//
//////////////////////////////////////////////////////////////////////////////

import { type Extension, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  hoverTooltip,
  showTooltip,
  type Tooltip,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';

import { isUnlinkedSpan, linkMentions, occurrenceReplacement } from '../mentions/mentionScan';
import { renderDefinitionHtml } from '../occurrences/definitionHtml';
import { linkSuggestIgnore } from '../occurrences/linkSuggestIgnore';
import type { OccurrenceRecord } from '../occurrences/occurrenceModel';
import {
  compileOccurrenceMatcher,
  excludedLineFlags,
  findOccurrenceAt,
  findOccurrencesInLine,
  type OccurrenceMatch,
  type OccurrenceMatcher,
} from '../occurrences/occurrenceMatcher';

//////// 1. Options et état (bulle affichée) /////////////////////////////////

export type OccurrencePreviewSettings = {
  delayMs: number;
  mouseHover: boolean;
  underline: boolean;
};

export const DEFAULT_OCCURRENCE_PREVIEW: OccurrencePreviewSettings = {
  delayMs: 1500,
  mouseHover: true,
  underline: false,
};

// Préférence stockée (facultative, champ ajouté en 2026-12) → réglages
// complets bornés.
export function resolveOccurrencePreviewSettings(stored: Partial<OccurrencePreviewSettings> | undefined | null): OccurrencePreviewSettings {
  const s = stored ?? {};
  const delay = typeof s.delayMs === 'number' && Number.isFinite(s.delayMs) ? s.delayMs : DEFAULT_OCCURRENCE_PREVIEW.delayMs;
  return {
    delayMs: Math.min(10000, Math.max(300, Math.round(delay))),
    mouseHover: typeof s.mouseHover === 'boolean' ? s.mouseHover : DEFAULT_OCCURRENCE_PREVIEW.mouseHover,
    underline: typeof s.underline === 'boolean' ? s.underline : DEFAULT_OCCURRENCE_PREVIEW.underline,
  };
}

export type OccurrencePreviewColors = { accent: string; surface: string; border: string; text: string; textMuted: string };

export type OccurrencePreviewOptions = {
  entries: readonly OccurrenceRecord[];
  settings: OccurrencePreviewSettings;
  colors: OccurrencePreviewColors;
  // Mobile (WebView) : pas de souris → le survol n'est jamais installé.
  allowMouseHover?: boolean;
  // Clic sur le nom dans la bulle : ouvrir l'entrée dans la barre latérale.
  onOpenEntry?: (entry: OccurrenceRecord) => void;
  // Suggestion de lien sur les mentions non liées (absent = désactivée).
  // getNoteKey : chemin de la note ouverte, lu à l'ouverture de la bulle
  // (clé du choix « Ignorer » ; sans clé, « Ignorer » ferme seulement).
  linkSuggest?: { getNoteKey?: () => string | null | undefined };
};

const setCursorTooltip = StateEffect.define<Tooltip | null>();

// Bulle du CURSEUR : fermée par toute frappe ou tout déplacement.
const cursorTooltipField = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setCursorTooltip)) return e.value;
    if (value && (tr.docChanged || tr.selection)) return null;
    return value;
  },
  provide: (f) => showTooltip.from(f),
});

//////// 2. Bulle (DOM) //////////////////////////////////////////////////////

type LinkSpot = { from: number; to: number; text: string };

// Geste souris/tactile qui garde le focus de l'éditeur.
function onPress(el: HTMLElement, run: () => void) {
  el.addEventListener('mousedown', (event) => {
    event.preventDefault();
    run();
  });
  el.addEventListener('touchend', (event) => {
    event.preventDefault();
    run();
  });
}

// Toutes les mentions non liées de CETTE occurrence dans la note.
function noteMentions(view: EditorView, entry: OccurrenceRecord) {
  const matcher = compileOccurrenceMatcher([entry]);
  return linkMentions(view.state.doc.toString(), matcher, (m) => occurrenceReplacement(entry.word, m.text));
}

function buildLinkActions(view: EditorView, entry: OccurrenceRecord, spot: LinkSpot, options: OccurrencePreviewOptions): HTMLElement {
  const row = document.createElement('div');
  row.className = 'cm-occurrence-link';
  const label = document.createElement('div');
  label.className = 'cm-occurrence-link-label';
  label.textContent = 'Lier « ' + spot.text + ' » à cette occurrence ?';
  row.appendChild(label);
  const buttons = document.createElement('div');
  buttons.className = 'cm-occurrence-link-buttons';
  const close = () => view.dispatch({ effects: setCursorTooltip.of(null) });
  const button = (text: string, cls: string, run: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cm-occurrence-link-btn ' + cls;
    b.textContent = text;
    onPress(b, run);
    buttons.appendChild(b);
  };
  button('🔗 Lier', 'cm-occurrence-link-one', () => {
    // Le texte a pu changer depuis l'ouverture : on revérifie la plage.
    if (view.state.sliceDoc(spot.from, spot.to) !== spot.text) return close();
    const insert = occurrenceReplacement(entry.word, spot.text);
    view.dispatch({ changes: { from: spot.from, to: spot.to, insert }, selection: { anchor: spot.from + insert.length }, userEvent: 'input.occurrence-link' });
    view.focus();
  });
  const all = noteMentions(view, entry);
  if (all.count > 1) {
    button('Tout lier (' + all.count + ')', 'cm-occurrence-link-all', () => {
      const fresh = noteMentions(view, entry);
      if (fresh.count > 0) {
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: fresh.content }, userEvent: 'input.occurrence-link' });
      }
      view.focus();
    });
  }
  button('Ignorer', 'cm-occurrence-link-ignore', () => {
    linkSuggestIgnore.ignore(options.linkSuggest?.getNoteKey?.() ?? null, entry.id);
    close();
    view.focus();
  });
  row.appendChild(buttons);
  return row;
}

function buildTooltipDom(entry: OccurrenceRecord, options: OccurrencePreviewOptions, link?: { view: EditorView; spot: LinkSpot }): HTMLElement {
  const dom = document.createElement('div');
  dom.className = 'cm-occurrence-preview';
  const head = document.createElement('div');
  head.className = 'cm-occurrence-preview-head';
  const dot = document.createElement('span');
  dot.className = 'cm-occurrence-preview-dot';
  dot.style.backgroundColor = entry.color || options.colors.accent;
  head.appendChild(dot);
  const title = document.createElement(options.onOpenEntry ? 'button' : 'span');
  title.className = 'cm-occurrence-preview-title';
  title.textContent = entry.word;
  if (options.onOpenEntry) {
    const open = options.onOpenEntry;
    title.setAttribute('type', 'button');
    title.title = 'Ouvrir dans le dictionnaire des occurrences';
    // mousedown (pas click) + preventDefault : l'éditeur garde le focus,
    // la bulle ne se ferme pas avant le geste.
    title.addEventListener('mousedown', (event) => {
      event.preventDefault();
      open(entry);
    });
    title.addEventListener('touchend', (event) => {
      event.preventDefault();
      open(entry);
    });
  }
  head.appendChild(title);
  dom.appendChild(head);
  const body = document.createElement('div');
  body.className = 'cm-occurrence-preview-body';
  const html = renderDefinitionHtml(entry.description);
  if (html) {
    // Sûr : renderDefinitionHtml échappe tout le texte de l'utilisatrice.
    body.innerHTML = html;
  } else {
    body.textContent = 'Pas encore de définition.';
    body.classList.add('cm-occurrence-preview-empty');
  }
  dom.appendChild(body);
  if (link) dom.appendChild(buildLinkActions(link.view, entry, link.spot, options));
  if (entry.notePath) {
    const foot = document.createElement('div');
    foot.className = 'cm-occurrence-preview-foot';
    foot.textContent = `→ ${entry.notePath.replace(/\.mdx?$/i, '')}`;
    dom.appendChild(foot);
  }
  return dom;
}

function tooltipFor(match: OccurrenceMatch, matcher: OccurrenceMatcher, options: OccurrencePreviewOptions, lineFrom: number): Tooltip | null {
  const entry = matcher.entries.get(match.entryId);
  if (!entry) return null;
  return {
    pos: lineFrom + match.from,
    end: lineFrom + match.to,
    above: false,
    create: (view) => ({ dom: buildTooltipDom(entry, options, linkSpotFor(view, match, entry, options, lineFrom)) }),
  };
}

// Mention NON liée et non ignorée sous la bulle → actions de lien.
function linkSpotFor(view: EditorView, match: OccurrenceMatch, entry: OccurrenceRecord, options: OccurrencePreviewOptions, lineFrom: number) {
  if (!options.linkSuggest || view.state.readOnly) return undefined;
  if (linkSuggestIgnore.isIgnored(options.linkSuggest.getNoteKey?.() ?? null, entry.id)) return undefined;
  const line = view.state.doc.lineAt(lineFrom);
  if (!isUnlinkedSpan(line.text, match.from, match.to)) return undefined;
  return { view, spot: { from: lineFrom + match.from, to: lineFrom + match.to, text: line.text.slice(match.from, match.to) } };
}

function matchAtPos(view: EditorView, matcher: OccurrenceMatcher, pos: number): { match: OccurrenceMatch; lineFrom: number } | null {
  const doc = view.state.doc;
  const line = doc.lineAt(pos);
  const match = findOccurrenceAt(matcher, (i) => doc.line(i + 1).text, doc.lines, line.number - 1, pos - line.from);
  return match ? { match, lineFrom: line.from } : null;
}

//////// 3. Minuteur du curseur //////////////////////////////////////////////

function cursorTimer(matcher: OccurrenceMatcher, options: OccurrencePreviewOptions) {
  return ViewPlugin.fromClass(
    class {
      timer: ReturnType<typeof setTimeout> | null = null;
      constructor(readonly view: EditorView) {}
      update(update: ViewUpdate) {
        // Frappe : on annule sans relancer (pas de bulle pendant l'écriture).
        if (update.docChanged) return this.clear();
        if (update.selectionSet || (update.focusChanged && update.view.hasFocus)) this.schedule();
        else if (update.focusChanged) this.clear();
      }
      schedule() {
        this.clear();
        const sel = this.view.state.selection.main;
        if (!sel.empty || !this.view.hasFocus) return;
        this.timer = setTimeout(() => {
          this.timer = null;
          const view = this.view;
          const head = view.state.selection.main;
          if (!head.empty || !view.hasFocus) return;
          const found = matchAtPos(view, matcher, head.head);
          const tip = found ? tooltipFor(found.match, matcher, options, found.lineFrom) : null;
          if (tip) view.dispatch({ effects: setCursorTooltip.of(tip) });
        }, options.settings.delayMs);
      }
      clear() {
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
      }
      destroy() {
        this.clear();
      }
    },
  );
}

//////// 4. Survol souris ////////////////////////////////////////////////////

function mouseHover(matcher: OccurrenceMatcher, options: OccurrencePreviewOptions): Extension {
  return hoverTooltip(
    (view, pos) => {
      const found = matchAtPos(view, matcher, pos);
      return found ? tooltipFor(found.match, matcher, options, found.lineFrom) : null;
    },
    { hoverTime: options.settings.delayMs },
  );
}

//////// 5. Soulignement /////////////////////////////////////////////////////

const recomputeUnderline = StateEffect.define<null>();

function underlineDecorations(view: EditorView, matcher: OccurrenceMatcher): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const doc = view.state.doc;
  if (doc.lines === 0) return builder.finish();
  const lastVisible = view.visibleRanges.length ? doc.lineAt(view.visibleRanges[view.visibleRanges.length - 1].to).number - 1 : 0;
  const flags = excludedLineFlags((i) => doc.line(i + 1).text, doc.lines, lastVisible);
  for (const { from, to } of view.visibleRanges) {
    let lineNo = doc.lineAt(from).number;
    const endNo = doc.lineAt(to).number;
    for (; lineNo <= endNo; lineNo++) {
      if (flags[lineNo - 1]) continue;
      const line = doc.line(lineNo);
      for (const m of findOccurrencesInLine(matcher, line.text)) {
        const entry = matcher.entries.get(m.entryId);
        builder.add(
          line.from + m.from,
          line.from + m.to,
          Decoration.mark({
            class: 'cm-occurrence-underline',
            attributes: entry?.color ? { style: `text-decoration-color: ${entry.color}` } : undefined,
          }),
        );
      }
    }
  }
  return builder.finish();
}

function underline(matcher: OccurrenceMatcher): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      timer: ReturnType<typeof setTimeout> | null = null;
      constructor(readonly view: EditorView) {
        this.decorations = underlineDecorations(view, matcher);
      }
      update(update: ViewUpdate) {
        if (update.transactions.some((tr) => tr.effects.some((e) => e.is(recomputeUnderline)))) {
          this.decorations = underlineDecorations(update.view, matcher);
          return;
        }
        if (update.docChanged) {
          // Frappe : simple décalage, recalcul complet différé (fluidité A13).
          this.decorations = this.decorations.map(update.changes);
          if (this.timer) clearTimeout(this.timer);
          this.timer = setTimeout(() => {
            this.timer = null;
            this.view.dispatch({ effects: recomputeUnderline.of(null) });
          }, 400);
        } else if (update.viewportChanged) {
          this.decorations = underlineDecorations(update.view, matcher);
        }
      }
      destroy() {
        if (this.timer) clearTimeout(this.timer);
      }
    },
    { decorations: (v) => v.decorations },
  );
}

//////// 6. Assemblage ///////////////////////////////////////////////////////

export function occurrencePreviewExtension(options: OccurrencePreviewOptions): Extension {
  const matcher = compileOccurrenceMatcher(options.entries);
  if (matcher.isEmpty) return [];
  const { colors } = options;
  const parts: Extension[] = [
    cursorTooltipField,
    cursorTimer(matcher, options),
    EditorView.theme({
      // Bulle du curseur : CodeMirror pose `cm-tooltip` sur NOTRE élément ;
      // bulle de survol : notre élément vit dans une section de
      // `.cm-tooltip-hover` (cadre fourni par l'hôte, pas de double bord).
      '.cm-tooltip.cm-tooltip-hover': {
        backgroundColor: colors.surface,
        border: `1px solid ${colors.border}`,
        borderRadius: '8px',
      },
      '.cm-tooltip-section .cm-occurrence-preview, .cm-tooltip-hover .cm-occurrence-preview': {
        border: 'none',
        boxShadow: 'none',
      },
      '.cm-tooltip.cm-occurrence-preview, .cm-occurrence-preview': {
        maxWidth: '320px',
        maxHeight: '220px',
        overflowY: 'auto',
        padding: '8px 10px',
        backgroundColor: colors.surface,
        color: colors.text,
        border: `1px solid ${colors.border}`,
        borderRadius: '8px',
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.25)',
        fontSize: '0.88em',
        lineHeight: '1.45',
        fontFamily: 'inherit',
      },
      '.cm-occurrence-preview-head': { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' },
      '.cm-occurrence-preview-dot': { width: '8px', height: '8px', borderRadius: '50%', flex: '0 0 auto' },
      '.cm-occurrence-preview-title': {
        fontWeight: '700',
        color: colors.text,
        background: 'none',
        border: 'none',
        padding: '0',
        font: 'inherit',
        cursor: 'pointer',
        textAlign: 'left',
      },
      '.cm-occurrence-preview-body p': { margin: '0 0 4px' },
      '.cm-occurrence-preview-body ul': { margin: '0 0 4px', paddingLeft: '18px' },
      '.cm-occurrence-preview-body code': { fontFamily: 'monospace', fontSize: '0.92em' },
      '.cm-occurrence-preview-empty': { color: colors.textMuted, fontStyle: 'italic' },
      '.cm-occ-link': { color: colors.accent },
      '.cm-occurrence-preview-foot': { marginTop: '4px', color: colors.textMuted, fontSize: '0.9em' },
      '.cm-occurrence-link': { marginTop: '8px', paddingTop: '6px', borderTop: '1px solid ' + colors.border },
      '.cm-occurrence-link-label': { color: colors.textMuted, marginBottom: '6px' },
      '.cm-occurrence-link-buttons': { display: 'flex', flexWrap: 'wrap', gap: '6px' },
      '.cm-occurrence-link-btn': {
        font: 'inherit',
        fontSize: '0.95em',
        padding: '4px 10px',
        minHeight: '30px',
        borderRadius: '6px',
        border: '1px solid ' + colors.border,
        background: 'transparent',
        color: colors.text,
        cursor: 'pointer',
      },
      '.cm-occurrence-link-one': { backgroundColor: colors.accent, borderColor: colors.accent, color: '#fff', fontWeight: '600' },
      '.cm-occurrence-underline': {
        textDecorationLine: 'underline',
        textDecorationStyle: 'dotted',
        textDecorationColor: colors.accent,
        textUnderlineOffset: '3px',
      },
    }),
  ];
  if (options.settings.mouseHover && options.allowMouseHover !== false) parts.push(mouseHover(matcher, options));
  if (options.settings.underline) parts.push(underline(matcher));
  return parts;
}
