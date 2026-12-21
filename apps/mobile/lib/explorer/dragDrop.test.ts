import { describe, expect, it } from 'vitest';

import {
  AUTO_SCROLL_EDGE_PX,
  AUTO_SCROLL_MAX_SPEED_PX,
  applyOptimisticMove,
  applyOptimisticReorder,
  buildNodeMap,
  computeAutoScrollDelta,
  computeMovedRelPath,
  isSameDragInsertion,
  resolveDragInsertion,
  rewriteNodePaths,
} from './dragDrop';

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

describe('buildNodeMap', () => {
  it('indexe tous les dossiers et notes en profondeur pour un accès O(1)', () => {
    expect(nodeMap.size).toBe(9);
    expect(nodeMap.get('Alpha')?.type).toBe('folder');
    expect(nodeMap.get('Alpha/Sub')?.type).toBe('folder');
    expect(nodeMap.get('Alpha/Sub/deep.md')?.type).toBe('note');
    expect(nodeMap.get('Beta/b1.md')?.type).toBe('note');
    expect(nodeMap.get('root1.md')?.type).toBe('note');
    expect(nodeMap.get('inexistant.md')).toBeUndefined();
  });
});

describe('isSameDragInsertion', () => {
  it('compare structurellement deux cibles d’insertion', () => {
    expect(isSameDragInsertion(null, null)).toBe(true);
    expect(isSameDragInsertion(undefined, null)).toBe(true);
    expect(isSameDragInsertion({ relPath: 'Alpha', edge: 'inside' }, null)).toBe(false);
    expect(
      isSameDragInsertion(
        { relPath: 'Alpha', edge: 'inside' },
        { relPath: 'Alpha', edge: 'inside' },
      ),
    ).toBe(true);
    expect(
      isSameDragInsertion(
        { relPath: 'Alpha', edge: 'inside' },
        { relPath: 'Alpha', edge: 'above' },
      ),
    ).toBe(false);
    expect(
      isSameDragInsertion(
        { relPath: 'Alpha', edge: 'inside' },
        { relPath: 'Beta', edge: 'inside' },
      ),
    ).toBe(false);
  });
});

