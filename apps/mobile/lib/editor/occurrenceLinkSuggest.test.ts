// @vitest-environment jsdom
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isUnlinkedSpan } from '../mentions/mentionScan';
import type { OccurrenceRecord } from '../occurrences/occurrenceModel';
import { occurrencePreviewExtension, resolveOccurrencePreviewSettings } from './occurrencePreview';

const entries: OccurrenceRecord[] = [{ id: 'o1', word: 'Alchimiste', description: 'Une fée', createdAt: '', keywords: ['Alchimiste', 'Sorcière'] }];
const colors = { accent: '#7c6cf2', surface: '#fff', border: '#ccc', text: '#111', textMuted: '#888' };
let note = 'A.md';

function mount(doc: string, cursor: number, linkSuggest = true) {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc,
      extensions: [
        occurrencePreviewExtension({
          entries,
          settings: resolveOccurrencePreviewSettings({ delayMs: 500 }),
          colors,
          allowMouseHover: false,
          linkSuggest: linkSuggest ? { getNoteKey: () => note } : undefined,
        }),
      ],
    }),
    parent,
  });
  Object.defineProperty(view, 'hasFocus', { get: () => true });
  view.dispatch({ selection: EditorSelection.cursor(cursor) });
  vi.advanceTimersByTime(600);
  return view;
}
const btn = (view: EditorView, cls: string) => view.dom.querySelector<HTMLButtonElement>('.' + cls);
const press = (el: HTMLElement) => el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  note = 'A.md';
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('isUnlinkedSpan', () => {
  it('texte brut oui, {{…}} / [[…]] / code / tag non', () => {
    const line = 'Alchimiste {{Alchimiste}} [[Alchimiste]] `Alchimiste` #Alchimiste';
    expect(isUnlinkedSpan(line, 0, 10)).toBe(true);
    expect(isUnlinkedSpan(line, 13, 23)).toBe(false);
    expect(isUnlinkedSpan(line, 28, 38)).toBe(false);
    expect(isUnlinkedSpan(line, 42, 52)).toBe(false);
    expect(isUnlinkedSpan(line, 55, 65)).toBe(false);
  });
});

describe('suggestion de lien dans la bulle', () => {
  it('mention non liée : boutons, rien de modifié sans clic, Lier remplace', () => {
    const doc = "Au matin, l'Alchimiste partit.";
    const view = mount(doc, 15);
    expect(view.dom.querySelector('.cm-occurrence-preview')).not.toBeNull();
    const one = btn(view, 'cm-occurrence-link-one');
    expect(one).not.toBeNull();
    expect(btn(view, 'cm-occurrence-link-all')).toBeNull();
    expect(view.state.doc.toString()).toBe(doc);
    press(one!);
    expect(view.state.doc.toString()).toBe("Au matin, l'{{Alchimiste}} partit.");
  });
  it('mot-clé : lié au nom de l\'occurrence', () => {
    const view = mount('Une Sorcière passe.', 6);
    press(btn(view, 'cm-occurrence-link-one')!);
    expect(view.state.doc.toString()).toBe('Une {{Alchimiste}} passe.');
  });
  it('Tout lier dans la note (hors code et déjà liés)', () => {
    const doc = 'Alchimiste et Sorcière.\n{{Alchimiste}}\n`Alchimiste`\nALCHIMISTE';
    const view = mount(doc, 3);
    const all = btn(view, 'cm-occurrence-link-all');
    expect(all?.textContent).toBe('Tout lier (3)');
    press(all!);
    expect(view.state.doc.toString()).toBe('{{Alchimiste}} et {{Alchimiste}}.\n{{Alchimiste}}\n`Alchimiste`\n{{ALCHIMISTE}}');
  });
  it('déjà lié : aperçu sans boutons', () => {
    const view = mount('{{Alchimiste}}', 5);
    expect(view.dom.querySelector('.cm-occurrence-preview')).not.toBeNull();
    expect(btn(view, 'cm-occurrence-link-one')).toBeNull();
  });
  it('Ignorer : mémorisé pour cette note seulement', () => {
    let view = mount('Alchimiste', 3);
    press(btn(view, 'cm-occurrence-link-ignore')!);
    expect(view.dom.querySelector('.cm-occurrence-preview')).toBeNull();
    expect(view.state.doc.toString()).toBe('Alchimiste');
    document.body.innerHTML = '';
    view = mount('Alchimiste', 3);
    expect(view.dom.querySelector('.cm-occurrence-preview')).not.toBeNull();
    expect(btn(view, 'cm-occurrence-link-one')).toBeNull();
    note = 'B.md';
    document.body.innerHTML = '';
    view = mount('Alchimiste', 3);
    expect(btn(view, 'cm-occurrence-link-one')).not.toBeNull();
  });
  it('option absente : comportement d\'origine', () => {
    const view = mount('Alchimiste', 3, false);
    expect(view.dom.querySelector('.cm-occurrence-preview')).not.toBeNull();
    expect(btn(view, 'cm-occurrence-link-one')).toBeNull();
  });
});
