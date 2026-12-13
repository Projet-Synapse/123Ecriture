import { describe, expect, it } from 'vitest';

import { applyPathSuggestion, collectFolders, pathQueryAt, suggestPaths } from './pathSuggestions';

const paths = ['Personnages/Aélis.md', 'Personnages/Héros/Naïa.md', 'Personnages/Héros/Orée.md', 'Lieux & Cités/Cité-d’Or.md', 'Racine.md', 'Été/Plage.md'];

describe('suggestions de chemins (groupes path:)', () => {
  it('compte les notes par dossier, sous-dossiers compris', () => {
    const f = collectFolders(paths);
    expect(f.find((x) => x.path === 'Personnages')).toEqual({ path: 'Personnages', count: 3, depth: 1 });
    expect(f.find((x) => x.path === 'Personnages/Héros')?.count).toBe(2);
    expect(f.some((x) => x.path === '')).toBe(false);
  });

  it('détecte path: en fin de requête, avec ou sans début de chemin', () => {
    expect(pathQueryAt('path:')).toEqual({ start: 0, partial: '' });
    expect(pathQueryAt('tag:perso path:Per')).toEqual({ start: 10, partial: 'Per' });
    expect(pathQueryAt('path:"Lieux & ')).toEqual({ start: 0, partial: 'Lieux & ' });
    expect(pathQueryAt('path:"Lieux" tag:x')).toBeNull();
    expect(pathQueryAt('tag:perso')).toBeNull();
  });

  it('filtre sans accents ni casse, trie par notes puis profondeur', () => {
    const f = collectFolders(paths);
    expect(suggestPaths(f, '').map((x) => x.path)).toEqual(['Personnages', 'Personnages/Héros', 'Été', 'Lieux & Cités']);
    expect(suggestPaths(f, 'HEROS').map((x) => x.path)).toEqual(['Personnages/Héros']);
    expect(suggestPaths(f, 'ete').map((x) => x.path)).toEqual(['Été']);
    expect(suggestPaths(f, 'cite').map((x) => x.path)).toEqual(['Lieux & Cités']);
  });

  it('écrit path:"…" avec guillemets si besoin, en gardant le reste', () => {
    expect(applyPathSuggestion('path:', 'Personnages')).toBe('path:Personnages');
    expect(applyPathSuggestion('tag:x path:lie', 'Lieux & Cités')).toBe('tag:x path:"Lieux & Cités"');
    expect(applyPathSuggestion('-path:"Li', 'Lieux & Cités')).toBe('-path:"Lieux & Cités"');
    expect(applyPathSuggestion('tag:x', 'Été')).toBe('tag:x path:Été');
  });
});
