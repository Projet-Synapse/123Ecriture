import { describe, expect, it } from 'vitest';

import {
  collapsedPathsForExpandMode,
  normalizeCollapsedRelPaths,
  normalizeExplorerRelPath,
  resolveExplorerCollapsedPaths,
} from './explorerCollapsed';

const tree: VaultTreeNode[] = [
  {
    type: 'folder',
    relPath: 'Notes',
    name: 'Notes',
    children: [
      { type: 'note', relPath: 'Notes/a.md', name: 'a', kind: 'markdown', modifiedAt: 1 },
      {
        type: 'folder',
        relPath: 'Notes/Idées',
        name: 'Idées',
        children: [
          { type: 'note', relPath: 'Notes/Idées/b.md', name: 'b', kind: 'markdown', modifiedAt: 2 },
        ],
      },
    ],
  },
  {
    type: 'folder',
    relPath: 'Journal',
    name: 'Journal',
    children: [],
  },
];

describe('normalizeExplorerRelPath', () => {
  it('unifie les séparateurs Windows, les slashs superflus et la forme Unicode', () => {
    expect(normalizeExplorerRelPath('Notes\\Idées\\')).toBe('Notes/Idées');
    expect(normalizeExplorerRelPath('/Journal/')).toBe('Journal');
    expect(normalizeExplorerRelPath('Café'.normalize('NFD'))).toBe('Café'.normalize('NFC'));
  });
});

describe('normalizeCollapsedRelPaths', () => {
  it('ignore les entrées invalides, déduplique et normalise', () => {
    expect(
      normalizeCollapsedRelPaths(['Journal/', 'Journal', '', 'Notes\\Idées', 12, null, 'Notes/Idées']),
    ).toEqual(['Journal', 'Notes/Idées']);
  });

  it('renvoie un tableau vide pour une valeur non tableau', () => {
    expect(normalizeCollapsedRelPaths(undefined)).toEqual([]);
    expect(normalizeCollapsedRelPaths('Journal')).toEqual([]);
  });
});

describe('resolveExplorerCollapsedPaths', () => {
  it('prend les préférences du coffre quand le champ est présent, même vide', () => {
    expect(resolveExplorerCollapsedPaths([], ['Journal'])).toEqual({
      paths: [],
      source: 'preferences',
      shouldMigrate: false,
    });
    expect(resolveExplorerCollapsedPaths(['Journal/', 'Notes\\Idées'], ['Ancien'])).toEqual({
      paths: ['Journal', 'Notes/Idées'],
      source: 'preferences',
      shouldMigrate: false,
    });
  });

  it('migre depuis state.json si preferences.json n’a pas encore le champ', () => {
    expect(resolveExplorerCollapsedPaths(undefined, ['Journal', 'Archives'])).toEqual({
      paths: ['Journal', 'Archives'],
      source: 'state',
      shouldMigrate: true,
    });
  });

  it('ne migre pas un state.json vide — une lecture trop tôt ne doit pas figer []', () => {
    expect(resolveExplorerCollapsedPaths(undefined, [])).toEqual({
      paths: [],
      source: 'empty',
      shouldMigrate: false,
    });
    expect(resolveExplorerCollapsedPaths(undefined, undefined)).toEqual({
      paths: [],
      source: 'empty',
      shouldMigrate: false,
    });
  });

  it('survit à une mise à jour simulée : le champ des préférences est relu tel quel', () => {
    const beforeUpdate = ['Journal', 'Notes/Idées'];
    // Après une mise à jour, preferences.json est relu (d’autres champs
    // peuvent avoir été ajoutés par la nouvelle version) : les replis
    // restent ceux d’avant, et un state.json périmé n’écrase rien.
    const afterUpdatePrefs = { themeMode: 'dark', explorerCollapsedRelPaths: beforeUpdate };
    const resolved = resolveExplorerCollapsedPaths(afterUpdatePrefs.explorerCollapsedRelPaths, ['Périmé']);
    expect(resolved.paths).toEqual(['Journal', 'Notes/Idées']);
    expect(resolved.source).toBe('preferences');
    expect(resolved.shouldMigrate).toBe(false);
  });
});

describe('collapsedPathsForExpandMode', () => {
  it('mode all : aucun dossier replié', () => {
    expect(collapsedPathsForExpandMode('all', tree, ['Journal'], 'Notes/a.md')).toEqual(new Set());
  });

  it('mode none : tout est replié sauf les ancêtres de la note active', () => {
    expect(collapsedPathsForExpandMode('none', tree, [], 'Notes/Idées/b.md')).toEqual(new Set(['Journal']));
  });

  it('mode last : restaure les replis persistés et laisse les ancêtres de la note ouverts', () => {
    expect(collapsedPathsForExpandMode('last', tree, ['Notes', 'Journal'], 'Notes/Idées/b.md')).toEqual(
      new Set(['Journal']),
    );
  });

  it('mode last : un repli encore en mémoire ne peut pas refermer un ancêtre de la note active', () => {
    expect(
      collapsedPathsForExpandMode('last', tree, ['Journal'], 'Notes/Idées/b.md', ['Notes', 'Notes/Idées']),
    ).toEqual(new Set(['Journal']));
  });

  it('mode last sans note active : reprend exactement les chemins persistés, normalisés', () => {
    expect(collapsedPathsForExpandMode('last', tree, ['Journal/', 'Notes\\Idées'], null)).toEqual(
      new Set(['Journal', 'Notes/Idées']),
    );
  });
});
