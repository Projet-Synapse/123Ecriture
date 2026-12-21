import { describe, expect, it } from 'vitest';

import {
  canHandleExplorerClipboardShortcut,
  createCutClipboard,
  evaluatePaste,
  formatPasteMenuLabel,
  isEditableTarget,
  isPathCut,
  pruneClipboardAfterDelete,
  pruneClipboardAgainstTree,
  resolveCutSelection,
  resolvePasteDestination,
} from './clipboard';
import { buildNodeMap } from './dragDrop';

function makeNote(relPath: string): VaultNoteNode {
  const filename = relPath.split('/').pop() ?? relPath;
  const name = filename.replace(/\.[^.]+$/, '');
  return { type: 'note', relPath, name, kind: 'markdown', modifiedAt: 0 };
}

function makeFolder(relPath: string, children: VaultTreeNode[] = []): VaultFolderNode {
  const name = relPath.split('/').pop() ?? relPath;
  return { type: 'folder', relPath, name, children };
}

const sampleTree: VaultTreeNode[] = [
  makeFolder('Alpha', [
    makeFolder('Alpha/Sub', [makeNote('Alpha/Sub/deep.md')]),
    makeNote('Alpha/a1.md'),
    makeNote('Alpha/a2.md'),
  ]),
  makeFolder('Beta', [makeNote('Beta/b1.md')]),
  makeNote('root1.md'),
  makeNote('root2.md'),
];

const nodeMap = buildNodeMap(sampleTree);

describe('resolveCutSelection & createCutClipboard', () => {
  it('coupe uniquement l’élément cliqué hors sélection multiple', () => {
    expect(resolveCutSelection('Alpha/a1.md')).toEqual(['Alpha/a1.md']);
    expect(resolveCutSelection('Alpha/a1.md', new Set(['Beta/b1.md']))).toEqual(['Alpha/a1.md']);
    expect(resolveCutSelection('Alpha/a1.md', new Set(['Beta/b1.md', 'root1.md']))).toEqual(['Alpha/a1.md']);
  });

  it('coupe toute la sélection multiple si l’élément cliqué en fait partie', () => {
    const sel = new Set(['Alpha/a2.md', 'Alpha/a1.md']);
    expect(resolveCutSelection('Alpha/a1.md', sel)).toEqual(['Alpha/a1.md', 'Alpha/a2.md']);
  });

  it('élimine les descendants déjà couverts par un dossier ancêtre coupé', () => {
    const sel = new Set(['Alpha', 'Alpha/a1.md', 'Alpha/Sub/deep.md', 'Beta/b1.md']);
    expect(resolveCutSelection('Alpha', sel)).toEqual(['Alpha', 'Beta/b1.md']);
  });

  it('retourne null pour un chemin vide', () => {
    expect(createCutClipboard('')).toBeNull();
  });
});

describe('isPathCut', () => {
  it('détecte un fichier coupé, un dossier coupé et ses descendants', () => {
    const clip = createCutClipboard('Alpha');
    expect(isPathCut('Alpha', clip)).toBe(true);
    expect(isPathCut('Alpha/a1.md', clip)).toBe(true);
    expect(isPathCut('Alpha/Sub/deep.md', clip)).toBe(true);
    expect(isPathCut('Beta', clip)).toBe(false);
    expect(isPathCut('Beta/b1.md', clip)).toBe(false);
    expect(isPathCut('Alpha', null)).toBe(false);
  });
});

describe('resolvePasteDestination', () => {
  it('résout dossier → dossier, fichier → parent, null → racine', () => {
    expect(resolvePasteDestination(nodeMap.get('Beta'))).toBe('Beta');
    expect(resolvePasteDestination(nodeMap.get('Beta/b1.md'))).toBe('Beta');
    expect(resolvePasteDestination(nodeMap.get('Alpha/Sub/deep.md'))).toBe('Alpha/Sub');
    expect(resolvePasteDestination(nodeMap.get('root1.md'))).toBe('');
    expect(resolvePasteDestination(null)).toBe('');
  });
});

