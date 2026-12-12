import { EditorState, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view';

import { FICHE_HEAD_CHARS, ficheContentWith, ficheRangeIn, ficheView } from '../supertags/ficheCard';

// ✒️ 123ECRITURE — lib/editor/ficheWidget.ts — la fiche des supertags en CARTE dans l'éditeur
//////////////////////////////////////////////////////////////////////////////
//
// Mode Intermédiaire (MdxEditor sur web/Electron, WebView Android via
// webview/editor-entry.tsx — même extension createLivePreviewExtension) :
// le bloc 123-fiche en tête de note est remplacé par une carte (supertags,
// champs et valeurs). Clic sur une valeur → champ de saisie ; Entrée ou
// sortie du champ → le bloc est réécrit (lib/supertags/ficheCard), Échap
// annule. « ✎ Texte brut » place le curseur dans le bloc : le texte brut
// revient (comme pour les tableaux) jusqu'à ce que le curseur en sorte. Le
// mode Source montre toujours le texte brut.
//
// Invariants : widget BLOC → StateField (interdit depuis un ViewPlugin) ;
// seule la tête du document est lue ; rien n'est écrit sans saisie.
//
//////////////////////////////////////////////////////////////////////////////

export type FicheWidgetColors = { accent: string; surface: string; border: string; textMuted: string };

function headOf(state: EditorState): string {
  return state.doc.sliceString(0, Math.min(state.doc.length, FICHE_HEAD_CHARS));
}

export function findRenderedFiche(state: EditorState): { from: number; to: number; content: string } | null {
  const range = ficheRangeIn(headOf(state));
  if (!range) return null;
  const touched = state.selection.ranges.some((r) => r.from < range.to && r.to > range.from);
  return touched ? null : range;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, style: Partial<CSSStyleDeclaration>, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  Object.assign(e.style, style);
  if (text !== undefined) e.textContent = text;
  return e;
}

class FicheWidget extends WidgetType {
  constructor(
    private readonly content: string,
    private readonly colors: FicheWidgetColors,
    private readonly onOpenWikilink?: (target: string) => void,
  ) {
    super();
  }

  eq(other: FicheWidget): boolean {
    return other.content === this.content && other.colors === this.colors;
  }

  // Réécrit le contenu du bloc, relu dans l'état courant (jamais de
  // position périmée).
  private commit(view: EditorView, key: string, raw: string | null) {
    const range = ficheRangeIn(headOf(view.state));
    if (!range) return;
    const next = ficheContentWith(range.content, key, raw);
    if (next === range.content) return;
    const fence = view.state.doc.sliceString(range.from, range.to);
    const open = fence.indexOf('\n');
    const close = fence.lastIndexOf('\n');
    if (open < 0 || close < open) return;
    const from = range.from + open + 1;
    const to = Math.max(from, range.from + close);
    view.dispatch({ changes: { from, to, insert: close === open ? next + '\n' : next } });
  }

  private editor(view: EditorView, target: HTMLElement, initial: string, onDone: (value: string | null) => void): HTMLInputElement {
    const input = el('input', { font: 'inherit', fontSize: '0.95em', width: '100%', boxSizing: 'border-box', padding: '1px 4px', border: '1px solid ' + this.colors.accent, borderRadius: '4px', background: 'transparent', color: 'inherit' });
    input.value = initial;
    let done = false;
    const finish = (value: string | null) => {
      if (done) return;
      done = true;
      onDone(value);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(input.value);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(null);
        view.focus();
      }
    });
    input.addEventListener('blur', () => finish(input.value));
    target.replaceChildren(input);
    input.focus();
    input.select();
    return input;
  }

  toDOM(view: EditorView): HTMLElement {
    const c = this.colors;
    const v = ficheView(this.content);
    const card = el('div', { border: '1px solid ' + c.border, borderLeft: '3px solid ' + c.accent, borderRadius: '8px', padding: '6px 10px', margin: '4px 0 8px', background: c.surface, fontSize: '0.92em', lineHeight: '1.5', whiteSpace: 'normal' });
    card.setAttribute('data-testid', 'fiche-carte');
    card.className = 'cm-123-fiche';
    const head = el('div', { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginBottom: '4px' });
    head.appendChild(el('span', { fontWeight: '700' }, '📇 Fiche'));
    for (const t of v.tags) head.appendChild(el('span', { color: c.accent, background: c.accent + '1f', borderRadius: '4px', padding: '0 5px', fontSize: '0.9em' }, '#' + t));
    if (v.templateCount > 0) head.appendChild(el('span', { color: c.textMuted, fontSize: '0.85em' }, '📄 gabarit lié'));
    head.appendChild(el('span', { flex: '1' }));
    const raw = el('button', { font: 'inherit', fontSize: '0.8em', border: '1px solid ' + c.border, borderRadius: '4px', background: 'transparent', color: c.textMuted, cursor: 'pointer', padding: '0 6px' }, '✎ Texte brut');
    raw.title = 'Afficher et modifier le texte brut du bloc';
    raw.addEventListener('mousedown', (e) => e.preventDefault());
    raw.addEventListener('click', () => {
      const range = ficheRangeIn(headOf(view.state));
      if (!range) return;
      const pos = range.from + view.state.doc.sliceString(range.from, range.to).indexOf('\n') + 1;
      view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
      view.focus();
    });
    head.appendChild(raw);
    card.appendChild(head);

    if (v.broken) {
      card.appendChild(el('div', { color: c.textMuted }, '⚠️ Contenu illisible (YAML) : ouvre le texte brut pour le corriger.'));
      return card;
    }
    // Une ligne flex par champ : lisible même dans une colonne étroite (mobile).
    const grid = el('div', { display: 'flex', flexDirection: 'column', gap: '2px' });
    for (const row of v.rows) {
      const line = el('div', { display: 'flex', gap: '10px', alignItems: 'baseline' });
      line.appendChild(el('span', { color: c.textMuted, flex: '0 0 auto', minWidth: '60px', maxWidth: '45%', overflowWrap: 'anywhere' }, row.key));
      const cell = el('span', { cursor: 'text', minHeight: '1.4em', flex: '1 1 0', minWidth: '0', overflowWrap: 'anywhere' });
      cell.setAttribute('role', 'button');
      cell.setAttribute('data-fiche-cle', row.key);
      cell.title = 'Modifier';
      const fill = () => {
        cell.replaceChildren();
        const links = [...row.text.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)];
        if (links.length === 0 || !this.onOpenWikilink) {
          cell.textContent = row.text || '—';
          return;
        }
        let last = 0;
        for (const m of links) {
          const at = m.index ?? 0;
          if (at > last) cell.appendChild(document.createTextNode(row.text.slice(last, at)));
          const a = el('span', { color: c.accent, textDecoration: 'underline', cursor: 'pointer' }, m[1]);
          a.addEventListener('click', (e) => {
            e.stopPropagation();
            this.onOpenWikilink?.(m[1].trim());
          });
          cell.appendChild(a);
          last = at + m[0].length;
        }
        if (last < row.text.length) cell.appendChild(document.createTextNode(row.text.slice(last)));
      };
      fill();
      cell.addEventListener('click', () => {
        if (cell.querySelector('input')) return;
        this.editor(view, cell, row.text, (value) => (value === null ? fill() : this.commit(view, row.key, value)));
      });
      line.appendChild(cell);
      grid.appendChild(line);
    }
    card.appendChild(grid);
    const add = el('span', { color: c.accent, cursor: 'pointer', fontSize: '0.85em', display: 'inline-block', marginTop: '4px' }, '＋ Champ');
    add.setAttribute('role', 'button');
    add.addEventListener('click', () => {
      const slot = el('div', { marginTop: '4px' });
      card.appendChild(slot);
      add.style.display = 'none';
      const input = this.editor(view, slot, '', (value) => {
        const i = value ? value.indexOf(':') : -1;
        if (value && i > 0 && value.slice(0, i).trim()) this.commit(view, value.slice(0, i).trim(), value.slice(i + 1));
        else {
          slot.remove();
          add.style.display = 'inline-block';
        }
      });
      input.placeholder = 'Champ : valeur';
    });
    card.appendChild(add);
    return card;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

export function ficheCardField(colors: FicheWidgetColors, onOpenWikilink?: (target: string) => void) {
  const compute = (state: EditorState): DecorationSet => {
    const range = findRenderedFiche(state);
    if (!range) return Decoration.none;
    return Decoration.set([Decoration.replace({ widget: new FicheWidget(range.content, colors, onOpenWikilink), block: true }).range(range.from, range.to)]);
  };
  return StateField.define<DecorationSet>({
    create: compute,
    update: (value, tr) => (tr.docChanged || tr.selection ? compute(tr.state) : value),
    provide: (field) => EditorView.decorations.from(field),
  });
}
