import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  Linking,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import Svg, { G, Path, Polygon, Rect, Text as SvgText } from 'react-native-svg';

import {
  CANVAS_COLOR_KEYS,
  addEdgeIfNew,
  createCanvasHistory,
  createFileNode,
  createGroupNode,
  createLinkNode,
  createTextNode,
  duplicateNodes,
  getEdgeDirection,
  isImageFile,
  isMediaFile,
  nodesInRect,
  normalizeRect,
  pushCanvasHistory,
  redoCanvasHistory,
  removeEdge,
  removeNodesCascade,
  resizeNode,
  setEdgeDirection,
  undoCanvasHistory,
  updateEdge,
  updateNodesColor,
  hiddenByCollapsedGroups,
  isGroupCollapsed,
  nodesInsideGroup,
  normalizeHexColor,
  toggleGroupCollapsed,
  withGroupContents,
  type CanvasHistory,
  type EdgeDirection,
  type WorldRect,
} from '../../lib/editor/canvas';
import {
  CANVAS_PRESET_COLORS,
  canvasBounds,
  canvasColor,
  edgeGeometry,
  fileNodeLabel,
  fitViewport,
  inferSides,
  paintOrder,
  parseCanvas,
  screenToWorld,
  sideAnchor,
  zoomAt,
  type CanvasViewport,
} from '../../lib/editor/canvasView';
import {
  parseCardMarkdown,
  readCollapsedSections,
  toggleCollapsedSection,
  toggleTaskLine,
  visibleCardLines,
} from '../../lib/editor/canvasMarkdown';
import { CANVAS_TOOLBAR_ACTIONS, type CanvasToolbarActionId } from '../../lib/editor/canvasToolbarActions';
import { ensureVaultTreeReady } from '../../lib/notes/useVaultTree';
import { findNodeByPath, flattenNotes } from '../../lib/notes/vaultTree';
import { useVaults } from '../../lib/sync/VaultsContext';
import { usePreferences } from '../../preferences/PreferencesContext';
import { matchesShortcut } from '../../lib/shortcuts/shortcutRegistry';
import { EditorToolbar } from './EditorToolbar';
import { ModelViewer } from '../models/ModelViewer';
import { isModelFile } from '../../lib/models/modelFormats';

// ✒️ 123ECRITURE — components/editors/CanvasEditor.tsx — éditeur de canvas façon Obsidian Canvas
//////////////////////////////////////////////////////////////////////////////
//
// Éditeur complet de fichiers `.canvas` (JSON Canvas standard, compatible
// Obsidian) : cartes texte Markdown éditables en place, notes du coffre avec
// recherche, images/médias du coffre, liens web, groupes nommés, liens fléchés
// tirés depuis les 4 bords avec libellé/sens/couleur, sélection multiple au
// cadre, redimensionnement, couleurs, duplication, menu contextuel au clic
// droit, glisser-déposer de notes depuis l'explorateur, Annuler/Rétablir et
// zoom/panoramique fluides.
//
//////////////////////////////////////////////////////////////////////////////

const AUTOSAVE_DELAY_MS = 550;
const IS_WEB = Platform.OS === 'web';
const EDGE_MARGIN = 260;
const SIDES: readonly CanvasEdgeSide[] = ['top', 'right', 'bottom', 'left'];

type PreviewLine = { x1: number; y1: number; x2: number; y2: number };

type PointerInteraction =
  | {
      kind: 'pan';
      startClientX: number;
      startClientY: number;
      startViewX: number;
      startViewY: number;
    }
  | {
      kind: 'nodes';
      nodeIds: string[];
      startClientX: number;
      startClientY: number;
      initialPositions: Map<string, { x: number; y: number }>;
      snapshotBefore: CanvasData;
      moved: boolean;
    }
  | {
      kind: 'resize';
      nodeId: string;
      startClientX: number;
      startClientY: number;
      startW: number;
      startH: number;
      snapshotBefore: CanvasData;
      moved: boolean;
    }
  | {
      kind: 'connect';
      fromNodeId: string;
      fromSide: CanvasEdgeSide;
      startWorldX: number;
      startWorldY: number;
    }
  | {
      kind: 'marquee';
      startWorldX: number;
      startWorldY: number;
    };

type ContextMenuState =
  | { kind: 'background'; clientX: number; clientY: number; worldX: number; worldY: number }
  | { kind: 'node'; clientX: number; clientY: number; nodeId: string }
  | { kind: 'edge'; clientX: number; clientY: number; edgeId: string };

type PickerModalState =
  | { kind: 'note'; at?: { x: number; y: number } }
  | { kind: 'media'; at?: { x: number; y: number } }
  | { kind: 'link'; at?: { x: number; y: number } };

function createTouchPanResponder(onPanDelta: (dx: number, dy: number) => void) {
  let prevDx = 0;
  let prevDy = 0;
  return PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => !IS_WEB && (Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4),
    onPanResponderGrant: () => {
      prevDx = 0;
      prevDy = 0;
    },
    onPanResponderMove: (_, g) => {
      const ddx = g.dx - prevDx;
      const ddy = g.dy - prevDy;
      prevDx = g.dx;
      prevDy = g.dy;
      onPanDelta(ddx, ddy);
    },
  });
}

function makeId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

function InlineText({ parts }: { parts: { text: string; bold: boolean }[] }) {
  return (
    <>
      {parts.map((part, i) =>
        part.bold ? (
          <Text key={i} style={{ fontWeight: '700' }}>
            {part.text}
          </Text>
        ) : (
          part.text
        ),
      )}
    </>
  );
}

// Rendu Markdown d'une carte texte : titres (sections repliables), listes à
// puces, listes numérotées, cases à cocher cliquables, blocs <details>.
function CardMarkdown({
  text,
  collapsed,
  textColor,
  mutedColor,
  accentColor,
  onToggleSection,
  onToggleTask,
}: {
  text: string;
  collapsed: ReadonlySet<string>;
  textColor: string;
  mutedColor: string;
  accentColor: string;
  onToggleSection: (section: string) => void;
  onToggleTask: (line: number) => void;
}) {
  if (!text.trim()) {
    return (
      <Text style={{ color: mutedColor, fontSize: 13, fontStyle: 'italic' }}>
        Double-clique pour écrire…
      </Text>
    );
  }
  const visible = visibleCardLines(parseCardMarkdown(text), collapsed);
  return (
    <View style={{ gap: 3 }}>
      {visible.map(({ line, collapsed: isCollapsed, foldable }) => {
        const i = line.line;
        if (line.kind === 'blank') return <View key={i} style={{ height: 6 }} />;
        if (line.kind === 'heading' || line.kind === 'summary') {
          const size = line.kind === 'summary' ? 13.5 : line.level === 1 ? 17 : line.level === 2 ? 15.5 : 14;
          return (
            <Pressable
              key={i}
              onPress={(e) => {
                e.stopPropagation();
                if (foldable) onToggleSection(line.section);
              }}
              accessibilityRole="button"
              accessibilityLabel={isCollapsed ? 'Déplier la section' : 'Replier la section'}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
            >
              <Text style={{ color: accentColor, fontSize: 11, width: 12 }}>{isCollapsed ? '▸' : '▾'}</Text>
              <Text style={{ color: textColor, fontSize: size, fontWeight: '700', flex: 1 }}>
                <InlineText parts={line.parts} />
              </Text>
            </Pressable>
          );
        }
        if (line.kind === 'task') {
          return (
            <Pressable
              key={i}
              onPress={(e) => {
                e.stopPropagation();
                onToggleTask(line.line);
              }}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: line.checked }}
              style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6, paddingLeft: line.depth * 14 }}
            >
              <Text style={{ color: line.checked ? accentColor : mutedColor, fontSize: 14, lineHeight: 18 }}>
                {line.checked ? '☑' : '☐'}
              </Text>
              <Text
                style={{
                  color: line.checked ? mutedColor : textColor,
                  fontSize: 13,
                  lineHeight: 18,
                  flex: 1,
                  textDecorationLine: line.checked ? 'line-through' : 'none',
                }}
              >
                <InlineText parts={line.parts} />
              </Text>
            </Pressable>
          );
        }
        if (line.kind === 'bullet' || line.kind === 'number') {
          return (
            <View key={i} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6, paddingLeft: line.depth * 14 }}>
              <Text style={{ color: accentColor, fontSize: 13, lineHeight: 18, fontWeight: '700', minWidth: line.kind === 'number' ? 16 : 8 }}>
                {line.kind === 'number' ? line.index + '.' : line.depth > 0 ? '◦' : '•'}
              </Text>
              <Text style={{ color: textColor, fontSize: 13, lineHeight: 18, flex: 1 }}>
                <InlineText parts={line.parts} />
              </Text>
            </View>
          );
        }
        if (line.kind === 'details-end' || line.kind === 'details-start') return null;
        return (
          <Text key={i} style={{ color: textColor, fontSize: 13, lineHeight: 18 }}>
            <InlineText parts={line.parts} />
          </Text>
        );
      })}
    </View>
  );
}

type Props = {
  relPath: string;
  onOpenNote: (relPath: string) => void;
};

const EMPTY_DATA: CanvasData = { nodes: [], edges: [] };