describe('evaluatePaste', () => {
  it('refuse si le presse-papiers est vide ou si l’élément n’existe plus', () => {
    expect(evaluatePaste(null, nodeMap.get('Beta'), nodeMap)).toEqual({
      canPaste: false,
      destinationRelPath: 'Beta',
      movableRelPaths: [],
      reason: 'empty',
    });
    expect(
      evaluatePaste({ mode: 'cut', relPaths: ['fantome.md'] }, nodeMap.get('Beta'), nodeMap),
    ).toEqual({
      canPaste: false,
      destinationRelPath: 'Beta',
      movableRelPaths: [],
      reason: 'missing',
    });
  });

  it('autorise le collage d’un fichier dans un autre dossier, sur un fichier cible ou à la racine', () => {
    const clip = createCutClipboard('Alpha/a1.md');
    expect(evaluatePaste(clip, nodeMap.get('Beta'), nodeMap)).toEqual({
      canPaste: true,
      destinationRelPath: 'Beta',
      movableRelPaths: ['Alpha/a1.md'],
    });
    expect(evaluatePaste(clip, nodeMap.get('Beta/b1.md'), nodeMap)).toEqual({
      canPaste: true,
      destinationRelPath: 'Beta',
      movableRelPaths: ['Alpha/a1.md'],
    });
    expect(evaluatePaste(clip, null, nodeMap)).toEqual({
      canPaste: true,
      destinationRelPath: '',
      movableRelPaths: ['Alpha/a1.md'],
    });
    expect(evaluatePaste(clip, nodeMap.get('root1.md'), nodeMap)).toEqual({
      canPaste: true,
      destinationRelPath: '',
      movableRelPaths: ['Alpha/a1.md'],
    });
  });

  it('refuse le collage no-op dans le même dossier parent', () => {
    const clip = createCutClipboard('Alpha/a1.md');
    expect(evaluatePaste(clip, nodeMap.get('Alpha'), nodeMap)).toEqual({
      canPaste: false,
      destinationRelPath: 'Alpha',
      movableRelPaths: [],
      reason: 'same-parent',
    });
    expect(evaluatePaste(clip, nodeMap.get('Alpha/a2.md'), nodeMap)).toEqual({
      canPaste: false,
      destinationRelPath: 'Alpha',
      movableRelPaths: [],
      reason: 'same-parent',
    });
    const rootClip = createCutClipboard('root1.md');
    expect(evaluatePaste(rootClip, null, nodeMap)).toEqual({
      canPaste: false,
      destinationRelPath: '',
      movableRelPaths: [],
      reason: 'same-parent',
    });
  });

  it('refuse de coller un dossier dans lui-même ou dans l’un de ses descendants', () => {
    const clip = createCutClipboard('Alpha');
    expect(evaluatePaste(clip, nodeMap.get('Alpha'), nodeMap)).toEqual({
      canPaste: false,
      destinationRelPath: 'Alpha',
      movableRelPaths: [],
      reason: 'self-or-descendant',
    });
    expect(evaluatePaste(clip, nodeMap.get('Alpha/Sub'), nodeMap)).toEqual({
      canPaste: false,
      destinationRelPath: 'Alpha/Sub',
      movableRelPaths: [],
      reason: 'self-or-descendant',
    });
    expect(evaluatePaste(clip, nodeMap.get('Alpha/Sub/deep.md'), nodeMap)).toEqual({
      canPaste: false,
      destinationRelPath: 'Alpha/Sub',
      movableRelPaths: [],
      reason: 'self-or-descendant',
    });
    expect(evaluatePaste(clip, nodeMap.get('Beta'), nodeMap)).toEqual({
      canPaste: true,
      destinationRelPath: 'Beta',
      movableRelPaths: ['Alpha'],
    });
  });

  it('en sélection multiple, ne retient que les éléments effectivement déplaçables', () => {
    const clip = createCutClipboard('Alpha/a1.md', new Set(['Alpha/a1.md', 'Beta/b1.md']));
    expect(evaluatePaste(clip, nodeMap.get('Beta'), nodeMap)).toEqual({
      canPaste: true,
      destinationRelPath: 'Beta',
      movableRelPaths: ['Alpha/a1.md'],
    });
  });
});

