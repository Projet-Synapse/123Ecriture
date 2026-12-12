import { CompletionContext, type Completion } from '@codemirror/autocomplete';
import { markdown } from '@codemirror/lang-markdown';
import { EditorState, type TransactionSpec } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';

import { slashCompletionSource, slashMenuStyles } from './slashMenu';

// Source CodeMirror testée sans DOM : on construit un EditorState, on
// interroge la source comme le fait le popup, puis on exécute l'`apply` de
// l'option sur une fausse vue (state + dispatch).
const NOW = new Date(2026, 11, 12, 14, 5);

function open(marked: string, env: Parameters<typeof slashCompletionSource>[0] = () => ({ now: () => NOW })) {
  const pos = marked.indexOf('|');
  const state = EditorState.create({ doc: marked.replace('|', ''), selection: { anchor: pos }, extensions: [markdown()] });
  const result = slashCompletionSource(env)(new CompletionContext(state, pos, false));
  return { state, pos, result };
}

function choose(marked: string, label: string, env?: Parameters<typeof slashCompletionSource>[0]) {
  const { state, pos, result } = open(marked, env);
  const option = result?.options.find((candidate) => candidate.label === label) as Completion;
  let current = state;
  const view = {
    get state() {
      return current;
    },
    dispatch(spec: TransactionSpec) {
      current = current.update(spec).state;
    },
    focus() {},
  } as unknown as EditorView;
  (option.apply as (v: EditorView, c: Completion, from: number, to: number) => void)(view, option, result!.from, pos);
  const head = current.selection.main;
  return { text: current.doc.toString(), from: head.from, to: head.to };
}

describe('slashCompletionSource', () => {
  it('« / » seul : tout le catalogue, avec rubriques ; la plage de remplacement commence au « / »', () => {
    const { result } = open('Bonjour |/'.replace('|/', '/|'));
    expect(result?.from).toBe(8);
    expect(result?.filter).toBe(false);
    const labels = result!.options.map((o) => o.label);
    expect(labels.slice(0, 3)).toEqual(['Titre 1', 'Titre 2', 'Titre 3']);
    expect(result!.options.every((o) => o.section !== undefined)).toBe(true);
  });
  it('saisie : filtrée (accents/casse ignorés), triée par pertinence, sans rubriques', () => {
    const { result } = open('/ÉTIQ|');
    expect(result?.options.map((o) => o.label)).toEqual(['Tag']);
    const titres = open('/titre|').result;
    expect(titres?.options.slice(0, 3).map((o) => o.label)).toEqual(['Titre 1', 'Titre 2', 'Titre 3']);
    expect(titres?.options.every((o) => o.section === undefined)).toBe(true);
  });
  it('aucune correspondance → pas de popup', () => {
    expect(open('/zzzz|').result).toBeNull();
  });
  it('rien en milieu de mot, dans un bloc de code, un lien, une URL, du code en ligne ni un frontmatter', () => {
    expect(open('et/ou|').result).toBeNull();
    expect(open('```\n/ti|').result).toBeNull();
    expect(open('[lien](http://x.fr /ti|').result).toBeNull();
    expect(open('[[Ma note /ti|').result).toBeNull();
    expect(open('`code /ti|').result).toBeNull();
    expect(open('---\ntitre: a /ti|\n---\n').result).toBeNull();
    expect(open('https://exemple.fr/ti|').result).toBeNull();
  });
  it('sans onAppCommand : pas de pièce jointe/modèle/formatage ; avec : proposés', () => {
    expect(open('/pièce|').result).toBeNull();
    const withApp = open('/pièce|', () => ({ onAppCommand: () => undefined }));
    expect(withApp.result?.options.map((o) => o.label)).toEqual(['Image ou pièce jointe']);
  });
  it('choisir une commande retire le /xxx et applique (titre, date)', () => {
    expect(choose('Intro\n/ti|\nSuite', 'Titre 2')).toMatchObject({ text: 'Intro\n## \nSuite', from: 9, to: 9 });
    expect(choose('Le /dat|', 'Date du jour').text).toBe('Le 2026-12-12');
  });
  it('le bloc de code laisse le curseur à l’intérieur', () => {
    const done = choose('/code|', 'Bloc de code');
    expect(done.text).toBe('```\n\n```\n');
    expect(done.from).toBe(4);
  });
  it('une action de l’appli est rendue à l’appelant APRÈS retrait du /xxx', () => {
    const calls: string[] = [];
    const done = choose('Photo /img|', 'Image ou pièce jointe', () => ({ onAppCommand: (id) => calls.push(id) }));
    expect(calls).toEqual(['attach']);
    expect(done.text).toBe('Photo ');
  });
});

describe('slashMenuStyles', () => {
  it('suit les couleurs du thème', () => {
    const styles = slashMenuStyles({ accent: '#a', surface: '#b', border: '#c', text: '#d', textMuted: '#e' });
    expect(styles['.cm-slash-glyph']?.color).toBe('#e');
    expect(styles['.cm-tooltip-autocomplete ul li[aria-selected] .cm-slash-glyph']?.color).toBe('#a');
  });
});