describe('resolveDragInsertion', () => {
  it('cible inside sur 100 % de la hauteur d’un dossier non-frère', () => {
    for (const y of [0, 2, 16, 30, 32]) {
      expect(
        resolveDragInsertion({
          draggedRelPath: 'Alpha/a1.md',
          hoveredRelPath: 'Beta',
          relativeY: y,
          rowHeight: 32,
          nodeMap,
        }),
      ).toEqual({ relPath: 'Beta', edge: 'inside' });
    }
  });

  it('applique les zones 25 % / 50 % / 25 % sur un dossier frère', () => {
    // < 25 % (8 px sur 32 px) → above
    expect(
      resolveDragInsertion({
        draggedRelPath: 'root1.md',
        hoveredRelPath: 'Beta',
        relativeY: 7,
        rowHeight: 32,
        nodeMap,
      }),
    ).toEqual({ relPath: 'Beta', edge: 'above' });

    // 25 %..75 % (8 px..24 px sur 32 px) → inside
    for (const y of [8, 16, 24]) {
      expect(
        resolveDragInsertion({
          draggedRelPath: 'root1.md',
          hoveredRelPath: 'Beta',
          relativeY: y,
          rowHeight: 32,
          nodeMap,
        }),
      ).toEqual({ relPath: 'Beta', edge: 'inside' });
    }

    // > 75 % (25 px sur 32 px) → below
    expect(
      resolveDragInsertion({
        draggedRelPath: 'root1.md',
        hoveredRelPath: 'Beta',
        relativeY: 25,
        rowHeight: 32,
        nodeMap,
      }),
    ).toEqual({ relPath: 'Beta', edge: 'below' });
  });

  it('cible le dossier parent en inside quand on survole un fichier d’un autre dossier', () => {
    expect(
      resolveDragInsertion({
        draggedRelPath: 'Alpha/a1.md',
        hoveredRelPath: 'Beta/b1.md',
        relativeY: 4,
        rowHeight: 32,
        nodeMap,
      }),
    ).toEqual({ relPath: 'Beta', edge: 'inside' });

    expect(
      resolveDragInsertion({
        draggedRelPath: 'root1.md',
        hoveredRelPath: 'Alpha/Sub/deep.md',
        relativeY: 28,
        rowHeight: 32,
        nodeMap,
      }),
    ).toEqual({ relPath: 'Alpha/Sub', edge: 'inside' });
  });

  it('cible la racine ("") quand un fichier de sous-dossier survole un fichier racine', () => {
    expect(
      resolveDragInsertion({
        draggedRelPath: 'Alpha/a1.md',
        hoveredRelPath: 'root1.md',
        relativeY: 16,
        rowHeight: 32,
        nodeMap,
      }),
    ).toEqual({ relPath: '', edge: 'inside' });
  });

  it('réordonne en above/below quand on survole un fichier frère', () => {
    expect(
      resolveDragInsertion({
        draggedRelPath: 'Alpha/a1.md',
        hoveredRelPath: 'Alpha/a2.md',
        relativeY: 10,
        rowHeight: 32,
        nodeMap,
      }),
    ).toEqual({ relPath: 'Alpha/a2.md', edge: 'above' });

    expect(
      resolveDragInsertion({
        draggedRelPath: 'Alpha/a1.md',
        hoveredRelPath: 'Alpha/a2.md',
        relativeY: 20,
        rowHeight: 32,
        nodeMap,
      }),
    ).toEqual({ relPath: 'Alpha/a2.md', edge: 'below' });
  });

  it('interdit de déposer un dossier dans lui-même ou l’un de ses descendants', () => {
    // Dossier sur lui-même
    expect(
      resolveDragInsertion({
        draggedRelPath: 'Alpha',
        hoveredRelPath: 'Alpha',
        relativeY: 16,
        rowHeight: 32,
        nodeMap,
      }),
    ).toBeNull();

    // Dossier sur un sous-dossier descendant
    expect(
      resolveDragInsertion({
        draggedRelPath: 'Alpha',
        hoveredRelPath: 'Alpha/Sub',
        relativeY: 16,
        rowHeight: 32,
        nodeMap,
      }),
    ).toBeNull();

    // Dossier sur un fichier descendant (direct ou profond)
    expect(
      resolveDragInsertion({
        draggedRelPath: 'Alpha',
        hoveredRelPath: 'Alpha/a1.md',
        relativeY: 16,
        rowHeight: 32,
        nodeMap,
      }),
    ).toBeNull();

    expect(
      resolveDragInsertion({
        draggedRelPath: 'Alpha',
        hoveredRelPath: 'Alpha/Sub/deep.md',
        relativeY: 16,
        rowHeight: 32,
        nodeMap,
      }),
    ).toBeNull();
  });

  it('évite un dépôt no-op d’un fichier sur son propre dossier parent', () => {
    expect(
      resolveDragInsertion({
        draggedRelPath: 'Alpha/a1.md',
        hoveredRelPath: 'Alpha',
        relativeY: 16,
        rowHeight: 32,
        nodeMap,
      }),
    ).toBeNull();
  });
});

