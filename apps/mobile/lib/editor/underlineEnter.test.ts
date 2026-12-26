import { describe, expect, it } from 'vitest';

import { insertNewlineContinueMarkup, markdown } from '@codemirror/lang-markdown';
import { EditorState } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';

// Régression : deux copies de @lezer/common (1.5.2 via @lezer/markdown,
// 1.5.3 ailleurs) faisaient planter l'analyse de l'arbre autour des balises
// HTML `<u>…</u>`. La commande Entrée de Markdown levait alors une
// exception : le saut de ligne n'était pas enregistré (il disparaissait au
// clic suivant), et une liste ou une citation ne continuait pas.
function pressEnterAtEndOfFirstLine(doc: string): string | null {
  const state = EditorState.create({
    doc,
    selection: { anchor: doc.indexOf('\n') === -1 ? doc.length : doc.indexOf('\n') },
    extensions: [markdown()],
  });
  let next: EditorState | null = null;
  const handled = insertNewlineContinueMarkup({
    state,
    dispatch: (tr) => {
      next = tr.state;
    },
  });
  return handled && next ? (next as EditorState).doc.toString() : null;
}

describe('Entrée après un passage souligné <u>…</u>', () => {
  it("l'arbre syntaxique se parcourt sans erreur autour des balises HTML", () => {
    for (const doc of ['Phrase <u>soulignée</u>\nDeuxième', '- <u>souligné</u>\n- barré', '<u>début</u> suite']) {
      const state = EditorState.create({ doc, extensions: [markdown()] });
      const tree = syntaxTree(state);
      for (let pos = 0; pos <= doc.length; pos += 1) {
        for (const side of [-1, 1] as const) expect(() => tree.resolveInner(pos, side)).not.toThrow();
      }
    }
  });

  it('ne lève pas d erreur en fin de paragraphe souligné (Entrée par défaut prend le relais)', () => {
    expect(pressEnterAtEndOfFirstLine('<u>paragraphe</u>\nsuite')).toBeNull();
    expect(pressEnterAtEndOfFirstLine('Mot <u>abc</u>\nsuite')).toBeNull();
  });

  it('continue la liste et la citation quand la ligne finit par </u>', () => {
    expect(pressEnterAtEndOfFirstLine('- <u>souligné</u>\n- barré')).toBe('- <u>souligné</u>\n- \n- barré');
    expect(pressEnterAtEndOfFirstLine('1. <u>num</u>\n2. deux')).toBe('1. <u>num</u>\n2. \n3. deux');
    expect(pressEnterAtEndOfFirstLine('> <u>cit</u>\n> suite')).toBe('> <u>cit</u>\n> \n> suite');
  });

  it('garde le comportement des autres mises en forme', () => {
    expect(pressEnterAtEndOfFirstLine('- **gras**\n- barré')).toBe('- **gras**\n- \n- barré');
    expect(pressEnterAtEndOfFirstLine('- ~~barré~~\n- autre')).toBe('- ~~barré~~\n- \n- autre');
  });
});
