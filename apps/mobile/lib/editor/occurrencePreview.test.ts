// @vitest-environment jsdom
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { OccurrenceRecord } from '../occurrences/occurrenceModel';
import { occurrencePreviewExtension, resolveOccurrencePreviewSettings } from './occurrencePreview';

const entries: OccurrenceRecord[] = [
  { id: '1', word: 'Enchanteresse', description: 'La **fée** du lac', createdAt: '', keywords: ['Enchanteresse', 'la Dame du Lac'], color: '#c0f' },
];
const colors = { accent: '#7c6cf2', surface: '#fff', border: '#ccc', text: '#111', textMuted: '#888' };

function mount(doc: string, settings = resolveOccurrencePreviewSettings({ delayMs: 1500 })) {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({ doc, extensions: [occurrencePreviewExtension({ entries, settings, colors, allowMouseHover: false })] }),
    parent,
  });
  // jsdom : pas de vrai focus — on force hasFocus.
  Object.defineProperty(view, 'hasFocus', { get: () => true });
  return view;
}
const tooltip = (view: EditorView) => view.dom.querySelector('.cm-occurrence-preview');

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('aperçu sous le curseur', () => {
  it('apparaît après le délai, sous le mot, et disparaît quand le curseur bouge', () => {
    vi.useFakeTimers();
    const view = mount('Je vis la Dame du Lac hier.');
    view.dispatch({ selection: EditorSelection.cursor(14) });
    vi.advanceTimersByTime(1400);
    expect(tooltip(view)).toBeNull();
    vi.advanceTimersByTime(200);
    const tip = tooltip(view);
    expect(tip?.textContent).toContain('Enchanteresse');
    expect(tip?.innerHTML).toContain('<strong>fée</strong>');
    view.dispatch({ selection: EditorSelection.cursor(2) });
    expect(tooltip(view)).toBeNull();
    view.destroy();
  });
  it('disparaît quand on tape, et ne revient pas pendant l’écriture', () => {
    vi.useFakeTimers();
    const view = mount('Enchanteresse');
    view.dispatch({ selection: EditorSelection.cursor(3) });
    vi.advanceTimersByTime(1600);
    expect(tooltip(view)).not.toBeNull();
    view.dispatch({ changes: { from: 13, insert: ' x' }, selection: EditorSelection.cursor(15) });
    expect(tooltip(view)).toBeNull();
    vi.advanceTimersByTime(3000);
    expect(tooltip(view)).toBeNull();
    view.destroy();
  });
  it('rien hors occurrence ni dans un bloc de code', () => {
    vi.useFakeTimers();
    const view = mount('```\nEnchanteresse\n```\nrien');
    view.dispatch({ selection: EditorSelection.cursor(6) });
    vi.advanceTimersByTime(2000);
    expect(tooltip(view)).toBeNull();
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.length) });
    vi.advanceTimersByTime(2000);
    expect(tooltip(view)).toBeNull();
    view.destroy();
  });
  it('soulignement en option seulement', () => {
    const off = mount('Enchanteresse');
    expect(off.dom.querySelector('.cm-occurrence-underline')).toBeNull();
    const on = mount('Enchanteresse', resolveOccurrencePreviewSettings({ underline: true }));
    expect(on.dom.querySelector('.cm-occurrence-underline')?.textContent).toBe('Enchanteresse');
  });
  it('réglages bornés', () => {
    expect(resolveOccurrencePreviewSettings(undefined)).toEqual({ delayMs: 1500, mouseHover: true, underline: false });
    expect(resolveOccurrencePreviewSettings({ delayMs: 10 }).delayMs).toBe(300);
  });
});
