import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

// Garde-fou de régression (appui long sans effet dans les dossiers,
// Android) : chaque appel récursif de l'arbre reçoit TOUTES les props via
// `childProps`, dont onNodeLongPress. Test de source : le composant RN ne
// se monte pas sous vitest (pas de moteur React Native).
const source = readFileSync(join(__dirname, 'VaultTreeView.tsx'), 'utf8');

describe('VaultTreeView — sous-arbres', () => {
  it('chaque appel récursif transmet childProps', () => {
    const calls = (source.match(/<VaultTreeViewImpl[^>]*\/>/g) ?? []).filter(
      // La racine (VaultTreeViewRoot) transmet `{...props}` ; seuls les
      // appels RÉCURSIFS doivent passer par childProps.
      (call) => !call.includes('{...props}'),
    );
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call).toContain('{...childProps}');
  });

  it('childProps contient le maintien de doigt (menu contextuel)', () => {
    const block = /const childProps[^=]*= \{([\s\S]*?)\};/.exec(source)?.[1] ?? '';
    expect(block).toMatch(/\bonNodeLongPress\b/);
    expect(source).toMatch(/onLongPress=\{onNodeLongPress \? \(\) => onNodeLongPress\(node\) : undefined\}/);
  });
});

describe('VaultTreeView & ExplorerHoverHost — point 6 (survol et curseurs)', () => {
  const hoverSource = readFileSync(join(__dirname, 'ExplorerHoverHost.tsx'), 'utf8');

  it('transmet isDragging à ExplorerHoverHost depuis VaultTreeViewRoot', () => {
    expect(source).toMatch(/<ExplorerHoverHost[^>]*isDragging=\{Boolean\(props\.draggingRelPath\)\}/);
  });

  it('masque la bulle dès dragstart et la bloque jusqu’à dragend/drop', () => {
    expect(hoverSource).toContain("'dragstart'");
    expect(hoverSource).toContain("'dragend'");
    expect(hoverSource).toContain("'drop'");
    expect(hoverSource).toMatch(/if \(isDraggingRef\.current \|\| domDraggingRef\.current\) return;/);
  });

  it('n’affiche jamais le curseur grab au repos et réserve grabbing au déplacement réel', () => {
    expect(hoverSource).not.toContain('cursor: grab;');
    expect(hoverSource).not.toContain(':active');
    expect(hoverSource).toContain('cursor: pointer;');
    expect(hoverSource).toMatch(/\[data-explorer-dragging="1"\][\s\S]*cursor: grabbing/);
    expect(source).not.toContain("cursor: 'grab'");
    expect(source).toMatch(/resolveExplorerRowCursor/);
    expect(source).toMatch(/rowDragging:\s*\{[\s\S]*?cursor:\s*'grabbing'/);
  });

  it('écarte fluidement les voisins via SiblingDropSlot animé (sans régression du dépôt inside)', () => {
    expect(hoverSource).toContain('[data-drop-slot]');
    expect(hoverSource).toContain('transition: height');
    expect(source).toContain('SiblingDropSlot');
    expect(source).toContain('resolveSiblingDropSlot');
    expect(source).toContain('dropRelpath');
  });
});

describe('AiSection — retrait des demandes d’écriture en attente', () => {
  const aiSectionSource = readFileSync(join(__dirname, '../settings/AiSection.tsx'), 'utf8');

  it('ne contient plus le bloc Demandes d’écriture en attente ni usePendingWrites', () => {
    expect(aiSectionSource).not.toContain('Demandes d’écriture en attente');
    expect(aiSectionSource).not.toContain('usePendingWrites');
    expect(aiSectionSource).not.toContain('Aucune modification en attente');
  });
});
