// @vitest-environment jsdom
import { CompletionContext, type Completion } from '@codemirror/autocomplete';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  closedOccurrenceBefore,
  closingBracesAfter,
  findKnownWord,
  occurrenceAutoCreate,
  occurrenceCompletionSource,
} from './occurrenceAutocomplete';

afterEach(() => {
  document.body.innerHTML = '';
});

function mount(doc: string, cursor: number, extensions: Extension = []) {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  return new EditorView({ state: EditorState.create({ doc, selection: EditorSelection.cursor(cursor), extensions }), parent });
}

function options(view: EditorView, words: string[], onCreateWord = vi.fn(async () => undefined)) {
  const source = occurrenceCompletionSource({ getKnownWords: () => words, onCreateWord });
  const pos = view.state.selection.main.head;
  const result = source(new CompletionContext(view.state, pos, true));
  return { result, onCreateWord };
}

function apply(view: EditorView, from: number, c: Completion) {
  const fn = c.apply as (v: EditorView, c: Completion, f: number, t: number) => void;
  fn(view, c, from, view.state.selection.main.head);
}

describe('utilitaires', () => {
  it('findKnownWord ignore casse et forme Unicode', () => {
    expect(findKnownWord(['Méta-humain'], 'méta-humain')).toBe('Méta-humain');
    expect(findKnownWord(['Méta-humain'], 'Me\u0301ta-humain')).toBe('Méta-humain');
    expect(findKnownWord(['Méta-humain'], 'méta')).toBeNull();
    expect(findKnownWord(['a'], '  ')).toBeNull();
  });
  it('closedOccurrenceBefore', () => {
    expect(closedOccurrenceBefore('Un {{méta-humain}}')).toBe('méta-humain');
    expect(closedOccurrenceBefore('Un {{ méta }}')).toBe('méta');
    expect(closedOccurrenceBefore('Un {{méta-humain}')).toBeNull();
    expect(closedOccurrenceBefore('Un {{}}')).toBeNull();
    expect(closedOccurrenceBefore('{{a}} et b}}')).toBeNull();
  });
  it('closingBracesAfter', () => {
    expect(closingBracesAfter('}} suite')).toBe(2);
    expect(closingBracesAfter('} x')).toBe(1);
    expect(closingBracesAfter(' x')).toBe(0);
  });
});

describe('source d\'autocomplétion', () => {
  it('« Créer » en tête et appliqué sans duplication des }} de closeBrackets', () => {
    const doc = 'Un {{méta-humain}} vole.';
    const view = mount(doc, 'Un {{méta-humain'.length);
    const { result, onCreateWord } = options(view, ['Méta', 'méta-humanité']);
    expect(result).not.toBeNull();
    expect(result!.options[0].label).toBe('➕ Créer « méta-humain »');
    apply(view, result!.from, result!.options[0]);
    expect(view.state.doc.toString()).toBe('Un {{méta-humain}} vole.');
    expect(view.state.selection.main.head).toBe('Un {{méta-humain}}'.length);
    expect(onCreateWord).toHaveBeenCalledWith('méta-humain');
  });
  it('insertion SYNCHRONE : le texte est écrit avant la fin de la création', () => {
    const view = mount('{{dragon', 8);
    let resolve!: () => void;
    const onCreateWord = vi.fn(() => new Promise<void>((r) => (resolve = r)));
    const { result } = options(view, [], onCreateWord);
    apply(view, result!.from, result!.options[0]);
    expect(view.state.doc.toString()).toBe('{{dragon}}');
    resolve();
  });
  it('sans }} après le curseur, ferme le token', () => {
    const view = mount('{{dra', 5);
    const { result } = options(view, ['Dragon']);
    apply(view, result!.from, result!.options.find((o) => o.label === 'Dragon')!);
    expect(view.state.doc.toString()).toBe('{{Dragon}}');
  });
  it('mot existant exact : pas d\'option « Créer », mot existant en tête', () => {
    const view = mount('{{dragon}}', 8);
    const { result } = options(view, ['Dragonnier', 'Dragon']);
    expect(result!.options.map((o) => o.label)).toEqual(['Dragon', 'Dragonnier']);
  });
  it('choisir un mot existant reste possible et ne crée rien', () => {
    const view = mount('{{dra}}', 5);
    const { result, onCreateWord } = options(view, ['Dragon']);
    apply(view, result!.from, result!.options[1]);
    expect(view.state.doc.toString()).toBe('{{Dragon}}');
    expect(onCreateWord).not.toHaveBeenCalled();
  });
});

describe('occurrenceAutoCreate', () => {
  it('fermer {{mot}} à la main crée l\'occurrence une seule fois', () => {
    const onCreateWord = vi.fn(async () => undefined);
    const ext = occurrenceAutoCreate({ getKnownWords: () => [], onCreateWord });
    const view = mount('Un {{elfe}', 10, [ext]);
    view.dispatch({ changes: { from: 10, insert: '}' }, selection: { anchor: 11 }, userEvent: 'input.type' });
    expect(onCreateWord).toHaveBeenCalledTimes(1);
    expect(onCreateWord).toHaveBeenCalledWith('elfe');
    expect(view.state.doc.toString()).toBe('Un {{elfe}}');
  });
  it('saut par-dessus les }} de closeBrackets (sélection seule) crée aussi', () => {
    const onCreateWord = vi.fn(async () => undefined);
    const ext = occurrenceAutoCreate({ getKnownWords: () => [], onCreateWord });
    const view = mount('{{elfe}}', 7, [ext]);
    view.dispatch({ selection: { anchor: 8 }, userEvent: 'input.type' });
    expect(onCreateWord).toHaveBeenCalledWith('elfe');
  });
  it('mot déjà connu, saisie programmatique ou chargement : rien', () => {
    const onCreateWord = vi.fn(async () => undefined);
    const ext = occurrenceAutoCreate({ getKnownWords: () => ['Elfe'], onCreateWord });
    const view = mount('{{elfe}', 7, [ext]);
    view.dispatch({ changes: { from: 7, insert: '}' }, selection: { anchor: 8 }, userEvent: 'input.type' });
    view.dispatch({ changes: { from: 8, insert: ' {{orque}}' } });
    expect(onCreateWord).not.toHaveBeenCalled();
  });
});