export function CanvasEditor({ relPath, onOpenNote }: Props) {
  const { theme, preferences } = usePreferences();
  const vault = typeof window !== 'undefined' ? window.vault : undefined;
  const { activeVaultPath: vaultPath } = useVaults();

  const [data, setData] = useState<CanvasData>(EMPTY_DATA);
  const [history, setHistory] = useState<CanvasHistory>(createCanvasHistory);
  const [tree, setTree] = useState<VaultTreeNode[]>([]);
  const [view, setView] = useState<CanvasViewport>({ x: 0, y: 0, scale: 1 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [loaded, setLoaded] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');

  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [toolMode, setToolMode] = useState<'pan' | 'select'>('pan');

  const [previewLine, setPreviewLine] = useState<PreviewLine | null>(null);
  const [marqueeRect, setMarqueeRect] = useState<WorldRect | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [pickerModal, setPickerModal] = useState<PickerModalState | null>(null);
  const [pickerQuery, setPickerQuery] = useState('');
  const [linkInput, setLinkInput] = useState('');
  const [mediaDataUrls, setMediaDataUrls] = useState<Record<string, string>>({});

  const surfaceRef = useRef<View>(null);
  const interactionRef = useRef<PointerInteraction | null>(null);
  const fittedRef = useRef<string | null>(null);
  const loadedForRef = useRef<string | null>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastBgClickRef = useRef<{ time: number; x: number; y: number } | null>(null);

  const dataRef = useRef(data);
  const viewRef = useRef(view);
  const historyRef = useRef(history);
  const selectedNodesRef = useRef(selectedNodeIds);
  const selectedEdgeRef = useRef(selectedEdgeId);
  const editingNodeRef = useRef(editingNodeId);
  const treeRef = useRef(tree);

  useEffect(() => {
    dataRef.current = data;
  }, [data]);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);
  useEffect(() => {
    historyRef.current = history;
  }, [history]);
  useEffect(() => {
    selectedNodesRef.current = selectedNodeIds;
  }, [selectedNodeIds]);
  useEffect(() => {
    selectedEdgeRef.current = selectedEdgeId;
  }, [selectedEdgeId]);
  useEffect(() => {
    editingNodeRef.current = editingNodeId;
  }, [editingNodeId]);
  useEffect(() => {
    treeRef.current = tree;
  }, [tree]);

  const fitOnce = useCallback(() => {
    const { w, h } = sizeRef.current;
    if (w <= 0 || h <= 0 || loadedForRef.current !== relPath || fittedRef.current === relPath) return;
    fittedRef.current = relPath;
    setView(fitViewport(canvasBounds(dataRef.current.nodes), w, h));
  }, [relPath]);

  const scheduleSave = useCallback(
    (next: CanvasData) => {
      if (!vault) return;
      setSaveStatus('saving');
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        void vault
          .writeNote(relPath, JSON.stringify(next, null, 2))
          .then(() => setSaveStatus('saved'))
          .catch((error) => {
            console.error('[canvas] échec de la sauvegarde :', error);
            setSaveStatus('idle');
          });
      }, AUTOSAVE_DELAY_MS);
    },
    [vault, relPath],
  );

  const commitChange = useCallback(
    (updater: (prev: CanvasData) => CanvasData, opts?: { recordHistory?: boolean; save?: boolean }) => {
      const recordHistory = opts?.recordHistory ?? true;
      const save = opts?.save ?? true;
      const current = dataRef.current;
      const next = updater(current);
      if (next === current) return;
      if (recordHistory) {
        setHistory((h) => pushCanvasHistory(h, current));
      }
      dataRef.current = next;
      setData(next);
      if (save) scheduleSave(next);
    },
    [scheduleSave],
  );

  const refreshData = useCallback(async () => {
    if (!vault) return;
    try {
      const content = await vault.readNote(relPath);
      const parsed = parseCanvas(content);
      dataRef.current = parsed;
      setData(parsed);
      setHistory(createCanvasHistory());
      setSelectedNodeIds([]);
      setSelectedEdgeId(null);
      setEditingNodeId(null);
    } catch {
      dataRef.current = EMPTY_DATA;
      setData(EMPTY_DATA);
    }
    loadedForRef.current = relPath;
    setLoaded(true);
    fitOnce();
    if (vaultPath) {
      try {
        setTree(await ensureVaultTreeReady(vaultPath));
      } catch {
        setTree([]);
      }
    }
  }, [vault, relPath, vaultPath, fitOnce]);

  useEffect(() => {
    fittedRef.current = null;
    loadedForRef.current = null;
    const t = setTimeout(() => {
      setLoaded(false);
      void refreshData();
    }, 0);
    return () => {
      clearTimeout(t);
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [refreshData]);

  // Charge les aperçus d'images locales pour les cartes média (file image).
  useEffect(() => {
    if (!vault || typeof vault.readAttachmentDataUrl !== 'function') return;
    let cancelled = false;
    const imageFiles = data.nodes
      .filter((n) => n.type === 'file' && typeof n.file === 'string' && isImageFile(n.file))
      .map((n) => n.file as string);
    const missing = imageFiles.filter((f) => !(f in mediaDataUrls));
    if (missing.length === 0) return;
    void Promise.all(
      missing.map(async (file) => {
        try {
          const uri = await vault.readAttachmentDataUrl(file);
          return [file, uri] as const;
        } catch {
          return null;
        }
      }),
    ).then((entries) => {
      if (cancelled) return;
      const valid = entries.filter((e): e is readonly [string, string] => Boolean(e && e[1]));
      if (valid.length === 0) return;
      setMediaDataUrls((prev) => {
        const next = { ...prev };
        for (const [k, v] of valid) next[k] = v;
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [data.nodes, vault, mediaDataUrls]);

  //////// 2. Actions : création, historique, vue ////////////////////////////

  const viewCenterWorld = useCallback(
    (offset?: { x: number; y: number }) => {
      if (offset) return { x: Math.round(offset.x), y: Math.round(offset.y) };
      const c = screenToWorld(viewRef.current, sizeRef.current.w / 2, sizeRef.current.h / 2);
      const jitter = () => (Math.random() - 0.5) * 60;
      return { x: Math.round(c.x - 120 + jitter()), y: Math.round(c.y - 65 + jitter()) };
    },
    [],
  );

  const addTextCardAt = useCallback(
    (at?: { x: number; y: number }) => {
      const pos = viewCenterWorld(at);
      const id = makeId();
      commitChange((prev) => ({ ...prev, nodes: [...prev.nodes, createTextNode(id, pos.x, pos.y)] }));
      setSelectedNodeIds([id]);
      setSelectedEdgeId(null);
      setEditingNodeId(id);
    },
    [commitChange, viewCenterWorld],
  );

  const addGroupCardAt = useCallback(
    (at?: { x: number; y: number }) => {
      const pos = viewCenterWorld(at);
      const id = makeId();
      commitChange((prev) => ({ ...prev, nodes: [...prev.nodes, createGroupNode(id, pos.x, pos.y, 'Nouveau groupe')] }));
      setSelectedNodeIds([id]);
      setSelectedEdgeId(null);
      setEditingNodeId(id);
    },
    [commitChange, viewCenterWorld],
  );

  const openNotePicker = useCallback((at?: { x: number; y: number }) => {
    setPickerQuery('');
    setPickerModal({ kind: 'note', at });
  }, []);

  const openMediaPicker = useCallback((at?: { x: number; y: number }) => {
    setPickerQuery('');
    setPickerModal({ kind: 'media', at });
  }, []);

  const openLinkModal = useCallback((at?: { x: number; y: number }) => {
    setLinkInput('');
    setPickerModal({ kind: 'link', at });
  }, []);

  const handleUndo = useCallback(() => {
    const res = undoCanvasHistory(historyRef.current, dataRef.current);
    if (!res) return;
    setHistory(res.history);
    dataRef.current = res.data;
    setData(res.data);
    scheduleSave(res.data);
  }, [scheduleSave]);

  const handleRedo = useCallback(() => {
    const res = redoCanvasHistory(historyRef.current, dataRef.current);
    if (!res) return;
    setHistory(res.history);
    dataRef.current = res.data;
    setData(res.data);
    scheduleSave(res.data);
  }, [scheduleSave]);

  const handleFitAll = useCallback(() => {
    const { w, h } = sizeRef.current;
    if (w <= 0 || h <= 0) return;
    setView(fitViewport(canvasBounds(dataRef.current.nodes), w, h));
  }, []);

  const handleDuplicateSelected = useCallback(
    (ids?: string[]) => {
      const targets = ids ?? selectedNodesRef.current;
      if (targets.length === 0) return;
      let created: string[] = [];
      commitChange((prev) => {
        const res = duplicateNodes(prev, targets, makeId, 32);
        created = res.newIds;
        return res.data;
      });
      if (created.length > 0) {
        setSelectedNodeIds(created);
        setSelectedEdgeId(null);
      }
    },
    [commitChange],
  );

  const handleDeleteSelected = useCallback(() => {
    if (selectedEdgeRef.current) {
      const edgeId = selectedEdgeRef.current;
      commitChange((prev) => removeEdge(prev, edgeId));
      setSelectedEdgeId(null);
      return;
    }
    if (selectedNodesRef.current.length > 0) {
      const ids = selectedNodesRef.current;
      commitChange((prev) => removeNodesCascade(prev, ids));
      setSelectedNodeIds([]);
      setEditingNodeId(null);
    }
  }, [commitChange]);

  const canvasActionHandlers: Record<CanvasToolbarActionId, () => void> = {
    'add-text': () => addTextCardAt(),
    'add-note': () => openNotePicker(),
    'add-media': () => openMediaPicker(),
    'add-link': () => openLinkModal(),
    'add-group': () => addGroupCardAt(),
    undo: handleUndo,
    redo: handleRedo,
    fit: handleFitAll,
  };

  const toolbarActions = preferences.canvasToolbarOrder
    .filter((item) => item.visible)
    .map((item) => CANVAS_TOOLBAR_ACTIONS.find((action) => action.id === item.id))
    .filter((action): action is (typeof CANVAS_TOOLBAR_ACTIONS)[number] => Boolean(action));

  //////// 3. Raccourcis clavier (Web / Desktop) /////////////////////////////

  useEffect(() => {
    if (!IS_WEB) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if (e.key === 'Escape') {
        setContextMenu(null);
        setPickerModal(null);
        setEditingNodeId(null);
        if (!inInput) {
          setSelectedNodeIds([]);
          setSelectedEdgeId(null);
        }
        return;
      }
      if (inInput) return;

      const overrides = preferences.shortcutOverrides;
      if (matchesShortcut(e, 'canvas.redo', overrides) || matchesShortcut(e, 'canvas.redoAlt', overrides)) {
        e.preventDefault();
        handleRedo();
      } else if (matchesShortcut(e, 'canvas.undo', overrides)) {
        e.preventDefault();
        handleUndo();
      } else if (matchesShortcut(e, 'canvas.duplicate', overrides)) {
        if (selectedNodesRef.current.length > 0) {
          e.preventDefault();
          handleDuplicateSelected();
        }
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedNodesRef.current.length > 0 || selectedEdgeRef.current) {
          e.preventDefault();
          handleDeleteSelected();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo, handleDuplicateSelected, handleDeleteSelected, preferences.shortcutOverrides]);

  //////// 4. Interactions souris / molette / drop explorateur (Web) /////////

  const clientToWorld = useCallback((clientX: number, clientY: number) => {
    const surface = surfaceRef.current as unknown as HTMLElement | null;
    if (!surface || typeof surface.getBoundingClientRect !== 'function') return { x: 0, y: 0 };
    const rect = surface.getBoundingClientRect();
    return screenToWorld(viewRef.current, clientX - rect.left, clientY - rect.top);
  }, []);

  useEffect(() => {
    if (!IS_WEB) return;
    const surface = surfaceRef.current as unknown as HTMLElement | null;
    if (!surface || typeof surface.addEventListener !== 'function') return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = surface.getBoundingClientRect();
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      setView((prev) => zoomAt(prev, factor, e.clientX - rect.left, e.clientY - rect.top));
    };

    const onMouseMove = (e: MouseEvent) => {
      const active = interactionRef.current;
      if (!active) return;

      if (active.kind === 'pan') {
        setView((prev) => ({
          ...prev,
          x: active.startViewX + (e.clientX - active.startClientX),
          y: active.startViewY + (e.clientY - active.startClientY),
        }));
        return;
      }

      if (active.kind === 'nodes') {
        const dx = (e.clientX - active.startClientX) / viewRef.current.scale;
        const dy = (e.clientY - active.startClientY) / viewRef.current.scale;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) active.moved = true;
        const next: CanvasData = {
          ...dataRef.current,
          nodes: dataRef.current.nodes.map((n) => {
            const orig = active.initialPositions.get(n.id);
            if (!orig) return n;
            return { ...n, x: Math.round(orig.x + dx), y: Math.round(orig.y + dy) };
          }),
        };
        dataRef.current = next;
        setData(next);
        return;
      }

      if (active.kind === 'resize') {
        const dx = (e.clientX - active.startClientX) / viewRef.current.scale;
        const dy = (e.clientY - active.startClientY) / viewRef.current.scale;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) active.moved = true;
        const next = resizeNode(dataRef.current, active.nodeId, active.startW + dx, active.startH + dy);
        dataRef.current = next;
        setData(next);
        return;
      }

      if (active.kind === 'connect') {
        const w = clientToWorld(e.clientX, e.clientY);
        setPreviewLine({ x1: active.startWorldX, y1: active.startWorldY, x2: w.x, y2: w.y });
        return;
      }

      if (active.kind === 'marquee') {
        const w = clientToWorld(e.clientX, e.clientY);
        const rect = normalizeRect(active.startWorldX, active.startWorldY, w.x, w.y);
        setMarqueeRect(rect);
        setSelectedNodeIds(nodesInRect(dataRef.current.nodes, rect));
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      const active = interactionRef.current;
      if (!active) return;
      interactionRef.current = null;

      if ((active.kind === 'nodes' || active.kind === 'resize') && active.moved) {
        setHistory((h) => pushCanvasHistory(h, active.snapshotBefore));
        scheduleSave(dataRef.current);
      } else if (active.kind === 'connect') {
        setPreviewLine(null);
        const w = clientToWorld(e.clientX, e.clientY);
        // Détecte une poignée cible ou une carte cible sous le curseur.
        const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
        const handleEl = el?.closest('[data-canvas-handle-node]') as HTMLElement | null;
        let toNodeId: string | null = handleEl?.dataset.canvasHandleNode ?? null;
        let toSide: CanvasEdgeSide | undefined = handleEl?.dataset.canvasHandleSide as CanvasEdgeSide | undefined;

        if (!toNodeId) {
          const hit = [...dataRef.current.nodes]
            .reverse()
            .find(
              (n) =>
                n.id !== active.fromNodeId &&
                w.x >= n.x &&
                w.x <= n.x + n.width &&
                w.y >= n.y &&
                w.y <= n.y + n.height,
            );
          if (hit) {
            toNodeId = hit.id;
            const fromNode = dataRef.current.nodes.find((n) => n.id === active.fromNodeId);
            if (fromNode) toSide = inferSides(fromNode, hit).toSide;
          }
        }
        if (toNodeId && toNodeId !== active.fromNodeId) {
          const edgeId = makeId();
          commitChange((prev) =>
            addEdgeIfNew(prev, edgeId, active.fromNodeId, toNodeId as string, active.fromSide, toSide ?? 'left'),
          );
          setSelectedEdgeId(edgeId);
          setSelectedNodeIds([]);
        }
      } else if (active.kind === 'marquee') {
        setMarqueeRect(null);
      }
    };

    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };

    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      const droppedPath = e.dataTransfer?.getData('text/plain')?.trim();
      if (!droppedPath || droppedPath === 'canvas') return;
      const found = findNodeByPath(treeRef.current, droppedPath);
      if (!found || found.type !== 'note') return;
      const pos = clientToWorld(e.clientX, e.clientY);
      const id = makeId();
      commitChange((prev) => ({
        ...prev,
        nodes: [...prev.nodes, createFileNode(id, Math.round(pos.x - 120), Math.round(pos.y - 65), found.relPath, found.name)],
      }));
      setSelectedNodeIds([id]);
      setSelectedEdgeId(null);
    };

    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      const target = e.target as HTMLElement | null;
      const nodeEl = target?.closest('[data-canvas-node-id]') as HTMLElement | null;
      const edgeEl = target?.closest('[data-canvas-edge-id]') as HTMLElement | null;
      if (edgeEl?.dataset.canvasEdgeId) {
        const eid = edgeEl.dataset.canvasEdgeId;
        setSelectedEdgeId(eid);
        setSelectedNodeIds([]);
        setContextMenu({ kind: 'edge', clientX: e.clientX, clientY: e.clientY, edgeId: eid });
        return;
      }
      if (nodeEl?.dataset.canvasNodeId) {
        const nid = nodeEl.dataset.canvasNodeId;
        if (!selectedNodesRef.current.includes(nid)) {
          setSelectedNodeIds([nid]);
        }
        setSelectedEdgeId(null);
        setContextMenu({ kind: 'node', clientX: e.clientX, clientY: e.clientY, nodeId: nid });
        return;
      }
      const w = clientToWorld(e.clientX, e.clientY);
      setContextMenu({ kind: 'background', clientX: e.clientX, clientY: e.clientY, worldX: w.x, worldY: w.y });
    };

    surface.addEventListener('wheel', onWheel, { passive: false });
    surface.addEventListener('dragover', onDragOver);
    surface.addEventListener('drop', onDrop);
    surface.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      surface.removeEventListener('wheel', onWheel);
      surface.removeEventListener('dragover', onDragOver);
      surface.removeEventListener('drop', onDrop);
      surface.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [clientToWorld, commitChange, scheduleSave]);

  // Mobile : panoramique tactile.
  const panResponder = useMemo(
    () =>
      createTouchPanResponder((dx, dy) => {
        setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
      }),
    [],
  );

  const onSurfaceLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    sizeRef.current = { w: width, h: height };
    setSize({ w: width, h: height });
    fitOnce();
  };

  const zoomBy = (factor: number) => {
    setView((prev) => zoomAt(prev, factor, size.w / 2, size.h / 2));
  };

  //////// 5. Handlers souris sur fond / cartes / poignées ///////////////////

  const handleBackgroundMouseDown = (e: { nativeEvent?: { button?: number; clientX?: number; clientY?: number; shiftKey?: boolean } }) => {
    if (!IS_WEB) return;
    const ne = e.nativeEvent;
    if (!ne || ne.button !== 0) return;
    const clientX = ne.clientX ?? 0;
    const clientY = ne.clientY ?? 0;

    setContextMenu(null);
    setEditingNodeId(null);

    // Double-clic sur le fond -> créer une carte texte à cet endroit.
    const now = Date.now();
    const prevClick = lastBgClickRef.current;
    if (prevClick && now - prevClick.time < 340 && Math.hypot(clientX - prevClick.x, clientY - prevClick.y) < 12) {
      lastBgClickRef.current = null;
      const w = clientToWorld(clientX, clientY);
      addTextCardAt({ x: w.x - 120, y: w.y - 65 });
      return;
    }
    lastBgClickRef.current = { time: now, x: clientX, y: clientY };

    setSelectedEdgeId(null);
    if (ne.shiftKey || toolMode === 'select') {
      const w = clientToWorld(clientX, clientY);
      setSelectedNodeIds([]);
      interactionRef.current = { kind: 'marquee', startWorldX: w.x, startWorldY: w.y };
    } else {
      setSelectedNodeIds([]);
      interactionRef.current = {
        kind: 'pan',
        startClientX: clientX,
        startClientY: clientY,
        startViewX: viewRef.current.x,
        startViewY: viewRef.current.y,
      };
    }
  };

  const startNodeDrag = (
    node: CanvasNode,
    e: { stopPropagation?: () => void; nativeEvent?: { button?: number; clientX?: number; clientY?: number; shiftKey?: boolean } },
  ) => {
    e.stopPropagation?.();
    if (!IS_WEB) return;
    const ne = e.nativeEvent;
    if (!ne || ne.button !== 0) return;
    if (editingNodeRef.current === node.id) return;

    setContextMenu(null);
    setSelectedEdgeId(null);

    let nextSelection: string[];
    if (ne.shiftKey) {
      nextSelection = selectedNodesRef.current.includes(node.id)
        ? selectedNodesRef.current.filter((id) => id !== node.id)
        : [...selectedNodesRef.current, node.id];
    } else if (selectedNodesRef.current.includes(node.id)) {
      nextSelection = selectedNodesRef.current;
    } else {
      nextSelection = [node.id];
    }
    setSelectedNodeIds(nextSelection);

    // Déplacer un groupe déplace aussi les cartes qu'il contient (comme Obsidian).
    const movingIds = withGroupContents(dataRef.current, nextSelection);
    const initialPositions = new Map<string, { x: number; y: number }>();
    for (const n of dataRef.current.nodes) {
      if (movingIds.includes(n.id)) initialPositions.set(n.id, { x: n.x, y: n.y });
    }
    interactionRef.current = {
      kind: 'nodes',
      nodeIds: nextSelection,
      startClientX: ne.clientX ?? 0,
      startClientY: ne.clientY ?? 0,
      initialPositions,
      snapshotBefore: dataRef.current,
      moved: false,
    };
  };

  const startResizeDrag = (
    node: CanvasNode,
    e: { stopPropagation?: () => void; nativeEvent?: { button?: number; clientX?: number; clientY?: number } },
  ) => {
    e.stopPropagation?.();
    if (!IS_WEB) return;
    const ne = e.nativeEvent;
    if (!ne || ne.button !== 0) return;
    setContextMenu(null);
    interactionRef.current = {
      kind: 'resize',
      nodeId: node.id,
      startClientX: ne.clientX ?? 0,
      startClientY: ne.clientY ?? 0,
      startW: node.width,
      startH: node.height,
      snapshotBefore: dataRef.current,
      moved: false,
    };
  };

  const startConnectDrag = (
    node: CanvasNode,
    side: CanvasEdgeSide,
    e: { stopPropagation?: () => void; nativeEvent?: { button?: number } },
  ) => {
    e.stopPropagation?.();
    if (!IS_WEB) return;
    if (e.nativeEvent?.button !== 0) return;
    setContextMenu(null);
    const anchor = sideAnchor(node, side);
    interactionRef.current = {
      kind: 'connect',
      fromNodeId: node.id,
      fromSide: side,
      startWorldX: anchor.x,
      startWorldY: anchor.y,
    };
    setPreviewLine({ x1: anchor.x, y1: anchor.y, x2: anchor.x, y2: anchor.y });
  };

  //////// 6. Données dérivées pour le rendu /////////////////////////////////

  const hiddenIds = useMemo(() => hiddenByCollapsedGroups(data), [data]);
  const ordered = useMemo(() => paintOrder(data.nodes).filter((n) => !hiddenIds.has(n.id)), [data.nodes, hiddenIds]);
  const groups = useMemo(() => ordered.filter((n) => n.type === 'group'), [ordered]);
  const cards = useMemo(() => ordered.filter((n) => n.type !== 'group'), [ordered]);
  const byId = useMemo(() => new Map(data.nodes.map((n) => [n.id, n])), [data.nodes]);
  const edges = useMemo(
    () =>
      data.edges
        .filter((e) => !hiddenIds.has(e.fromNode) && !hiddenIds.has(e.toNode))
        .map((e) => edgeGeometry(e, byId))
        .filter((g): g is NonNullable<typeof g> => g !== null),
    [data.edges, byId, hiddenIds],
  );
  const [customHex, setCustomHex] = useState('');
  const customHexValue = normalizeHexColor(customHex);
  const selectedEdge = useMemo(
    () => (selectedEdgeId ? data.edges.find((e) => e.id === selectedEdgeId) ?? null : null),
    [data.edges, selectedEdgeId],
  );
  const selectedSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);

  const allVaultFiles = useMemo(() => flattenNotes(tree), [tree]);
  const pickerEntries = useMemo(() => {
    if (!pickerModal || pickerModal.kind === 'link') return [];
    const base =
      pickerModal.kind === 'media'
        ? allVaultFiles.filter((f) => isMediaFile(f.relPath))
        : allVaultFiles.filter((f) => !isMediaFile(f.relPath));
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return base.slice(0, 60);
    return base.filter((f) => f.name.toLowerCase().includes(q) || f.relPath.toLowerCase().includes(q)).slice(0, 60);
  }, [pickerModal, allVaultFiles, pickerQuery]);

  const bounds = canvasBounds(data.nodes);
  const svgBox = bounds
    ? {
        x: bounds.minX - EDGE_MARGIN,
        y: bounds.minY - EDGE_MARGIN,
        w: bounds.maxX - bounds.minX + EDGE_MARGIN * 2,
        h: bounds.maxY - bounds.minY + EDGE_MARGIN * 2,
      }
    : { x: -400, y: -300, w: 800, h: 600 };

  const edgeColor = theme.textMuted;
  const dotGridStyle = IS_WEB
    ? ({
        backgroundImage: `radial-gradient(${theme.border} 1.2px, transparent 1.2px)`,
        backgroundSize: `${Math.max(12, Math.round(24 * view.scale))}px ${Math.max(12, Math.round(24 * view.scale))}px`,
        backgroundPosition: `${Math.round(view.x)}px ${Math.round(view.y)}px`,
      } as unknown as object)
    : undefined;

  const renderEdgeHandles = (node: CanvasNode, visible: boolean) => {
    if (!IS_WEB || !visible) return null;
    return SIDES.map((side) => {
      const posStyle =
        side === 'top'
          ? styles.handleTop
          : side === 'bottom'
            ? styles.handleBottom
            : side === 'left'
              ? styles.handleLeft
              : styles.handleRight;
      return (
        <View
          key={side}
          dataSet={{ canvasHandleNode: node.id, canvasHandleSide: side }}
          onStartShouldSetResponder={() => true}
          // @ts-expect-error react-native-web mouse event
          onMouseDown={(e) => startConnectDrag(node, side, e)}
          style={[
            styles.edgeHandle,
            posStyle,
            { backgroundColor: theme.accent, borderColor: theme.background },
          ]}
        />
      );
    });
  };

  return (
    <View style={styles.root}>
      <EditorToolbar
        items={toolbarActions.map((action) => ({
          id: action.id,
          label: action.label,
          onPress: canvasActionHandlers[action.id],
        }))}
        theme={theme}
      />

      {saveStatus !== 'idle' && (
        <Text style={[styles.saveStatus, { color: theme.textMuted }]}>
          {saveStatus === 'saving' ? 'Enregistrement…' : 'Enregistré'}
        </Text>
      )}

      <View
        ref={surfaceRef}
        onLayout={onSurfaceLayout}
        {...(IS_WEB ? {} : panResponder.panHandlers)}
        // @ts-expect-error react-native-web mouse event
        onMouseDown={handleBackgroundMouseDown}
        style={[
          styles.surface,
          { borderColor: theme.border, backgroundColor: theme.surface },
          dotGridStyle,
        ]}
      >
        <View
          style={[
            styles.world,
            {
              width: svgBox.w,
              height: svgBox.h,
              transformOrigin: '0 0',
              transform: [
                { translateX: view.x + svgBox.x * view.scale },
                { translateY: view.y + svgBox.y * view.scale },
                { scale: view.scale },
              ],
            },
          ]}
        >
          {/* Groupes (derrière les cartes et les liens) */}
          {groups.map((node) => {
            const c = canvasColor(node.color);
            const selected = selectedSet.has(node.id);
            const hovered = hoveredNodeId === node.id;
            const editing = editingNodeId === node.id;
            return (
              <View
                key={node.id}
                dataSet={{ canvasNodeId: node.id }}
                // @ts-expect-error react-native-web mouse events
                onMouseDown={(e) => startNodeDrag(node, e)}
                onMouseEnter={() => setHoveredNodeId(node.id)}
                onMouseLeave={() => setHoveredNodeId((cur) => (cur === node.id ? null : cur))}
                style={[
                  styles.group,
                  {
                    left: node.x - svgBox.x,
                    top: node.y - svgBox.y,
                    width: node.width,
                    height: node.height,
                    borderColor: selected ? theme.accent : (c ?? theme.border),
                    borderWidth: selected ? 2 : 1.5,
                    backgroundColor: `${c ?? theme.textMuted}14`,
                  },
                ]}
              >
                <Pressable
                  onPress={(e) => {
                    e.stopPropagation();
                    setSelectedNodeIds([node.id]);
                    setEditingNodeId(node.id);
                  }}
                  style={[styles.groupHeader, { backgroundColor: `${c ?? theme.accent}24` }]}
                >
                  {editing ? (
                    <TextInput
                      autoFocus
                      value={node.label ?? ''}
                      onChangeText={(val) =>
                        commitChange(
                          (prev) => ({
                            ...prev,
                            nodes: prev.nodes.map((n) => (n.id === node.id ? { ...n, label: val } : n)),
                          }),
                          { recordHistory: false },
                        )
                      }
                      onBlur={() => setEditingNodeId(null)}
                      placeholder="Nom du groupe"
                      placeholderTextColor={theme.textMuted}
                      style={[styles.groupLabelInput, { color: theme.text }]}
                    />
                  ) : (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Pressable
                        onPress={(e) => {
                          e.stopPropagation();
                          commitChange((prev) => toggleGroupCollapsed(prev, node.id));
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={isGroupCollapsed(node) ? 'Déplier le groupe' : 'Replier le groupe'}
                        hitSlop={6}
                      >
                        <Text style={{ color: c ?? theme.text, fontSize: 12 }}>{isGroupCollapsed(node) ? '▸' : '▾'}</Text>
                      </Pressable>
                      <Text style={[styles.groupLabel, { color: c ?? theme.text, flex: 1 }]} numberOfLines={1}>
                        🗂️ {node.label || 'Groupe'}
                        {isGroupCollapsed(node) ? '  (' + nodesInsideGroup(data, node.id).length + ')' : ''}
                      </Text>
                    </View>
                  )}
                </Pressable>

                {renderEdgeHandles(node, selected || hovered)}

                {IS_WEB && (selected || hovered) && !isGroupCollapsed(node) ? (
                  <View
                    // @ts-expect-error react-native-web mouse event
                    onMouseDown={(e) => startResizeDrag(node, e)}
                    style={[styles.resizeHandle, { borderColor: theme.accent, backgroundColor: theme.surface }]}
                  >
                    <Text style={{ fontSize: 10, color: theme.accent }}>↘</Text>
                  </View>
                ) : null}
              </View>
            );
          })}

          {/* Liens fléchés + prévisualisation + cadre de sélection */}
          <Svg
            width={svgBox.w}
            height={svgBox.h}
            viewBox={`${svgBox.x} ${svgBox.y} ${svgBox.w} ${svgBox.h}`}
            style={{ position: 'absolute', left: 0, top: 0 }}
            pointerEvents="box-none"
          >
            {edges.map((g) => {
              const isSelected = selectedEdgeId === g.id;
              const stroke = isSelected ? theme.accent : (g.color ?? edgeColor);
              return (
                <G key={g.id} dataSet={{ canvasEdgeId: g.id } as never}>
                  {/* Zone cliquable élargie et transparente */}
                  <Path
                    d={g.d}
                    stroke="transparent"
                    strokeWidth={14}
                    fill="none"
                    onPress={() => {
                      setSelectedEdgeId(g.id);
                      setSelectedNodeIds([]);
                      setContextMenu(null);
                    }}
                  />
                  <Path
                    d={g.d}
                    stroke={stroke}
                    strokeWidth={isSelected ? 3 : 2}
                    fill="none"
                    onPress={() => {
                      setSelectedEdgeId(g.id);
                      setSelectedNodeIds([]);
                      setContextMenu(null);
                    }}
                  />
                  {g.arrows.map((pts, i) => (
                    <Polygon key={i} points={pts} fill={stroke} />
                  ))}
                  {g.label ? (
                    <G
                      onPress={() => {
                        setSelectedEdgeId(g.id);
                        setSelectedNodeIds([]);
                      }}
                    >
                      <Rect
                        x={g.mid.x - Math.max(24, g.label.length * 3.8 + 10)}
                        y={g.mid.y - 11}
                        width={Math.max(48, g.label.length * 7.6 + 20)}
                        height={22}
                        rx={6}
                        fill={theme.surface}
                        stroke={isSelected ? theme.accent : stroke}
                        strokeWidth={1}
                      />
                      <SvgText
                        x={g.mid.x}
                        y={g.mid.y + 4}
                        fill={theme.text}
                        fontSize={11.5}
                        fontWeight="600"
                        textAnchor="middle"
                      >
                        {g.label}
                      </SvgText>
                    </G>
                  ) : null}
                </G>
              );
            })}

            {previewLine ? (
              <Path
                d={`M ${previewLine.x1} ${previewLine.y1} L ${previewLine.x2} ${previewLine.y2}`}
                stroke={theme.accent}
                strokeWidth={2.2}
                strokeDasharray="6 4"
                fill="none"
              />
            ) : null}

            {marqueeRect ? (
              <Rect
                x={marqueeRect.x}
                y={marqueeRect.y}
                width={marqueeRect.width}
                height={marqueeRect.height}
                fill={`${theme.accent}1f`}
                stroke={theme.accent}
                strokeWidth={1.5}
                strokeDasharray="5 3"
              />
            ) : null}
          </Svg>

          {/* Cartes (texte, note, média, lien web) */}
          {cards.map((node) => {
            const c = canvasColor(node.color);
            const selected = selectedSet.has(node.id);
            const hovered = hoveredNodeId === node.id;
            const editing = editingNodeId === node.id;
            const isImg = node.type === 'file' && typeof node.file === 'string' && isImageFile(node.file);
            const imgUri = isImg && node.file ? mediaDataUrls[node.file] : undefined;

            return (
              <View
                key={node.id}
                dataSet={{ canvasNodeId: node.id }}
                // @ts-expect-error react-native-web mouse events
                onMouseDown={(e) => startNodeDrag(node, e)}
                onMouseEnter={() => setHoveredNodeId(node.id)}
                onMouseLeave={() => setHoveredNodeId((cur) => (cur === node.id ? null : cur))}
                style={[
                  styles.card,
                  {
                    left: node.x - svgBox.x,
                    top: node.y - svgBox.y,
                    width: node.width,
                    height: node.height,
                    backgroundColor: theme.background,
                    borderColor: selected ? theme.accent : (c ?? theme.border),
                    borderWidth: selected ? 2 : 1.25,
                    borderTopWidth: c ? 4 : selected ? 2 : 1.25,
                    borderTopColor: c ?? (selected ? theme.accent : theme.border),
                  },
                ]}
              >
                <View style={[styles.cardHeader, { borderBottomColor: theme.border }]}>
                  <Text style={[styles.cardBadge, { color: c ?? theme.textMuted }]} numberOfLines={1}>
                    {node.type === 'text'
                      ? '📝 Texte'
                      : node.type === 'link'
                        ? '🌐 Lien web'
                        : isImg
                          ? '🖼️ Média'
                          : '📄 Note'}
                  </Text>
                  <View style={styles.cardActions}>
                    {node.type === 'text' && !editing ? (
                      <Pressable
                        onPress={(e) => {
                          e.stopPropagation();
                          setSelectedNodeIds([node.id]);
                          setEditingNodeId(node.id);
                        }}
                        accessibilityLabel="Éditer la carte"
                        style={styles.cardActionBtn}
                      >
                        <Text style={{ fontSize: 12, color: theme.textMuted }}>✏️</Text>
                      </Pressable>
                    ) : null}
                    <Pressable
                      onPress={(e) => {
                        e.stopPropagation();
                        commitChange((prev) => removeNodesCascade(prev, [node.id]));
                        setSelectedNodeIds((cur) => cur.filter((id) => id !== node.id));
                      }}
                      accessibilityLabel="Supprimer la carte"
                      style={styles.cardActionBtn}
                    >
                      <Text style={{ fontSize: 12, color: theme.textMuted }}>✕</Text>
                    </Pressable>
                  </View>
                </View>

                <View style={styles.cardBody}>
                  {node.type === 'text' ? (
                    editing ? (
                      <TextInput
                        autoFocus
                        multiline
                        value={node.text ?? ''}
                        onChangeText={(text) =>
                          commitChange(
                            (prev) => ({
                              ...prev,
                              nodes: prev.nodes.map((n) => (n.id === node.id ? { ...n, text } : n)),
                            }),
                            { recordHistory: false },
                          )
                        }
                        onBlur={() => setEditingNodeId(null)}
                        placeholder="Écris en Markdown (# Titre, **gras**, - liste)…"
                        placeholderTextColor={theme.textMuted}
                        style={[styles.cardInput, { color: theme.text }]}
                      />
                    ) : (
                      <Pressable
                        onPress={(e) => {
                          e.stopPropagation();
                          if (selected) setEditingNodeId(node.id);
                          else setSelectedNodeIds([node.id]);
                        }}
                        style={styles.cardTextScroll}
                      >
                        <CardMarkdown
                          text={node.text ?? ''}
                          collapsed={readCollapsedSections(node as { collapsedSections?: unknown })}
                          textColor={theme.text}
                          mutedColor={theme.textMuted}
                          accentColor={theme.accent}
                          onToggleSection={(section) =>
                            commitChange((prev) => ({
                              ...prev,
                              nodes: prev.nodes.map((n) => {
                                if (n.id !== node.id) return n;
                                const next = toggleCollapsedSection(readCollapsedSections(n as { collapsedSections?: unknown }), section);
                                const copy = { ...n } as CanvasNode & { collapsedSections?: string[] };
                                if (next) copy.collapsedSections = next;
                                else delete copy.collapsedSections;
                                return copy;
                              }),
                            }))
                          }
                          onToggleTask={(line) =>
                            commitChange((prev) => ({
                              ...prev,
                              nodes: prev.nodes.map((n) => (n.id === node.id ? { ...n, text: toggleTaskLine(n.text ?? '', line) } : n)),
                            }))
                          }
                        />
                      </Pressable>
                    )
                  ) : node.type === 'file' ? (
                    node.file && isModelFile(node.file) ? (
                      <View style={styles.mediaWrap}>
                        <ModelViewer relPath={node.file} />
                        <Text style={[styles.mediaCaption, { color: theme.textMuted }]} numberOfLines={1}>
                          {fileNodeLabel(node)}
                        </Text>
                      </View>
                    ) : isImg && imgUri ? (
                      <View style={styles.mediaWrap}>
                        <Image source={{ uri: imgUri }} style={styles.mediaImg} resizeMode="contain" />
                        <Text style={[styles.mediaCaption, { color: theme.textMuted }]} numberOfLines={1}>
                          {fileNodeLabel(node)}
                        </Text>
                      </View>
                    ) : (
                      <Pressable
                        onPress={(e) => {
                          e.stopPropagation();
                          if (node.file) onOpenNote(node.file);
                        }}
                        style={styles.fileCardBody}
                      >
                        <Text style={[styles.fileTitle, { color: theme.accent }]} numberOfLines={2}>
                          {isImg ? '🖼️ ' : '📄 '}
                          {fileNodeLabel(node)}
                        </Text>
                        <Text style={[styles.filePath, { color: theme.textMuted }]} numberOfLines={1}>
                          {node.file}
                        </Text>
                        {!isImg ? (
                          <Text style={[styles.fileHint, { color: theme.textMuted }]}>
                            Cliquer pour ouvrir la note ↗
                          </Text>
                        ) : null}
                      </Pressable>
                    )
                  ) : (
                    <Pressable
                      onPress={(e) => {
                        e.stopPropagation();
                        if (node.url) void Linking.openURL(node.url);
                      }}
                      style={styles.fileCardBody}
                    >
                      <Text style={[styles.fileTitle, { color: theme.accent }]} numberOfLines={2}>
                        🌐 {node.url?.replace(/^https?:\/\//, '') || 'Lien web'}
                      </Text>
                      <Text style={[styles.fileHint, { color: theme.textMuted }]}>Ouvrir dans le navigateur ↗</Text>
                    </Pressable>
                  )}
                </View>

                {renderEdgeHandles(node, selected || hovered)}

                {IS_WEB && (selected || hovered) ? (
                  <View
                    // @ts-expect-error react-native-web mouse event
                    onMouseDown={(e) => startResizeDrag(node, e)}
                    style={[styles.resizeHandle, { borderColor: theme.accent, backgroundColor: theme.surface }]}
                  >
                    <Text style={{ fontSize: 10, color: theme.accent }}>↘</Text>
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>

        {/* Message d'accueil utile sur toile vide */}
        {loaded && data.nodes.length === 0 ? (
          <View style={styles.emptyOverlay} pointerEvents="box-none">
            <View style={[styles.emptyCard, { backgroundColor: theme.background, borderColor: theme.border }]}>
              <Text style={[styles.emptyTitle, { color: theme.text }]}>🎨 Toile vierge</Text>
              <Text style={[styles.emptyDesc, { color: theme.textMuted }]}>
                Double-clique sur le fond pour créer une carte texte, glisse une note depuis l’explorateur, ou démarre ci-dessous :
              </Text>
              <View style={styles.emptyButtons}>
                <Pressable
                  onPress={() => addTextCardAt()}
                  style={[styles.emptyBtn, { backgroundColor: `${theme.accent}1a`, borderColor: `${theme.accent}55` }]}
                >
                  <Text style={[styles.emptyBtnText, { color: theme.accent }]}>📝 Carte texte</Text>
                </Pressable>
                <Pressable
                  onPress={() => openNotePicker()}
                  style={[styles.emptyBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}
                >
                  <Text style={[styles.emptyBtnText, { color: theme.text }]}>📄 Note du coffre</Text>
                </Pressable>
                <Pressable
                  onPress={() => addGroupCardAt()}
                  style={[styles.emptyBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}
                >
                  <Text style={[styles.emptyBtnText, { color: theme.text }]}>🗂️ Groupe</Text>
                </Pressable>
              </View>
            </View>
          </View>
        ) : null}

        {/* Barre flottante pour la sélection de cartes */}
        {selectedNodeIds.length > 0 && !selectedEdge ? (
          <View
            // @ts-expect-error react-native-web stop propagation
            onMouseDown={(e: { stopPropagation: () => void }) => e.stopPropagation()}
            style={[styles.floatingBar, { backgroundColor: theme.background, borderColor: theme.border }]}
          >
            <Text style={[styles.floatingLabel, { color: theme.textMuted }]}>
              {selectedNodeIds.length} élément{selectedNodeIds.length > 1 ? 's' : ''}
            </Text>
            <View style={styles.colorRow}>
              <Pressable
                onPress={() => commitChange((prev) => updateNodesColor(prev, selectedNodeIds, undefined))}
                accessibilityLabel="Couleur par défaut"
                style={[styles.colorDot, { backgroundColor: theme.surface, borderColor: theme.border }]}
              >
                <Text style={{ fontSize: 10, color: theme.textMuted }}>∅</Text>
              </Pressable>
              {CANVAS_COLOR_KEYS.map((key) => (
                <Pressable
                  key={key}
                  onPress={() => commitChange((prev) => updateNodesColor(prev, selectedNodeIds, key))}
                  accessibilityLabel={`Couleur ${key}`}
                  style={[styles.colorDot, { backgroundColor: CANVAS_PRESET_COLORS[key], borderColor: theme.background }]}
                />
              ))}
            </View>
            <View style={styles.customColorRow}>
              {IS_WEB ? (
                <input
                  type="color"
                  aria-label="Couleur personnalisée"
                  value={customHexValue ?? '#4f46e5'}
                  onChange={(e: { target: { value: string } }) => {
                    const hex = normalizeHexColor(e.target.value);
                    if (!hex) return;
                    setCustomHex(hex);
                    commitChange((prev) => updateNodesColor(prev, selectedNodeIds, hex));
                  }}
                  style={{ width: 24, height: 22, padding: 0, border: 'none', background: 'transparent', cursor: 'pointer' }}
                />
              ) : null}
              <TextInput
                value={customHex}
                onChangeText={setCustomHex}
                placeholder="#hex"
                placeholderTextColor={theme.textMuted}
                accessibilityLabel="Couleur personnalisée (hex)"
                autoCapitalize="none"
                onSubmitEditing={() => {
                  if (customHexValue) commitChange((prev) => updateNodesColor(prev, selectedNodeIds, customHexValue));
                }}
                style={[styles.hexInput, { color: theme.text, borderColor: customHex && !customHexValue ? theme.danger : theme.border }]}
              />
              <Pressable
                disabled={!customHexValue}
                onPress={() => {
                  if (customHexValue) commitChange((prev) => updateNodesColor(prev, selectedNodeIds, customHexValue));
                }}
                accessibilityLabel="Appliquer la couleur personnalisée"
                style={[styles.colorDot, { backgroundColor: customHexValue ?? theme.surface, borderColor: theme.border, opacity: customHexValue ? 1 : 0.5 }]}
              >
                <Text style={{ fontSize: 10, color: '#fff' }}>✓</Text>
              </Pressable>
            </View>
            <Pressable
              onPress={() => handleDuplicateSelected()}
              style={[styles.floatingBtn, { borderColor: theme.border }]}
            >
              <Text style={{ color: theme.text, fontSize: 12 }}>⧉ Dupliquer</Text>
            </Pressable>
            <Pressable
              onPress={handleDeleteSelected}
              style={[styles.floatingBtn, { borderColor: `${theme.danger}66` }]}
            >
              <Text style={{ color: theme.danger, fontSize: 12 }}>🗑️ Supprimer</Text>
            </Pressable>
          </View>
        ) : null}

        {/* Barre flottante d'édition du lien sélectionné */}
        {selectedEdge ? (
          <View
            // @ts-expect-error react-native-web stop propagation
            onMouseDown={(e: { stopPropagation: () => void }) => e.stopPropagation()}
            style={[styles.floatingBar, { backgroundColor: theme.background, borderColor: theme.accent }]}
          >
            <TextInput
              value={selectedEdge.label ?? ''}
              onChangeText={(label) =>
                commitChange((prev) => updateEdge(prev, selectedEdge.id, { label: label || undefined }), {
                  recordHistory: false,
                })
              }
              placeholder="Nom du lien…"
              placeholderTextColor={theme.textMuted}
              accessibilityLabel="Nom du lien"
              style={[styles.edgeLabelInput, { color: theme.text, borderColor: theme.border, backgroundColor: theme.surface }]}
            />
            {(['forward', 'backward', 'both', 'none'] as EdgeDirection[]).map((dir) => {
              const active = getEdgeDirection(selectedEdge) === dir;
              const symbol = dir === 'forward' ? '→' : dir === 'backward' ? '←' : dir === 'both' ? '↔' : '—';
              return (
                <Pressable
                  key={dir}
                  onPress={() => commitChange((prev) => setEdgeDirection(prev, selectedEdge.id, dir))}
                  style={[
                    styles.dirBtn,
                    {
                      borderColor: active ? theme.accent : theme.border,
                      backgroundColor: active ? `${theme.accent}22` : theme.surface,
                    },
                  ]}
                >
                  <Text style={{ color: active ? theme.accent : theme.text, fontWeight: '700', fontSize: 12 }}>
                    {symbol}
                  </Text>
                </Pressable>
              );
            })}
            <View style={styles.colorRow}>
              <Pressable
                onPress={() => commitChange((prev) => updateEdge(prev, selectedEdge.id, { color: undefined }))}
                style={[styles.colorDot, { backgroundColor: theme.surface, borderColor: theme.border }]}
              >
                <Text style={{ fontSize: 10, color: theme.textMuted }}>∅</Text>
              </Pressable>
              {CANVAS_COLOR_KEYS.map((key) => (
                <Pressable
                  key={key}
                  onPress={() => commitChange((prev) => updateEdge(prev, selectedEdge.id, { color: key }))}
                  style={[styles.colorDot, { backgroundColor: CANVAS_PRESET_COLORS[key], borderColor: theme.background }]}
                />
              ))}
            </View>
            <View style={styles.customColorRow}>
              {IS_WEB ? (
                <input
                  type="color"
                  aria-label="Couleur personnalisée"
                  value={customHexValue ?? '#4f46e5'}
                  onChange={(e: { target: { value: string } }) => {
                    const hex = normalizeHexColor(e.target.value);
                    if (!hex) return;
                    setCustomHex(hex);
                    commitChange((prev) => updateEdge(prev, selectedEdge.id, { color: hex }));
                  }}
                  style={{ width: 24, height: 22, padding: 0, border: 'none', background: 'transparent', cursor: 'pointer' }}
                />
              ) : null}
              <TextInput
                value={customHex}
                onChangeText={setCustomHex}
                placeholder="#hex"
                placeholderTextColor={theme.textMuted}
                accessibilityLabel="Couleur personnalisée (hex)"
                autoCapitalize="none"
                onSubmitEditing={() => {
                  if (customHexValue) commitChange((prev) => updateEdge(prev, selectedEdge.id, { color: customHexValue }));
                }}
                style={[styles.hexInput, { color: theme.text, borderColor: customHex && !customHexValue ? theme.danger : theme.border }]}
              />
              <Pressable
                disabled={!customHexValue}
                onPress={() => {
                  if (customHexValue) commitChange((prev) => updateEdge(prev, selectedEdge.id, { color: customHexValue }));
                }}
                accessibilityLabel="Appliquer la couleur personnalisée"
                style={[styles.colorDot, { backgroundColor: customHexValue ?? theme.surface, borderColor: theme.border, opacity: customHexValue ? 1 : 0.5 }]}
              >
                <Text style={{ fontSize: 10, color: '#fff' }}>✓</Text>
              </Pressable>
            </View>
            <Pressable
              onPress={handleDeleteSelected}
              style={[styles.floatingBtn, { borderColor: `${theme.danger}66` }]}
            >
              <Text style={{ color: theme.danger, fontSize: 12 }}>🗑️</Text>
            </Pressable>
          </View>
        ) : null}

        {/* Contrôles bas-droite : mode Main/Sélection + Zoom + Tout afficher */}
        <View
          // @ts-expect-error react-native-web stop propagation
          onMouseDown={(e: { stopPropagation: () => void }) => e.stopPropagation()}
          style={[styles.bottomControls, { backgroundColor: theme.background, borderColor: theme.border }]}
        >
          {IS_WEB ? (
            <>
              <Pressable
                onPress={() => setToolMode('pan')}
                accessibilityLabel="Mode panoramique"
                style={[
                  styles.ctrlBtn,
                  toolMode === 'pan' && { backgroundColor: `${theme.accent}22`, borderRadius: 6 },
                ]}
              >
                <Text style={{ color: toolMode === 'pan' ? theme.accent : theme.textMuted, fontSize: 13 }}>✋</Text>
              </Pressable>
              <Pressable
                onPress={() => setToolMode('select')}
                accessibilityLabel="Mode sélection multiple au cadre"
                style={[
                  styles.ctrlBtn,
                  toolMode === 'select' && { backgroundColor: `${theme.accent}22`, borderRadius: 6 },
                ]}
              >
                <Text style={{ color: toolMode === 'select' ? theme.accent : theme.textMuted, fontSize: 13 }}>⬚</Text>
              </Pressable>
              <View style={[styles.ctrlSep, { backgroundColor: theme.border }]} />
            </>
          ) : null}
          <Pressable onPress={() => zoomBy(1 / 1.2)} accessibilityLabel="Dézoomer" style={styles.ctrlBtn}>
            <Text style={{ color: theme.text, fontSize: 15 }}>−</Text>
          </Pressable>
          <Text style={[styles.zoomPct, { color: theme.textMuted }]}>{Math.round(view.scale * 100)} %</Text>
          <Pressable onPress={() => zoomBy(1.2)} accessibilityLabel="Zoomer" style={styles.ctrlBtn}>
            <Text style={{ color: theme.text, fontSize: 15 }}>+</Text>
          </Pressable>
          <Pressable onPress={handleFitAll} accessibilityLabel="Tout afficher" style={styles.ctrlBtn}>
            <Text style={{ color: theme.text, fontSize: 14 }}>⊡</Text>
          </Pressable>
        </View>
      </View>

      {/* Menu contextuel au clic droit (thématisé) */}
      {contextMenu ? (
        <Modal transparent visible animationType="fade" onRequestClose={() => setContextMenu(null)}>
          <Pressable style={styles.ctxBackdrop} onPress={() => setContextMenu(null)}>
            <View
              style={[
                styles.ctxCard,
                {
                  left: Math.max(10, Math.min(contextMenu.clientX, (typeof window !== 'undefined' ? window.innerWidth : 900) - 230)),
                  top: Math.max(10, Math.min(contextMenu.clientY, (typeof window !== 'undefined' ? window.innerHeight : 700) - 260)),
                  backgroundColor: theme.surface,
                  borderColor: theme.border,
                },
              ]}
            >
              {contextMenu.kind === 'background' ? (
                <>
                  <Pressable
                    onPress={() => {
                      addTextCardAt({ x: contextMenu.worldX - 120, y: contextMenu.worldY - 65 });
                      setContextMenu(null);
                    }}
                    style={styles.ctxItem}
                  >
                    <Text style={{ color: theme.text, fontSize: 13 }}>📝 Nouvelle carte texte</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      openNotePicker({ x: contextMenu.worldX - 120, y: contextMenu.worldY - 65 });
                      setContextMenu(null);
                    }}
                    style={styles.ctxItem}
                  >
                    <Text style={{ color: theme.text, fontSize: 13 }}>📄 Ajouter une note</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      openMediaPicker({ x: contextMenu.worldX - 120, y: contextMenu.worldY - 65 });
                      setContextMenu(null);
                    }}
                    style={styles.ctxItem}
                  >
                    <Text style={{ color: theme.text, fontSize: 13 }}>🖼️ Ajouter un média</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      openLinkModal({ x: contextMenu.worldX - 130, y: contextMenu.worldY - 65 });
                      setContextMenu(null);
                    }}
                    style={styles.ctxItem}
                  >
                    <Text style={{ color: theme.text, fontSize: 13 }}>🌐 Ajouter un lien web</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      addGroupCardAt({ x: contextMenu.worldX - 200, y: contextMenu.worldY - 120 });
                      setContextMenu(null);
                    }}
                    style={styles.ctxItem}
                  >
                    <Text style={{ color: theme.text, fontSize: 13 }}>🗂️ Nouveau groupe</Text>
                  </Pressable>
                  <View style={[styles.ctxDivider, { backgroundColor: theme.border }]} />
                  <Pressable
                    onPress={() => {
                      handleFitAll();
                      setContextMenu(null);
                    }}
                    style={styles.ctxItem}
                  >
                    <Text style={{ color: theme.text, fontSize: 13 }}>⊡ Tout afficher</Text>
                  </Pressable>
                </>
              ) : contextMenu.kind === 'node' ? (
                <>
                  <View style={[styles.colorRow, { paddingHorizontal: 10, paddingVertical: 6 }]}>
                    <Pressable
                      onPress={() => {
                        commitChange((prev) => updateNodesColor(prev, selectedNodeIds, undefined));
                        setContextMenu(null);
                      }}
                      style={[styles.colorDot, { backgroundColor: theme.background, borderColor: theme.border }]}
                    >
                      <Text style={{ fontSize: 10, color: theme.textMuted }}>∅</Text>
                    </Pressable>
                    {CANVAS_COLOR_KEYS.map((key) => (
                      <Pressable
                        key={key}
                        onPress={() => {
                          commitChange((prev) => updateNodesColor(prev, selectedNodeIds, key));
                          setContextMenu(null);
                        }}
                        style={[styles.colorDot, { backgroundColor: CANVAS_PRESET_COLORS[key], borderColor: theme.surface }]}
                      />
                    ))}
                  </View>
                  <View style={[styles.colorRow, { paddingHorizontal: 10, paddingBottom: 6 }]}>
                    <TextInput
                      value={customHex}
                      onChangeText={setCustomHex}
                      placeholder="#couleur libre"
                      placeholderTextColor={theme.textMuted}
                      accessibilityLabel="Couleur personnalisée (hex)"
                      autoCapitalize="none"
                      onSubmitEditing={() => {
                        if (customHexValue) commitChange((prev) => updateNodesColor(prev, selectedNodeIds, customHexValue));
                        setContextMenu(null);
                      }}
                      style={[styles.hexInput, { flex: 1, color: theme.text, borderColor: theme.border }]}
                    />
                    <Pressable
                      disabled={!customHexValue}
                      onPress={() => {
                        if (customHexValue) commitChange((prev) => updateNodesColor(prev, selectedNodeIds, customHexValue));
                        setContextMenu(null);
                      }}
                      style={[styles.colorDot, { backgroundColor: customHexValue ?? theme.background, borderColor: theme.border }]}
                    >
                      <Text style={{ fontSize: 10, color: '#fff' }}>✓</Text>
                    </Pressable>
                  </View>
                  <View style={[styles.ctxDivider, { backgroundColor: theme.border }]} />
                  {data.nodes.find((n) => n.id === contextMenu.nodeId)?.type === 'group' ? (
                    <Pressable
                      onPress={() => {
                        const gid = contextMenu.nodeId;
                        commitChange((prev) => toggleGroupCollapsed(prev, gid));
                        setContextMenu(null);
                      }}
                      style={styles.ctxItem}
                    >
                      <Text style={{ color: theme.text, fontSize: 13 }}>
                        {isGroupCollapsed(data.nodes.find((n) => n.id === contextMenu.nodeId)!) ? '▸ Déplier le groupe' : '▾ Replier le groupe'}
                      </Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPress={() => {
                      handleDuplicateSelected();
                      setContextMenu(null);
                    }}
                    style={styles.ctxItem}
                  >
                    <Text style={{ color: theme.text, fontSize: 13 }}>⧉ Dupliquer</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      handleDeleteSelected();
                      setContextMenu(null);
                    }}
                    style={styles.ctxItem}
                  >
                    <Text style={{ color: theme.danger, fontSize: 13 }}>🗑️ Supprimer</Text>
                  </Pressable>
                </>
              ) : (
                <>
                  <Pressable
                    onPress={() => {
                      setSelectedEdgeId(contextMenu.edgeId);
                      setContextMenu(null);
                    }}
                    style={styles.ctxItem}
                  >
                    <Text style={{ color: theme.text, fontSize: 13 }}>✏️ Nommer / modifier le lien</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      const edge = data.edges.find((e) => e.id === contextMenu.edgeId);
                      if (edge) {
                        const dir = getEdgeDirection(edge);
                        const flipped: EdgeDirection = dir === 'forward' ? 'backward' : dir === 'backward' ? 'forward' : 'both';
                        commitChange((prev) => setEdgeDirection(prev, edge.id, flipped));
                      }
                      setContextMenu(null);
                    }}
                    style={styles.ctxItem}
                  >
                    <Text style={{ color: theme.text, fontSize: 13 }}>⇄ Inverser le sens</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      commitChange((prev) => removeEdge(prev, contextMenu.edgeId));
                      setSelectedEdgeId(null);
                      setContextMenu(null);
                    }}
                    style={styles.ctxItem}
                  >
                    <Text style={{ color: theme.danger, fontSize: 13 }}>🗑️ Supprimer le lien</Text>
                  </Pressable>
                </>
              )}
            </View>
          </Pressable>
        </Modal>
      ) : null}

      {/* Modale de sélection (Note du coffre / Média / Lien web) */}
      {pickerModal ? (
        <Modal transparent visible animationType="fade" onRequestClose={() => setPickerModal(null)}>
          <Pressable style={styles.modalBackdrop} onPress={() => setPickerModal(null)}>
            <Pressable
              onPress={(e) => e.stopPropagation()}
              style={[styles.modalCard, { backgroundColor: theme.surface, borderColor: theme.border }]}
            >
              <Text style={[styles.modalTitle, { color: theme.text }]}>
                {pickerModal.kind === 'note'
                  ? '📄 Ajouter une note du coffre'
                  : pickerModal.kind === 'media'
                    ? '🖼️ Ajouter une image ou un média'
                    : '🌐 Ajouter un lien web'}
              </Text>

              {pickerModal.kind === 'link' ? (
                <View style={{ gap: 10 }}>
                  <TextInput
                    autoFocus
                    value={linkInput}
                    onChangeText={setLinkInput}
                    placeholder="https://exemple.fr"
                    placeholderTextColor={theme.textMuted}
                    onSubmitEditing={() => {
                      if (!linkInput.trim()) return;
                      const pos = viewCenterWorld(pickerModal.at);
                      const id = makeId();
                      commitChange((prev) => ({ ...prev, nodes: [...prev.nodes, createLinkNode(id, pos.x, pos.y, linkInput)] }));
                      setSelectedNodeIds([id]);
                      setPickerModal(null);
                    }}
                    style={[styles.modalInput, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]}
                  />
                  <View style={styles.modalActions}>
                    <Pressable onPress={() => setPickerModal(null)} style={[styles.modalBtn, { borderColor: theme.border }]}>
                      <Text style={{ color: theme.textMuted }}>Annuler</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        if (!linkInput.trim()) return;
                        const pos = viewCenterWorld(pickerModal.at);
                        const id = makeId();
                        commitChange((prev) => ({ ...prev, nodes: [...prev.nodes, createLinkNode(id, pos.x, pos.y, linkInput)] }));
                        setSelectedNodeIds([id]);
                        setPickerModal(null);
                      }}
                      style={[styles.modalBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                    >
                      <Text style={{ color: '#fff', fontWeight: '600' }}>Ajouter</Text>
                    </Pressable>
                  </View>
                </View>
              ) : (
                <View style={{ gap: 8 }}>
                  <TextInput
                    autoFocus
                    value={pickerQuery}
                    onChangeText={setPickerQuery}
                    placeholder={
                      pickerModal.kind === 'media'
                        ? 'Rechercher une image ou un média…'
                        : 'Rechercher une note du coffre…'
                    }
                    placeholderTextColor={theme.textMuted}
                    style={[styles.modalInput, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]}
                  />
                  <ScrollView style={styles.pickerList}>
                    {pickerEntries.length === 0 ? (
                      <Text style={{ color: theme.textMuted, fontSize: 13, paddingVertical: 12, textAlign: 'center' }}>
                        {pickerModal.kind === 'media'
                          ? 'Aucun fichier média trouvé dans ce coffre.'
                          : 'Aucune note trouvée.'}
                      </Text>
                    ) : (
                      pickerEntries.map((entry) => (
                        <Pressable
                          key={entry.relPath}
                          onPress={() => {
                            const pos = viewCenterWorld(pickerModal.at);
                            const id = makeId();
                            commitChange((prev) => ({
                              ...prev,
                              nodes: [...prev.nodes, createFileNode(id, pos.x, pos.y, entry.relPath, entry.name)],
                            }));
                            setSelectedNodeIds([id]);
                            setPickerModal(null);
                          }}
                          style={({ pressed }) => [
                            styles.pickerRow,
                            { borderBottomColor: theme.border },
                            pressed && { backgroundColor: `${theme.accent}1f` },
                          ]}
                        >
                          <Text style={[styles.pickerName, { color: theme.text }]} numberOfLines={1}>
                            {pickerModal.kind === 'media' ? '🖼️ ' : '📄 '}
                            {entry.name}
                          </Text>
                          <Text style={[styles.pickerPath, { color: theme.textMuted }]} numberOfLines={1}>
                            {entry.relPath}
                          </Text>
                        </Pressable>
                      ))
                    )}
                  </ScrollView>
                  <View style={styles.modalActions}>
                    <Pressable onPress={() => setPickerModal(null)} style={[styles.modalBtn, { borderColor: theme.border }]}>
                      <Text style={{ color: theme.textMuted }}>Fermer</Text>
                    </Pressable>
                  </View>
                </View>
              )}
            </Pressable>
          </Pressable>
        </Modal>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, gap: 6 },
  saveStatus: { fontSize: 11, paddingHorizontal: 4 },
  surface: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    overflow: 'hidden',
    position: 'relative',
  },
  world: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  group: {
    position: 'absolute',
    borderRadius: 12,
    borderStyle: 'dashed',
  },
  groupHeader: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderTopLeftRadius: 10,
    borderTopRightRadius: 10,
  },
  groupLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  groupLabelInput: {
    fontSize: 13,
    fontWeight: '700',
    padding: 0,
  },
  card: {
    position: 'absolute',
    borderRadius: 10,
    overflow: 'visible',
    ...(IS_WEB
      ? ({ boxShadow: '0 4px 14px rgba(0,0,0,0.08)' } as unknown as object)
      : { elevation: 3 }),
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderBottomWidth: 1,
  },
  cardBadge: {
    fontSize: 11,
    fontWeight: '600',
    flex: 1,
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  cardActionBtn: {
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  cardBody: {
    flex: 1,
    padding: 9,
    overflow: 'hidden',
  },
  cardTextScroll: {
    flex: 1,
  },
  cardInput: {
    flex: 1,
    fontSize: 13,
    textAlignVertical: 'top',
    padding: 0,
  },
  fileCardBody: {
    flex: 1,
    justifyContent: 'center',
    gap: 4,
  },
  fileTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  filePath: {
    fontSize: 11,
  },
  fileHint: {
    fontSize: 11,
    marginTop: 2,
  },
  mediaWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  mediaImg: {
    width: '100%',
    flex: 1,
    borderRadius: 6,
  },
  mediaCaption: {
    fontSize: 11,
  },
  edgeHandle: {
    position: 'absolute',
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    zIndex: 10,
  },
  handleTop: { top: -6, left: '50%', marginLeft: -6 },
  handleBottom: { bottom: -6, left: '50%', marginLeft: -6 },
  handleLeft: { left: -6, top: '50%', marginTop: -6 },
  handleRight: { right: -6, top: '50%', marginTop: -6 },
  resizeHandle: {
    position: 'absolute',
    right: -5,
    bottom: -5,
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 12,
  },
  emptyOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  emptyCard: {
    maxWidth: 420,
    borderWidth: 1,
    borderRadius: 14,
    padding: 18,
    gap: 10,
    alignItems: 'center',
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  emptyDesc: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
  emptyButtons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 4,
  },
  emptyBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  emptyBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  floatingBar: {
    position: 'absolute',
    top: 12,
    alignSelf: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    ...(IS_WEB
      ? ({ boxShadow: '0 6px 20px rgba(0,0,0,0.14)' } as unknown as object)
      : { elevation: 5 }),
  },
  floatingLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  floatingBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  edgeLabelInput: {
    width: 150,
    fontSize: 12.5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  dirBtn: {
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  colorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  customColorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  hexInput: {
    width: 72,
    fontSize: 12,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  colorDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomControls: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
  },
  ctrlBtn: {
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  ctrlSep: {
    width: 1,
    height: 16,
    marginHorizontal: 3,
  },
  zoomPct: {
    fontSize: 12,
    minWidth: 42,
    textAlign: 'center',
  },
  ctxBackdrop: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  ctxCard: {
    position: 'absolute',
    width: 215,
    borderRadius: 11,
    borderWidth: 1,
    paddingVertical: 5,
    ...(IS_WEB
      ? ({ boxShadow: '0 10px 26px rgba(0,0,0,0.18)' } as unknown as object)
      : { elevation: 8 }),
  },
  ctxItem: {
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  ctxDivider: {
    height: 1,
    marginVertical: 4,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: '#00000055',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 440,
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
    gap: 10,
  },
  modalTitle: {
    fontSize: 15.5,
    fontWeight: '700',
  },
  modalInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13.5,
  },
  pickerList: {
    maxHeight: 280,
  },
  pickerRow: {
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderBottomWidth: 1,
    gap: 2,
  },
  pickerName: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  pickerPath: {
    fontSize: 11.5,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 4,
  },
  modalBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
});
