import { Fragment, memo, type ComponentProps, type ComponentType } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import type { Theme } from '../../theme';
import { buildExplorerColors, type ExplorerColors } from '../../lib/theme/explorerColors';
import { ChevronIcon, FolderOpenIcon, FolderClosedIcon, NoteIconByKind } from './FileIcons';
import { ExplorerHoverHost } from './ExplorerHoverHost';
import { TREE_ICON_SIZE } from '../../lib/ui/iconBox';
import { isAiLocked, isDirectlyLocked } from '../../lib/ai/aiLock';
import { findNodeByPath } from '../../lib/notes/vaultTree';
import {
  computeSiblingSlotGapPx,
  isSameDragInsertion,
  resolveExplorerRowCursor,
  resolveSiblingDropSlot,
  type DragInsertion,
} from '../../lib/explorer/dragDrop';
import { isPathCut, type ExplorerClipboard } from '../../lib/explorer/clipboard';

// ✒️ 123ECRITURE — components/vault/VaultTreeView.tsx — l'arborescence du coffre
//////////////////////////////////////////////////////////////////////////////
//
// Rendu récursif de l'arborescence du vault (dossiers + notes) : une ligne
// par nœud — chevron de repli, icône vectorielle, nom + extension — avec
// recursion sur les enfants d'un dossier. Composant purement
// présentationnel : toutes les données (arbre, sélection en cours,
// dossiers repliés, état de renommage) et les actions vivent dans
// NotesScreen — ce fichier ne fait qu'afficher et relayer les événements.
//
// Invariants du fichier :
//   • Le clic droit n'est PAS géré ici : chaque ligne porte juste un
//     `dataSet={{ relpath: ... }}` (converti en attribut data-relpath par
//     react-native-web) et c'est NotesScreen qui écoute un SEUL événement
//     "contextmenu" délégué sur tout le conteneur puis retrouve la ligne
//     visée via cet attribut — un seul écouteur est bien plus robuste que
//     des handlers par ligne.
//   • Le repli/dépli d'un dossier passe EXCLUSIVEMENT par le chevron ;
//     le clic sur le corps du dossier ouvre l'APERÇU de son contenu.
//   • Le composant et chaque ligne sont mémoïsés avec un comparateur qui
//     ignore volontairement les props fonctions : chacune ferme sur un état
//     couvert par une prop comparée, donc un handler périmé ne peut pas
//     survivre à un changement visible de l'arbre.
//   • Icônes VECTORIELLES (react-native-svg) : dossier ouvert ou fermé
//     selon l'état de repli, chevron, type de fichier différencié par
//     couleur et par kind.
//   • Les dossiers de premier niveau sont des CONTENEURS bordés ; tout ce
//     qui est imbriqué reste une ligne continue sous des rails
//     d'arborescence (un trait par ancêtre).
//
// SOMMAIRE :
//   1. DraggablePressable — l'échappatoire de typage pour `draggable`
//   2. Le rendu récursif de l'arborescence (props, ligne mémoïsée par nœud)
//   3. Les styles
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. DraggablePressable — l'échappatoire de typage pour `draggable` ///////////////

export const DraggablePressable = Pressable as unknown as ComponentType<
  ComponentProps<typeof Pressable> & { draggable?: boolean }
>;

type DropSlotViewProps = ComponentProps<typeof View> & {
  dataSet?: { dropSlot?: string; dropRelpath?: string; dropEdge?: string };
};
const DropSlotView = View as unknown as ComponentType<DropSlotViewProps>;

//////// 2. Le rendu récursif de l'arborescence //////////////////////////////////////////

export type RenameState = {
  relPath: string;
  value: string;
  onChangeValue: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
};

// Extension à afficher pour un nœud note — le `name` du VaultTreeNode est
// SANS extension (voir walkTree côté desktop qui la retire), on la reconstruit
// depuis le relPath (le nom de fichier réel avec extension).
function extensionOf(node: VaultNoteNode): string {
  const nom = node.relPath.split('/').pop() ?? '';
  const dot = nom.lastIndexOf('.');
  return dot > 0 ? nom.slice(dot) : '';
}

