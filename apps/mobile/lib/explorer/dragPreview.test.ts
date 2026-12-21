import { describe, expect, it } from 'vitest';

import { buildNodeMap } from './dragDrop';
import {
  DRAG_PREVIEW_MARGIN_PX,
  DRAG_PREVIEW_OFFSET_X,
  DRAG_PREVIEW_OFFSET_Y,
  computeDragPreviewPosition,
  formatDragPreviewLabel,
  formatDragPreviewTarget,
} from './dragPreview';

function makeNote(relPath: string): VaultNoteNode {
  const filename = relPath.split('/').pop() ?? relPath;
  const name = filename.replace(/\.[^.]+$/, '');
  return { type: 'note', relPath, name, kind: 'markdown', modifiedAt: 0 };
}

function makeFolder(relPath: string, children: VaultTreeNode[] = []): VaultFolderNode {
  const name = relPath.split('/').pop() ?? relPath;
  return { type: 'folder', relPath, name, children };
}

const nodeMap = buildNodeMap([
  makeFolder('Chapitres', [makeNote('Chapitres/Acte1.md')]),
  makeNote('README'),
]);

describe('computeDragPreviewPosition', () => {
  it('décale la pilule par rapport au curseur dans une fenêtre normale', () => {
    expect(
      computeDragPreviewPosition({
        clientX: 100,
        clientY: 200,
        viewportWidth: 1200,
        viewportHeight: 800,
        previewWidth: 160,
        previewHeight: 32,
      }),
    ).toEqual({
      x: 100 + DRAG_PREVIEW_OFFSET_X,
      y: 200 + DRAG_PREVIEW_OFFSET_Y,
    });
  });

  it('borne la pilule aux marges de la fenêtre près des bords', () => {
    expect(
      computeDragPreviewPosition({
        clientX: 1190,
        clientY: 795,
        viewportWidth: 1200,
        viewportHeight: 800,
        previewWidth: 160,
        previewHeight: 32,
      }),
    ).toEqual({
      x: 1200 - 160 - DRAG_PREVIEW_MARGIN_PX,
      y: 800 - 32 - DRAG_PREVIEW_MARGIN_PX,
    });

    expect(
      computeDragPreviewPosition({
        clientX: -50,
        clientY: -30,
        viewportWidth: 1200,
        viewportHeight: 800,
        previewWidth: 160,
        previewHeight: 32,
      }),
    ).toEqual({
      x: DRAG_PREVIEW_MARGIN_PX,
      y: DRAG_PREVIEW_MARGIN_PX,
    });
  });
});

describe('formatDragPreviewTarget', () => {
  it('retourne le nom du dossier ou Racine pour inside, et null sinon', () => {
    expect(formatDragPreviewTarget({ relPath: 'Chapitres', edge: 'inside' }, nodeMap)).toBe('Chapitres');
    expect(formatDragPreviewTarget({ relPath: '', edge: 'inside' }, nodeMap)).toBe('Racine');
    expect(formatDragPreviewTarget({ relPath: 'Chapitres', edge: 'above' }, nodeMap)).toBeNull();
    expect(formatDragPreviewTarget({ relPath: 'Chapitres', edge: 'below' }, nodeMap)).toBeNull();
    expect(formatDragPreviewTarget(null, nodeMap)).toBeNull();
    expect(formatDragPreviewTarget({ relPath: 'Inconnu', edge: 'inside' }, nodeMap)).toBeNull();
  });
});

describe('formatDragPreviewLabel', () => {
  it('sépare correctement le nom et l’extension des notes et dossiers', () => {
    expect(formatDragPreviewLabel(nodeMap.get('Chapitres')!)).toEqual({
      name: 'Chapitres',
      extension: '',
      isFolder: true,
    });
    expect(formatDragPreviewLabel(nodeMap.get('Chapitres/Acte1.md')!)).toEqual({
      name: 'Acte1',
      extension: '.md',
      isFolder: false,
    });
    expect(formatDragPreviewLabel(nodeMap.get('README')!)).toEqual({
      name: 'README',
      extension: '',
      isFolder: false,
    });
  });
});