describe('computeAutoScrollDelta', () => {
  it('retourne 0 dans la zone morte centrale', () => {
    expect(
      computeAutoScrollDelta({
        clientY: 200,
        containerTop: 100,
        containerBottom: 500,
      }),
    ).toBe(0);

    // Exactement à la frontière de 40 px
    expect(
      computeAutoScrollDelta({
        clientY: 100 + AUTO_SCROLL_EDGE_PX,
        containerTop: 100,
        containerBottom: 500,
      }),
    ).toBe(0);
    expect(
      computeAutoScrollDelta({
        clientY: 500 - AUTO_SCROLL_EDGE_PX,
        containerTop: 100,
        containerBottom: 500,
      }),
    ).toBe(0);
  });

  it('scroll vers le haut (négatif) proportionnellement près du bord haut', () => {
    const nearEdge = computeAutoScrollDelta({
      clientY: 100,
      containerTop: 100,
      containerBottom: 500,
    });
    const midEdge = computeAutoScrollDelta({
      clientY: 120,
      containerTop: 100,
      containerBottom: 500,
    });
    expect(nearEdge).toBe(-AUTO_SCROLL_MAX_SPEED_PX);
    expect(midEdge).toBeLessThan(0);
    expect(midEdge).toBeGreaterThan(nearEdge);
  });

  it('scroll vers le bas (positif) proportionnellement près du bord bas', () => {
    const nearEdge = computeAutoScrollDelta({
      clientY: 500,
      containerTop: 100,
      containerBottom: 500,
    });
    const midEdge = computeAutoScrollDelta({
      clientY: 480,
      containerTop: 100,
      containerBottom: 500,
    });
    expect(nearEdge).toBe(AUTO_SCROLL_MAX_SPEED_PX);
    expect(midEdge).toBeGreaterThan(0);
    expect(midEdge).toBeLessThan(nearEdge);
  });
});

describe('computeMovedRelPath & rewriteNodePaths', () => {
  it('calcule le chemin cible vers un dossier ou la racine', () => {
    expect(computeMovedRelPath('Alpha/a1.md', 'Beta')).toBe('Beta/a1.md');
    expect(computeMovedRelPath('Alpha/a1.md', '')).toBe('a1.md');
    expect(computeMovedRelPath('Alpha/a1.md', undefined)).toBe('a1.md');
    expect(computeMovedRelPath('root1.md', 'Alpha/Sub/')).toBe('Alpha/Sub/root1.md');
  });

  it('réécrit récursivement les préfixes de chemin d’un dossier et de ses descendants', () => {
    const folder = makeFolder('Alpha', [
      makeFolder('Alpha/Sub', [makeNote('Alpha/Sub/deep.md')]),
      makeNote('Alpha/a1.md'),
    ]);
    const rewritten = rewriteNodePaths(folder, 'Beta/Alpha') as VaultFolderNode;
    expect(rewritten.relPath).toBe('Beta/Alpha');
    expect(rewritten.children[0].relPath).toBe('Beta/Alpha/Sub');
    expect((rewritten.children[0] as VaultFolderNode).children[0].relPath).toBe('Beta/Alpha/Sub/deep.md');
    expect(rewritten.children[1].relPath).toBe('Beta/Alpha/a1.md');
    // Immutabilité : le nœud d'origine n'est pas muté
    expect(folder.relPath).toBe('Alpha');
    expect((folder.children[0] as VaultFolderNode).children[0].relPath).toBe('Alpha/Sub/deep.md');
  });
});