describe('formatPasteMenuLabel', () => {
  it('formate le libellé pour un élément, plusieurs éléments et la racine', () => {
    const single = evaluatePaste(createCutClipboard('Alpha/a1.md'), nodeMap.get('Beta'), nodeMap);
    expect(formatPasteMenuLabel(single, nodeMap)).toBe('Coller « a1 »');

    const singleRoot = evaluatePaste(createCutClipboard('Alpha/a1.md'), null, nodeMap);
    expect(formatPasteMenuLabel(singleRoot, nodeMap)).toBe('Coller « a1 » à la racine');

    const multi = evaluatePaste(
      createCutClipboard('Alpha/a1.md', new Set(['Alpha/a1.md', 'Alpha/a2.md'])),
      nodeMap.get('Beta'),
      nodeMap,
    );
    expect(formatPasteMenuLabel(multi, nodeMap)).toBe('Coller 2 éléments');

    const invalid = evaluatePaste(null, nodeMap.get('Beta'), nodeMap);
    expect(formatPasteMenuLabel(invalid, nodeMap)).toBeNull();
  });
});

describe('pruneClipboardAfterDelete & pruneClipboardAgainstTree', () => {
  it('retire les éléments supprimés (y compris descendants d’un dossier supprimé)', () => {
    const clip = createCutClipboard('Alpha/a1.md', new Set(['Alpha/a1.md', 'Beta/b1.md']));
    expect(pruneClipboardAfterDelete(clip, 'Alpha')).toEqual({
      mode: 'cut',
      relPaths: ['Beta/b1.md'],
    });
    expect(pruneClipboardAfterDelete(createCutClipboard('Alpha/a1.md'), 'Alpha')).toBeNull();
  });

  it('conserve la référence inchangée si tous les éléments existent encore', () => {
    const clip = createCutClipboard('Alpha/a1.md');
    expect(pruneClipboardAgainstTree(clip, nodeMap)).toBe(clip);
    expect(pruneClipboardAgainstTree({ mode: 'cut', relPaths: ['disparu.md'] }, nodeMap)).toBeNull();
  });
});

describe('isEditableTarget & canHandleExplorerClipboardShortcut', () => {
  it('bloque toujours les champs de saisie et éditeurs CodeMirror', () => {
    expect(isEditableTarget({ tagName: 'INPUT' })).toBe(true);
    expect(isEditableTarget({ tagName: 'textarea' })).toBe(true);
    expect(isEditableTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isEditableTarget({ tagName: 'DIV', closest: (s) => (s.includes('.cm-editor') ? {} : null) })).toBe(true);
    expect(isEditableTarget({ tagName: 'DIV', isContentEditable: false, closest: () => null })).toBe(false);
  });

  it('autorise les raccourcis uniquement si le focus est dans le conteneur explorateur hors champ éditable', () => {
    const row = { tagName: 'DIV', isContentEditable: false, closest: () => null };
    const renameInput = { tagName: 'INPUT' };
    const outside = { tagName: 'DIV', isContentEditable: false, closest: () => null };
    const container = { contains: (n: unknown) => n === row || n === renameInput };

    expect(canHandleExplorerClipboardShortcut(row, container)).toBe(true);
    expect(canHandleExplorerClipboardShortcut(renameInput, container)).toBe(false);
    expect(canHandleExplorerClipboardShortcut(outside, container)).toBe(false);
    expect(canHandleExplorerClipboardShortcut(null, container)).toBe(false);
  });
});