type Props = {
  nodes: VaultTreeNode[];
  depth?: number;
  theme: Theme;
  activeRelPath?: string;
  // Dossier dont l'APERÇU est affiché dans l'éditeur — teinté comme une
  // note active.
  activeFolderRelPath?: string | null;
  collapsedPaths: Set<string>;
  onToggleCollapse: (relPath: string) => void;
  // Clic sur un DOSSIER (pas le chevron) : ouvrir l'aperçu de son contenu.
  onOpenFolder: (node: VaultFolderNode) => void;
  // Reçoit aussi les touches de modification (Ctrl/Cmd/Shift) du clic —
  // voir NotesScreen.tsx, `handleRowPress` : Ctrl/Cmd bascule la ligne dans la
  // multi-sélection SANS ouvrir la note, Shift étend la sélection depuis
  // le dernier élément cliqué, un clic simple ouvre normalement.
  onOpenNote: (node: VaultNoteNode, modifiers: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => void;
  rename: RenameState | null;
  selectedRelPaths?: Set<string>;
  cutClipboard?: ExplorerClipboard | null;
  draggingRelPath?: string | null;
  dragOverInsertion?: DragInsertion | null;
  dragEnabled?: boolean;
  /** Nœud en cours de glissement (résolu une fois à la racine pour l'aperçu dans l'interstice). */
  draggingNode?: VaultTreeNode | null;
  // Maintien de doigt (natif) — l'équivalent tactile du clic droit desktop
  // (menu contextuel, voir NotesScreen.showContextMenuFor).
  onNodeLongPress?: (node: VaultTreeNode) => void;
  // Verrouillage IA (lib/ai/aiLock.ts) : cadenas plein si verrouillé
  // directement, estompé si hérité d'un dossier parent.
  aiLockedPaths?: readonly string[];
};

type RowProps = {
  node: VaultTreeNode;
  depth: number;
  theme: Theme;
  ex: ExplorerColors;
  isActiveNote: boolean;
  isFolderActive: boolean;
  isCollapsed: boolean;
  isDragging: boolean;
  isTreeDragging: boolean;
  isDropInsideTarget: boolean;
  isSelected: boolean;
  isCut: boolean;
  lockDirect: boolean;
  lockInherited: boolean;
  isRenaming: boolean;
  rename: RenameState | null;
  dragEnabled: boolean;
  onToggleCollapse: (relPath: string) => void;
  onOpenFolder: (node: VaultFolderNode) => void;
  onOpenNote: (node: VaultNoteNode, modifiers: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => void;
  onNodeLongPress?: (node: VaultTreeNode) => void;
};

function vaultTreeRowPropsAreEqual(prev: RowProps, next: RowProps): boolean {
  return (
    prev.node === next.node &&
    prev.depth === next.depth &&
    prev.theme === next.theme &&
    prev.isActiveNote === next.isActiveNote &&
    prev.isFolderActive === next.isFolderActive &&
    prev.isCollapsed === next.isCollapsed &&
    prev.isDragging === next.isDragging &&
    prev.isTreeDragging === next.isTreeDragging &&
    prev.isDropInsideTarget === next.isDropInsideTarget &&
    prev.isSelected === next.isSelected &&
    prev.isCut === next.isCut &&
    prev.lockDirect === next.lockDirect &&
    prev.lockInherited === next.lockInherited &&
    prev.dragEnabled === next.dragEnabled &&
    prev.isRenaming === next.isRenaming &&
    (!next.isRenaming || prev.rename?.value === next.rename?.value) &&
    Boolean(prev.onNodeLongPress) === Boolean(next.onNodeLongPress)
  );
}

const VaultTreeRow = memo(function VaultTreeRowImpl({
  node,
  depth,
  theme,
  ex,
  isActiveNote,
  isFolderActive,
  isCollapsed,
  isDragging,
  isTreeDragging,
  isDropInsideTarget,
  isSelected,
  isCut,
  lockDirect,
  lockInherited,
  isRenaming,
  rename,
  dragEnabled,
  onToggleCollapse,
  onOpenFolder,
  onOpenNote,
  onNodeLongPress,
}: RowProps) {
  const isFolder = node.type === 'folder';
  return (
    <DraggablePressable
      onLongPress={onNodeLongPress ? () => onNodeLongPress(node) : undefined}
      onPress={(event) => {
        const native = event.nativeEvent as unknown as {
          ctrlKey?: boolean;
          metaKey?: boolean;
          shiftKey?: boolean;
        };
        if (isFolder) {
          onOpenFolder(node);
          return;
        }
        onOpenNote(node, {
          ctrlKey: native.ctrlKey === true,
          metaKey: native.metaKey === true,
          shiftKey: native.shiftKey === true,
        });
      }}
      dataSet={{ relpath: node.relPath }}
      style={[
        styles.row,
        { cursor: resolveExplorerRowCursor({ isDraggingRow: isDragging, isTreeDragging }) as 'pointer' },
        isActiveNote && { backgroundColor: ex.activeRow },
        isFolderActive && { backgroundColor: ex.activeRow },
        isDragging && styles.rowDragging,
        isCut && !isDragging && styles.rowCut,
        isDropInsideTarget && {
          backgroundColor: ex.selectedRow,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: theme.accent,
        },
        isSelected && { backgroundColor: ex.selectedRow },
      ]}
    >
      {Array.from({ length: depth }).map((_, i) => (
        <View key={i} style={styles.indentGuideCell}>
          <View style={[styles.indentGuideLine, { backgroundColor: ex.guide }]} />
        </View>
      ))}

      {isFolder ? (
        <Pressable
          onPress={() => onToggleCollapse(node.relPath)}
          hitSlop={6}
          style={styles.chevronBox}
        >
          <ChevronIcon size={11} color={ex.textMuted} expanded={!isCollapsed} />
        </Pressable>
      ) : (
        <View style={styles.chevronBox} />
      )}

      {isFolder ? (
        isCollapsed ? (
          <FolderClosedIcon size={TREE_ICON_SIZE} />
        ) : (
          <FolderOpenIcon size={TREE_ICON_SIZE} />
        )
      ) : (
        <NoteIconByKind kind={node.kind} relPath={node.relPath} size={TREE_ICON_SIZE} />
      )}

      {isRenaming && rename ? (
        <TextInput
          value={rename.value}
          onChangeText={rename.onChangeValue}
          onSubmitEditing={rename.onSubmit}
          onBlur={rename.onSubmit}
          onKeyPress={(event) => {
            if (event.nativeEvent.key === 'Escape') rename.onCancel();
          }}
          style={[styles.renameInput, { color: ex.text, borderColor: theme.accent }]}
        />
      ) : (
        <Text style={{ color: ex.text, flexShrink: 1 }} numberOfLines={1} ellipsizeMode="tail">
          {node.name}
          {!isFolder && (
            <Text style={{ color: ex.textMuted, fontSize: 11 }}>{extensionOf(node)}</Text>
          )}
        </Text>
      )}
      {(lockDirect || lockInherited) && !isRenaming && (
        <Text
          accessibilityLabel={lockDirect ? 'Verrouillé pour l’IA' : 'Verrouillé pour l’IA (dossier parent)'}
          style={{ fontSize: 11, opacity: lockDirect ? 1 : 0.45 }}
        >
          🔒
        </Text>
      )}
    </DraggablePressable>
  );
}, vaultTreeRowPropsAreEqual);

type SiblingDropSlotProps = {
  isActive: boolean;
  insertion: DragInsertion | null;
  draggingNode: VaultTreeNode | null;
  depth: number;
  theme: Theme;
  ex: ExplorerColors;
};

function SiblingDropSlot({ isActive, insertion, draggingNode, depth, theme, ex }: SiblingDropSlotProps) {
  const gapHeight = computeSiblingSlotGapPx(isActive);
  const dataSet: { dropSlot: string; dropRelpath?: string; dropEdge?: string } = isActive && insertion
    ? { dropSlot: '1', dropRelpath: insertion.relPath, dropEdge: insertion.edge }
    : { dropSlot: '1' };

  return (
    <DropSlotView
      dataSet={dataSet}
      style={[
        styles.dropSlot,
        depth === 0 && styles.dropSlotTopLevel,
        {
          height: gapHeight,
          opacity: isActive ? 1 : 0,
          marginVertical: isActive ? 2 : 0,
        },
      ]}
    >
      {isActive && draggingNode ? (
        <View
          pointerEvents="none"
          style={[
            styles.dropSlotGhost,
            {
              marginLeft: depth === 0 ? 3 : 6 + depth * 16,
              backgroundColor: `${theme.accent}1A`,
              borderColor: theme.accent,
            },
          ]}
        >
          {draggingNode.type === 'folder' ? (
            <FolderClosedIcon size={TREE_ICON_SIZE} />
          ) : (
            <NoteIconByKind kind={draggingNode.kind} relPath={draggingNode.relPath} size={TREE_ICON_SIZE} />
          )}
          <Text style={{ color: ex.text, fontSize: 13, opacity: 0.9, flexShrink: 1 }} numberOfLines={1} ellipsizeMode="tail">
            {draggingNode.name}
            {draggingNode.type === 'note' ? (
              <Text style={{ color: ex.textMuted, fontSize: 11 }}>{extensionOf(draggingNode)}</Text>
            ) : null}
          </Text>
        </View>
      ) : null}
    </DropSlotView>
  );
}

// Mémoïsé (voir vaultTreePropsAreEqual en bas de fichier) : chaque FRAPPE
// re-rend NotesScreen en entier (le contenu de la note est son state) et ce
// sous-arbre représente des centaines de lignes sur un gros coffre — le
// re-rendu par frappe est le premier coût de frappe ressenti sur un gros
// coffre.
function VaultTreeViewImpl({
  nodes,
  depth = 0,
  theme,
  activeRelPath,
  activeFolderRelPath,
  collapsedPaths,
  onToggleCollapse,
  onOpenFolder,
  onOpenNote,
  rename,
  selectedRelPaths,
  cutClipboard,
  draggingRelPath,
  draggingNode,
  dragOverInsertion,
  dragEnabled = true,
  onNodeLongPress,
  aiLockedPaths,
}: Props) {
  const ex = theme.explorer ?? buildExplorerColors(theme);
  const resolvedDraggingNode =
    draggingNode !== undefined
      ? draggingNode
      : draggingRelPath
        ? findNodeByPath(nodes, draggingRelPath)
        : null;
  const isTreeDragging = Boolean(draggingRelPath);
  const isDraggingInThisList = Boolean(
    draggingRelPath && nodes.some((node) => node.relPath === draggingRelPath),
  );
  const activeSlot = isDraggingInThisList
    ? resolveSiblingDropSlot({ siblings: nodes, draggingRelPath, dragOverInsertion })
    : null;

  const childProps: Omit<Props, 'nodes' | 'depth'> = {
    theme,
    activeRelPath,
    activeFolderRelPath,
    collapsedPaths,
    onToggleCollapse,
    onOpenFolder,
    onOpenNote,
    rename,
    selectedRelPaths,
    cutClipboard,
    draggingRelPath,
    draggingNode: resolvedDraggingNode,
    dragOverInsertion,
    dragEnabled,
    onNodeLongPress,
    aiLockedPaths,
  };
  return (
    <>
      {nodes.map((node, index) => {
        const isRenaming = rename?.relPath === node.relPath;
        const isFolder = node.type === 'folder';
        const isCollapsed = isFolder && collapsedPaths.has(node.relPath);
        const isDragging = draggingRelPath === node.relPath;
        const insertionEdge = dragOverInsertion?.relPath === node.relPath ? dragOverInsertion.edge : null;
        const isDropInsideTarget = insertionEdge === 'inside';
        const isSelected = !isFolder && (selectedRelPaths?.has(node.relPath) ?? false);
        const isCut = isPathCut(node.relPath, cutClipboard);
        const lockDirect = !!aiLockedPaths?.length && isDirectlyLocked(node.relPath, aiLockedPaths);
        const lockInherited = !lockDirect && !!aiLockedPaths?.length && isAiLocked(node.relPath, aiLockedPaths);
        const isFolderActive = isFolder && node.relPath === activeFolderRelPath;
        const isActiveNote = !isFolder && node.relPath === activeRelPath;

        const row = (
          <VaultTreeRow
            node={node}
            depth={depth}
            theme={theme}
            ex={ex}
            isActiveNote={isActiveNote}
            isFolderActive={isFolderActive}
            isCollapsed={isCollapsed}
            isDragging={isDragging}
            isTreeDragging={isTreeDragging}
            isDropInsideTarget={isDropInsideTarget}
            isSelected={isSelected}
            isCut={isCut}
            lockDirect={lockDirect}
            lockInherited={lockInherited}
            isRenaming={isRenaming}
            rename={isRenaming ? rename : null}
            dragEnabled={dragEnabled}
            onToggleCollapse={onToggleCollapse}
            onOpenFolder={onOpenFolder}
            onOpenNote={onOpenNote}
            onNodeLongPress={onNodeLongPress}
          />
        );

        const slotBefore = isDraggingInThisList ? (
          <SiblingDropSlot
            isActive={activeSlot?.index === index}
            insertion={activeSlot?.index === index ? activeSlot.insertion : null}
            draggingNode={resolvedDraggingNode}
            depth={depth}
            theme={theme}
            ex={ex}
          />
        ) : null;

        if (depth === 0 && isFolder) {
          return (
            <Fragment key={node.relPath}>
              {slotBefore}
              <View style={[styles.topContainer, { borderColor: ex.guide, backgroundColor: `${theme.accent}1A` }]}>
                {row}
                {isFolder && !isCollapsed && (
                  <VaultTreeViewImpl {...childProps} nodes={node.children} depth={depth + 1} />
                )}
              </View>
            </Fragment>
          );
        }

        return (
          <Fragment key={node.relPath}>
            {slotBefore}
            {row}
            {isFolder && !isCollapsed && (
              <VaultTreeViewImpl {...childProps} nodes={node.children} depth={depth + 1} />
            )}
          </Fragment>
        );
      })}
      {isDraggingInThisList && (
        <SiblingDropSlot
          isActive={activeSlot?.index === nodes.length}
          insertion={activeSlot?.index === nodes.length ? activeSlot.insertion : null}
          draggingNode={resolvedDraggingNode}
          depth={depth}
          theme={theme}
          ex={ex}
        />
      )}
    </>
  );
}

// Comparateur : ignore VOLONTAIREMENT les props fonctions (onOpenNote,
// onToggleCollapse, onOpenFolder, onNodeLongPress, rename.*) — chacune
// ferme sur un état couvert par une prop comparée ci-dessus (tree,
// activeRelPath, selectedRelPaths, collapsedPaths…), donc un handler
// périmé ne peut pas survivre à un changement visible de l'arbre.
function vaultTreePropsAreEqual(prev: Props, next: Props): boolean {
  return (
    prev.nodes === next.nodes &&
    prev.theme === next.theme &&
    prev.activeRelPath === next.activeRelPath &&
    prev.activeFolderRelPath === next.activeFolderRelPath &&
    prev.collapsedPaths === next.collapsedPaths &&
    prev.selectedRelPaths === next.selectedRelPaths &&
    prev.cutClipboard === next.cutClipboard &&
    prev.draggingRelPath === next.draggingRelPath &&
    isSameDragInsertion(prev.dragOverInsertion, next.dragOverInsertion) &&
    prev.dragEnabled === next.dragEnabled &&
    prev.aiLockedPaths === next.aiLockedPaths &&
    prev.rename?.relPath === next.rename?.relPath &&
    prev.rename?.value === next.rename?.value
  );
}

function VaultTreeViewRoot(props: Props) {
  const tree = <VaultTreeViewImpl {...props} />;
  // L'hôte de survol n'enveloppe que la RACINE (les appels récursifs
  // restent sur VaultTreeViewImpl, sans double bulle ni CSS empilé).
  if ((props.depth ?? 0) > 0) return tree;
  return (
    <ExplorerHoverHost nodes={props.nodes} theme={props.theme} isDragging={Boolean(props.draggingRelPath)}>
      {tree}
    </ExplorerHoverHost>
  );
}

export const VaultTreeView = memo(VaultTreeViewRoot, vaultTreePropsAreEqual);

//////// 3. Les styles ////////////////////////////////////////////////////////////////////

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 32,
    paddingLeft: 4,
    paddingRight: 12,
  },
  topContainer: {
    borderWidth: 1,
    borderRadius: 10,
    marginHorizontal: 3,
    marginBottom: 4,
    overflow: 'hidden',
  },
  chevronBox: {
    width: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  indentGuideCell: {
    width: 16,
    alignSelf: 'stretch',
    alignItems: 'center',
  },
  indentGuideLine: {
    width: 1,
    flex: 1,
  },
  rowDragging: {
    opacity: 0.35,
    cursor: 'grabbing' as 'pointer',
  },
  rowCut: {
    opacity: 0.45,
  },
  dropSlot: {
    paddingRight: 12,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  dropSlotTopLevel: {
    paddingRight: 3,
  },
  dropSlotGhost: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 28,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: 6,
  },
  renameInput: {
    flex: 1,
    borderBottomWidth: 1,
    paddingVertical: 2,
    fontSize: 14,
  },
});