describe('applyOptimisticMove', () => {
  it('déplace un fichier vers un autre dossier sans muter l’arbre d’origine (rollback sûr)', () => {
    const beforeSnapshot = structuredClone(sampleTree);
    const result = applyOptimisticMove(sampleTree, 'root1.md', 'Beta');
    expect(result).not.toBeNull();
    expect(result!.movedRelPath).toBe('Beta/root1.md');

    const map = buildNodeMap(result!.tree);
    expect(map.has('root1.md')).toBe(false);
    expect(map.get('Beta/root1.md')?.type).toBe('note');
    expect((map.get('Beta') as VaultFolderNode).children.map((c) => c.relPath)).toEqual([
      'Beta/b1.md',
      'Beta/root1.md',
    ]);
    // L'arbre d'origine reste intact pour permettre un rollback immédiat en cas d'erreur disque
    expect(sampleTree).toEqual(beforeSnapshot);
  });

  it('déplace un fichier d’un sous-dossier vers la racine', () => {
    const result = applyOptimisticMove(sampleTree, 'Alpha/a1.md', undefined);
    expect(result).not.toBeNull();
    expect(result!.movedRelPath).toBe('a1.md');
    const map = buildNodeMap(result!.tree);
    expect(map.has('Alpha/a1.md')).toBe(false);
    expect(map.get('a1.md')?.type).toBe('note');
    expect(result!.tree.map((n) => n.relPath)).toEqual(['Alpha', 'Beta', 'a1.md', 'root1.md', 'root2.md']);
  });

  it('déplace un dossier avec tous ses descendants dans un autre dossier', () => {
    const result = applyOptimisticMove(sampleTree, 'Alpha/Sub', 'Beta');
    expect(result).not.toBeNull();
    expect(result!.movedRelPath).toBe('Beta/Sub');
    const map = buildNodeMap(result!.tree);
    expect(map.has('Alpha/Sub')).toBe(false);
    expect(map.has('Alpha/Sub/deep.md')).toBe(false);
    expect(map.get('Beta/Sub')?.type).toBe('folder');
    expect(map.get('Beta/Sub/deep.md')?.type).toBe('note');
    // Les dossiers s'insèrent avant les notes dans le dossier destination
    expect((map.get('Beta') as VaultFolderNode).children.map((c) => c.relPath)).toEqual([
      'Beta/Sub',
      'Beta/b1.md',
    ]);
  });

  it('retourne null si même dossier parent, cible inexistante, cible non-dossier ou descendant', () => {
    expect(applyOptimisticMove(sampleTree, 'Alpha/a1.md', 'Alpha')).toBeNull();
    expect(applyOptimisticMove(sampleTree, 'root1.md', '')).toBeNull();
    expect(applyOptimisticMove(sampleTree, 'Alpha/a1.md', 'Inexistant')).toBeNull();
    expect(applyOptimisticMove(sampleTree, 'Alpha/a1.md', 'root1.md')).toBeNull();
    expect(applyOptimisticMove(sampleTree, 'Alpha', 'Alpha')).toBeNull();
    expect(applyOptimisticMove(sampleTree, 'Alpha', 'Alpha/Sub')).toBeNull();
    expect(applyOptimisticMove(sampleTree, 'Inexistant.md', 'Beta')).toBeNull();
  });

  it('retourne null en cas de collision de nom à destination (casse / NFC)', () => {
    const treeWithCollision: VaultTreeNode[] = [
      makeFolder('Alpha', [makeNote('Alpha/Note.md')]),
      makeFolder('Beta', [makeNote('Beta/note.md')]),
    ];
    expect(applyOptimisticMove(treeWithCollision, 'Alpha/Note.md', 'Beta')).toBeNull();
  });
});

describe('applyOptimisticReorder', () => {
  it('réordonne les éléments à la racine sans muter l’arbre d’origine', () => {
    const next = applyOptimisticReorder(sampleTree, undefined, ['Beta', 'Alpha', 'root2', 'root1']);
    expect(next).not.toBeNull();
    expect(next!.map((n) => n.name)).toEqual(['Beta', 'Alpha', 'root2', 'root1']);
    expect(sampleTree.map((n) => n.name)).toEqual(['Alpha', 'Beta', 'root1', 'root2']);
  });

  it('réordonne les enfants d’un sous-dossier', () => {
    const next = applyOptimisticReorder(sampleTree, 'Alpha', ['a2', 'a1', 'Sub']);
    expect(next).not.toBeNull();
    const alpha = buildNodeMap(next!).get('Alpha') as VaultFolderNode;
    expect(alpha.children.map((n) => n.name)).toEqual(['a2', 'a1', 'Sub']);
  });

  it('retourne null si l’ordre est inchangé ou si le dossier parent n’existe pas', () => {
    expect(applyOptimisticReorder(sampleTree, undefined, ['Alpha', 'Beta', 'root1', 'root2'])).toBeNull();
    expect(applyOptimisticReorder(sampleTree, 'Inexistant', ['a', 'b'])).toBeNull();
  });
});
