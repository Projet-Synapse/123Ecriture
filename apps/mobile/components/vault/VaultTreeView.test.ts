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

  it('applique les curseurs grab et grabbing sur les lignes déplaçables', () => {
    expect(hoverSource).toContain('cursor: grab;');
    expect(hoverSource).toContain('cursor: grabbing;');
    expect(source).toMatch(/rowDraggable:\s*\{[\s\S]*?cursor:\s*'grab'/);
    expect(source).toMatch(/rowDragging:\s*\{[\s\S]*?cursor:\s*'grabbing'/);
  });
});
