import { describe, expect, it } from 'vitest';

import { noteTagsKey } from './noteTagsKey';
import { createVaultLinkIndex } from './vaultLinkIndex';

// NotesScreen ne lit que les tags de la note ouverte (guide de l'Assistant) :
// la clé doit rester IDENTIQUE quand l'index publie pour d'autres notes,
// sinon tout l'écran Notes se redessine à chaque publication (régression
// v1.0.1 : plantage sur téléphone après la première synchro).
describe('noteTagsKey', () => {
  it('ne change pas quand une autre note est réindexée', async () => {
    const files: Record<string, string> = {
      'A.md': '---\ntags: [personnage]\n---\nTexte',
      'B.md': 'Rien',
    };
    const index = createVaultLinkIndex({ readNote: async (p) => files[p] ?? '', sliceMs: 1 });
    const tree = Object.keys(files).map((relPath) => ({ type: 'file', kind: 'markdown', name: relPath, relPath, modifiedAt: 1 })) as unknown as VaultTreeNode[];
    await index.syncTree(tree);
    await index.idle();
    const before = noteTagsKey(index.getSnapshot(), 'A.md');
    expect(before).toBe('personnage');
    let publishes = 0;
    index.subscribe(() => (publishes += 1));
    index.updateFromContent('B.md', '[[A]] #lieu');
    expect(publishes).toBeGreaterThan(0);
    expect(noteTagsKey(index.getSnapshot(), 'A.md')).toBe(before);
    index.updateFromContent('A.md', '---\ntags: [personnage, roi]\n---\nTexte');
    expect(noteTagsKey(index.getSnapshot(), 'A.md')).toBe('personnage\u0000roi');
  });

  it('chaîne vide sans note ou sans tags', () => {
    const index = createVaultLinkIndex({ readNote: async () => '' });
    expect(noteTagsKey(index.getSnapshot(), null)).toBe('');
    expect(noteTagsKey(index.getSnapshot(), 'X.md')).toBe('');
  });
});
