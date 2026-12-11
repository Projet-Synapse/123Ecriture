import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Svg, { Line, Text as SvgText } from 'react-native-svg';

import { ChoiceChips } from '../editors/graph/ChoiceChips';
import { GraphNodeShape } from '../editors/graph/GraphNodeShape';
import { hitTestNodes } from '../../lib/graph/graphHit';
import { normalizeGraphGroups } from '../../lib/graph/graphGroups';
import { baseLook, nodeLook } from '../../lib/graph/graphHighlight';
import { folderColor } from '../../lib/graph/graphModel';
import { normalizeGraphSettings, resolveNodeShape, withLocalGraph } from '../../lib/graph/graphSettings';
import {
  BUTTON_ZOOM_STEP,
  ORIGIN,
  panBy,
  pinchTo,
  touchCenter,
  touchDistance,
  wheelZoomFactor,
  zoomAtPoint,
  type PinchStart,
  type Point,
  type Viewport,
} from '../../lib/graph/graphViewport';
import {
  computeLocalSubgraph,
  layoutLocalGraph,
  LOCAL_GRAPH_DEPTHS,
  MAX_LOCAL_NOTES,
  resolveLocalGraphOptions,
  type LocalGraphData,
  type LocalGraphNode,
} from '../../lib/graph/localGraph';
import { groupsNeedContent, loadLocalGraphData, localGraphDataFromIndex, refreshFromContent } from '../../lib/graph/localGraphIndex';
import { useVaultLinkIndex } from '../../lib/linkIndex';
import { usePreferences } from '../../preferences/PreferencesContext';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/vault/LocalGraphPanel.tsx — « Graphe local » de la barre latérale droite
//////////////////////////////////////////////////////////////////////////////
//
// Section REPLIABLE au pied de la barre latérale droite de l'éditeur (voir
// RightSidebar.tsx) : le graphe de ce qui est lié à la note ouverte — liens
// entrants et sortants jusqu'à 3 niveaux, tags et pièces jointes en option —
// l'équivalent du « graphe local » d'Obsidian. Se met à jour quand on change
// de note ; un appui sur un nœud ouvre la note, « Graphe complet » ouvre la
// vue graphique centrée (focus) sur cette note.
//
// Invariants du fichier :
//   • LÉGER : la section repliée ne rend qu'un en-tête (LocalGraphBody n'est
//     pas monté : ni lecture du coffre, ni calcul, ni dessin). Ouverte, elle
//     lit les notes UNE fois (index en cache, lib/graph/localGraphIndex.ts),
//     recalcule le sous-graphe seulement quand la note, les réglages ou
//     l'index changent, et ne retouche l'index que si les liens / tags /
//     pièces jointes de la note ouverte ont changé, 800 ms après la dernière
//     frappe — jamais à chaque frappe.
//   • STYLE de la vue graphique principale : couleurs des groupes
//     (preferences.graphGroups), sinon couleur du dossier ; formes (par
//     note, propriété `forme`, groupe, forme globale) ; note centrale mise
//     en évidence comme la « note active » (graphHighlight.ts) ; mêmes arêtes.
//     Tags = losanges, pièces jointes = carrés.
//   • Zoom (molette sur PC, pincement, boutons) et déplacement au glisser
//     comme la vue principale (lib/graph/graphViewport.ts). Les nœuds ne se
//     déplacent pas (pas d'épingle ici).
//   • Réglages (ouverte, profondeur, tags, pièces jointes) dans
//     preferences.graphSettings.localGraph, donc conservés d'une session à
//     l'autre.
//
//////////////////////////////////////////////////////////////////////////////

const DEPTH_OPTIONS = LOCAL_GRAPH_DEPTHS.map(String) as readonly string[];
const DEPTH_LABELS: Record<string, string> = Object.fromEntries(DEPTH_OPTIONS.map((d) => [d, d]));
const EDGE_COLOR = '#c98a9a';
const TAG_COLOR = '#3e8fd6';
const ATTACHMENT_COLOR = '#978365';
const CONTENT_DEBOUNCE_MS = 800;
const LOAD_DEBOUNCE_MS = 400;
// Réglage de taille identique au défaut de la vue graphique (nodeScale 0,63).
const NODE_SCALE = 0.5 + 0.63;
const MAX_FIT_SCALE = 1.6;
// Place laissée à droite pour les noms (le plus long est tronqué par le cadre sinon).
const LABEL_ROOM = 56;
const INITIAL_VIEW: Viewport = { zoom: 1, pan: { x: 0, y: 0 } };

type Props = {
  theme: Theme;
  // Identifiant du coffre actif (cache de l'index) et son arborescence.
  vaultKey: string | null;
  tree: VaultTreeNode[];
  // Note ouverte (chemin relatif) et son texte actuel dans l'éditeur.
  activePath: string | null;
  activeContent: string;
  onOpenNote: (relPath: string) => void;
  // « Graphe complet » : vue graphique centrée sur la note, à la profondeur choisie.
  onOpenFullGraph: (relPath: string, depth: number) => void;
};

export function LocalGraphPanel(props: Props) {
  const { theme } = props;
  const { preferences, updateGraphSettings } = usePreferences();
  const graphSettings = useMemo(() => normalizeGraphSettings(preferences.graphSettings), [preferences.graphSettings]);
  const options = resolveLocalGraphOptions(graphSettings.localGraph);
  return (
    <View style={[styles.section, { borderColor: theme.border }]}>
      <Pressable
        onPress={() => void updateGraphSettings((cur) => withLocalGraph(cur, { open: !options.open }))}
        accessibilityRole="button"
        accessibilityLabel="Graphe local"
        accessibilityState={{ expanded: options.open }}
        style={styles.header}
      >
        <Text style={{ color: theme.textMuted, fontSize: 12, width: 14 }}>{options.open ? '▾' : '▸'}</Text>
        <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13, flex: 1 }}>🕸️ Graphe local</Text>
      </Pressable>
      {options.open && <LocalGraphBody {...props} />}
    </View>
  );
}

//////// Corps (monté seulement section ouverte) ////////////////////////////

function LocalGraphBody({ theme, vaultKey, tree, activePath, activeContent, onOpenNote, onOpenFullGraph }: Props) {
  const { preferences, updateGraphSettings } = usePreferences();
  const graphSettings = useMemo(() => normalizeGraphSettings(preferences.graphSettings), [preferences.graphSettings]);
  const groups = useMemo(() => normalizeGraphGroups(preferences.graphGroups), [preferences.graphGroups]);
  // Clé de contenu : un changement d'AUTRE préférence (profondeur, tags…)
  // refait un tableau de groupes tout neuf, sans qu'il faille relire l'index.
  const groupsKey = JSON.stringify(groups);
  const options = resolveLocalGraphOptions(graphSettings.localGraph);
  const { height: windowHeight } = useWindowDimensions();
  const boxHeight = Math.round(Math.max(180, Math.min(300, windowHeight * 0.35)));

  // 1. Index du coffre (lecture UNE fois, en cache), annulé si on referme.
  const [readData, setData] = useState<LocalGraphData | null>(null);
  // INDEX DES LIENS de l'app (lib/linkIndex) : graphe local sans aucune
  // lecture de fichier, disponible dès le cache — sauf si un groupe de
  // couleur interroge le contenu des notes (lecture comme avant).
  const linkIndex = useVaultLinkIndex();
  const indexMode = !groupsNeedContent(groups);
  const indexData = useMemo(
    () => (indexMode && linkIndex.files.length > 0 ? localGraphDataFromIndex(linkIndex, groups) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `groups` suivi par son texte
    [indexMode, linkIndex, groupsKey],
  );
  const data = indexMode ? indexData : readData;
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const treeRef = useRef(tree);
  const groupsRef = useRef(groups);
  useEffect(() => {
    treeRef.current = tree;
    groupsRef.current = groups;
  });
  const first = useRef(true);
  useEffect(() => {
    const vault = typeof window === 'undefined' ? undefined : window.vault;
    if (!vault?.readNote || tree.length === 0 || indexMode) {
      return;
    }
    const control = new AbortController();
    const timer = setTimeout(
      () => {
        first.current = false;
        setLoading(true);
        loadLocalGraphData({
          vaultKey: vaultKey ?? 'default',
          tree,
          readNote: (relPath) => vault.readNote(relPath),
          groups: groupsRef.current,
          signal: control.signal,
        }).then(
          (next) => {
            setData(next);
            setLoadError(null);
            setLoading(false);
          },
          (error: unknown) => {
            if (error instanceof Error && error.name === 'AbortError') return;
            setLoadError(error instanceof Error ? error.message : String(error));
            setLoading(false);
          },
        );
      },
      first.current ? 0 : LOAD_DEBOUNCE_MS,
    );
    return () => {
      clearTimeout(timer);
      control.abort();
    };
  }, [vaultKey, tree, groupsKey, retry, indexMode]);

  // 2. La note ouverte est modifiée dans l'éditeur : son index n'est retouché
  //    que si ses liens / tags / pièces jointes ont changé, après un délai.
  useEffect(() => {
    if (indexMode || !data || !activePath) return;
    const timer = setTimeout(() => {
      const next = refreshFromContent(data, treeRef.current, activePath, activeContent, groupsRef.current);
      if (next !== data) setData(next);
    }, CONTENT_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [indexMode, data, activePath, activeContent]);

  // 3. Sous-graphe et mise en page (recalculés seulement si l'un d'eux change).
  const subgraph = useMemo(
    () => (data && activePath ? computeLocalSubgraph(data, activePath, options) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `options` est reconstruit à chaque rendu : on suit ses champs
    [data, activePath, options.depth, options.tags, options.attachments],
  );
  const layout = useMemo(() => (subgraph ? layoutLocalGraph(subgraph) : null), [subgraph]);

  // 4. Cadrage, zoom et déplacement (repart de zéro quand la note change).
  const [viewState, setViewState] = useState<{ center: string | null; view: Viewport }>({ center: null, view: INITIAL_VIEW });
  const view = viewState.center === activePath ? viewState.view : INITIAL_VIEW;
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  });
  const setView = useCallback(
    (update: (v: Viewport) => Viewport) =>
      setViewState((cur) => ({ center: activePath, view: update(cur.center === activePath ? cur.view : INITIAL_VIEW) })),
    [activePath],
  );
  const [boxWidth, setBoxWidth] = useState(0);
  const boxSize = useRef({ w: 0, h: boxHeight });
  const boxRef = useRef<View | null>(null);
  const [boxNode, setBoxNode] = useState<View | null>(null);
  const setBox = useCallback((node: View | null) => {
    boxRef.current = node;
    setBoxNode(node);
  }, []);
  const boxOrigin = useRef<Point>({ x: 0, y: 0 });
  const gesture = useRef<{ mode: 'none' | 'pan' | 'pinch'; last: Point; start: Point; moved: boolean; pinch: PinchStart | null }>({
    mode: 'none',
    last: { x: 0, y: 0 },
    start: { x: 0, y: 0 },
    moved: false,
    pinch: null,
  });
  const hitNodesRef = useRef<{ id: string; x: number; y: number; r: number }[]>([]);

  const mapping = useMemo(() => {
    if (!layout || boxWidth <= 0) return null;
    const { minX, minY, maxX, maxY } = layout.bounds;
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const usable = Math.max(60, boxWidth - LABEL_ROOM);
    const fit = Math.min((usable - ORIGIN.x * 2) / spanX, (boxHeight - ORIGIN.y * 2) / spanY, MAX_FIT_SCALE);
    const base = Math.max(0.05, fit);
    const scale = base * view.zoom;
    // Le centre du cadrage tombe au milieu de la zone utile (zoom 1, sans décalage).
    return {
      scale,
      minX: (minX + maxX) / 2 - (usable / 2 - ORIGIN.x) / base,
      minY: (minY + maxY) / 2 - (boxHeight / 2 - ORIGIN.y) / base,
    };
  }, [layout, boxWidth, boxHeight, view.zoom]);
  const toScreen = (p: { x: number; y: number }): Point =>
    mapping
      ? { x: (p.x - mapping.minX) * mapping.scale + ORIGIN.x + view.pan.x, y: (p.y - mapping.minY) * mapping.scale + ORIGIN.y + view.pan.y }
      : { x: 0, y: 0 };

  // Molette (web/desktop) : écouteur NATIF non passif, zoom autour du curseur.
  useEffect(() => {
    if (Platform.OS !== 'web' || !boxNode) return;
    const el = boxNode as unknown as HTMLElement;
    if (typeof el.addEventListener !== 'function') return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      setView((v) => zoomAtPoint(v, wheelZoomFactor(e), { x: e.clientX - rect.left, y: e.clientY - rect.top }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [boxNode, setView]);

  const pointsOf = (e: { nativeEvent: { touches?: readonly { pageX: number; pageY: number }[]; pageX: number; pageY: number } }): Point[] => {
    const touches = e.nativeEvent.touches;
    if (touches && touches.length > 0) return Array.from(touches, (t) => ({ x: t.pageX, y: t.pageY }));
    return [{ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY }];
  };
  const toBox = (p: Point): Point => ({ x: p.x - boxOrigin.current.x, y: p.y - boxOrigin.current.y });

  const endGesture = (released: boolean) => {
    const g = gesture.current;
    // Appui sans mouvement sur une note : on l'ouvre.
    if (released && !g.moved && g.mode === 'none') {
      const id = hitTestNodes(hitNodesRef.current, toBox(g.start), 8);
      const node = id ? subgraph?.nodes.find((n) => n.id === id) : undefined;
      if (node?.type === 'note' && node.relPath && node.relPath !== activePath) onOpenNote(node.relPath);
    }
    g.mode = 'none';
    g.pinch = null;
  };

  const zoomFromButton = (factor: number) =>
    setView((v) => zoomAtPoint(v, factor, { x: boxSize.current.w / 2, y: boxSize.current.h / 2 }));

  // Apparence d'un nœud (même logique que la vue graphique).
  const lookOf = (n: LocalGraphNode) => {
    const group = n.group !== undefined && n.group >= 0 ? groups[n.group] : undefined;
    if (n.type !== 'note') {
      const r = (3 + Math.min(6, n.degree * 0.6)) * NODE_SCALE;
      return { look: baseLook(r, n.type === 'tag' ? TAG_COLOR : ATTACHMENT_COLOR), shape: n.type === 'tag' ? ('diamond' as const) : ('square' as const) };
    }
    const r = (3 + Math.min(9, n.degree * 0.9)) * NODE_SCALE;
    const look = nodeLook(
      n.id,
      baseLook(r, group?.color ?? folderColor(n.folder ?? '')),
      { activePath, highlightActive: true },
      { accent: theme.accent, text: theme.text },
    );
    const shape = resolveNodeShape({ note: graphSettings.noteShapes?.[n.id], property: n.shape ?? undefined, group: group?.shape, global: graphSettings.shape });
    return { look, shape };
  };

  const nodes = subgraph?.nodes ?? [];
  const showAllLabels = nodes.length <= 14;
  useEffect(() => {
    if (!layout || !mapping) {
      hitNodesRef.current = [];
      return;
    }
    hitNodesRef.current = nodes.flatMap((n) => {
      const pos = layout.positions.get(n.id);
      if (!pos) return [];
      const p = toScreen(pos);
      return [{ id: n.id, x: p.x, y: p.y, r: lookOf(n).look.r }];
    });
  });

  const lonely = subgraph !== null && subgraph.nodes.length === 1;
  let message: string | null = null;
  if (!activePath) message = 'Ouvrez une note pour voir son graphe.';
  else if (loadError) message = `Lecture du coffre impossible : ${loadError}`;
  else if (!data) message = indexMode || loading ? 'Lecture des notes…' : null;
  else if (!subgraph) message = 'Cette note n’est pas encore indexée.';
  else if (lonely) message = options.tags || options.attachments ? 'Aucun lien, tag ou pièce jointe pour cette note.' : 'Aucun lien pour cette note.';

  return (
    <View style={styles.body}>
      <View style={styles.optionsRow}>
        <Text style={[styles.optionLabel, { color: theme.textMuted }]}>Profondeur</Text>
        <ChoiceChips
          theme={theme}
          label="Profondeur du graphe local"
          options={DEPTH_OPTIONS}
          labels={DEPTH_LABELS}
          value={String(options.depth)}
          onChange={(v) => void updateGraphSettings((cur) => withLocalGraph(cur, { depth: Number(v) }))}
        />
        <OptionChip theme={theme} label="# Tags" checked={options.tags} onPress={() => void updateGraphSettings((cur) => withLocalGraph(cur, { tags: !options.tags }))} />
        <OptionChip
          theme={theme}
          label="📎 Pièces jointes"
          checked={options.attachments}
          onPress={() => void updateGraphSettings((cur) => withLocalGraph(cur, { attachments: !options.attachments }))}
        />
      </View>
      <View style={styles.toolsRow}>
        <ToolButton theme={theme} label="−" accessibilityLabel="Dézoomer" onPress={() => zoomFromButton(1 / BUTTON_ZOOM_STEP)} />
        <Text style={{ color: theme.textMuted, fontSize: 11, minWidth: 36, textAlign: 'center' }}>{Math.round(view.zoom * 100)}%</Text>
        <ToolButton theme={theme} label="+" accessibilityLabel="Zoomer" onPress={() => zoomFromButton(BUTTON_ZOOM_STEP)} />
        <ToolButton theme={theme} label="⤢" accessibilityLabel="Recentrer le graphe local" onPress={() => setView(() => INITIAL_VIEW)} />
        <View style={{ flexGrow: 1 }} />
        <Pressable
          onPress={() => activePath && onOpenFullGraph(activePath, options.depth)}
          disabled={!activePath}
          accessibilityRole="button"
          accessibilityLabel="Ouvrir la vue graphique complète centrée sur cette note"
          style={[styles.fullButton, { borderColor: theme.accent, opacity: activePath ? 1 : 0.4 }]}
        >
          <Text style={{ color: theme.accent, fontSize: 12, fontWeight: '600' }}>Graphe complet ↗</Text>
        </Pressable>
      </View>
      <View
        ref={setBox}
        accessibilityLabel="Graphe local de la note"
        style={[
          styles.box,
          { height: boxHeight, backgroundColor: `${theme.border}33` },
          Platform.OS === 'web' ? ({ touchAction: 'none', userSelect: 'none', cursor: 'grab' } as object) : null,
        ]}
        onLayout={(e) => {
          boxSize.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height };
          setBoxWidth(e.nativeEvent.layout.width);
        }}
        onStartShouldSetResponderCapture={(e) => {
          gesture.current.start = pointsOf(e)[0];
          return false;
        }}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponderCapture={(e) => {
          const pts = pointsOf(e);
          if (pts.length >= 2) return true;
          const s0 = gesture.current.start;
          return Math.hypot(pts[0].x - s0.x, pts[0].y - s0.y) > 8;
        }}
        onResponderGrant={(e) => {
          const pts = pointsOf(e);
          gesture.current = { mode: 'none', last: pts[0], start: pts[0], moved: false, pinch: null };
          boxRef.current?.measure?.((_x, _y, _w, _h, pageX, pageY) => {
            boxOrigin.current = { x: pageX, y: pageY };
          });
        }}
        onResponderMove={(e) => {
          const g = gesture.current;
          const pts = pointsOf(e);
          if (pts.length >= 2) {
            const center = touchCenter(pts[0], pts[1]);
            const distance = touchDistance(pts[0], pts[1]);
            if (g.mode !== 'pinch' || !g.pinch) {
              g.mode = 'pinch';
              g.pinch = { view: viewRef.current, distance, center: toBox(center) };
            } else {
              const start = g.pinch;
              setView(() => pinchTo(start, { distance, center: toBox(center) }));
            }
            g.moved = true;
            return;
          }
          if (g.mode === 'pinch') {
            // Un doigt levé : on continue en déplacement, sans saut.
            g.mode = 'pan';
            g.pinch = null;
            g.last = pts[0];
            return;
          }
          g.mode = 'pan';
          const dx = pts[0].x - g.last.x;
          const dy = pts[0].y - g.last.y;
          g.last = pts[0];
          if (Math.hypot(pts[0].x - g.start.x, pts[0].y - g.start.y) > 4) g.moved = true;
          setView((v) => panBy(v, dx, dy));
        }}
        onResponderRelease={() => endGesture(true)}
        onResponderTerminate={() => endGesture(false)}
      >
        {subgraph && layout && mapping && (
          <Svg width="100%" height="100%">
            {subgraph.edges.map((e) => {
              const a = layout.positions.get(e.source);
              const b = layout.positions.get(e.target);
              if (!a || !b) return null;
              const pa = toScreen(a);
              const pb = toScreen(b);
              const leaf = e.type !== 'link';
              return (
                <Line
                  key={`${e.source}→${e.target}`}
                  x1={pa.x}
                  y1={pa.y}
                  x2={pb.x}
                  y2={pb.y}
                  stroke={EDGE_COLOR}
                  strokeWidth={leaf ? 1 : 1.6}
                  strokeDasharray={leaf ? '3,3' : undefined}
                  opacity={leaf ? 0.4 : 0.55}
                />
              );
            })}
            {nodes.map((n) => {
              const pos = layout.positions.get(n.id);
              if (!pos) return null;
              const p = toScreen(pos);
              const { look, shape } = lookOf(n);
              const opacity = n.depth > 1 ? Math.max(0.5, 1 - 0.18 * (n.depth - 1)) : 1;
              const showLabel = look.forceLabel || showAllLabels || n.depth <= 1 || view.zoom >= 1.4;
              return (
                <Fragment key={n.id}>
                  <GraphNodeShape shape={shape} cx={p.x} cy={p.y} r={look.r} fill={look.fill} stroke={look.stroke} strokeWidth={look.strokeWidth} opacity={opacity} />
                  {showLabel && (
                    <SvgText
                      x={p.x + look.r + 3}
                      y={p.y + 3.5}
                      fill={theme.text}
                      fontSize={10}
                      fontWeight={look.bold ? 'bold' : 'normal'}
                      opacity={opacity}
                    >
                      {n.label}
                    </SvgText>
                  )}
                </Fragment>
              );
            })}
          </Svg>
        )}
        {message && (
          <View pointerEvents="none" style={styles.message}>
            <Text style={{ color: theme.textMuted, fontSize: 12, textAlign: 'center' }}>{message}</Text>
          </View>
        )}
      </View>
      {loadError && (
        <Pressable onPress={() => setRetry((k) => k + 1)} accessibilityRole="button" style={[styles.fullButton, { borderColor: theme.accent, alignSelf: 'flex-start' }]}>
          <Text style={{ color: theme.accent, fontSize: 12 }}>Réessayer</Text>
        </Pressable>
      )}
      {subgraph?.truncated && (
        <Text style={{ color: theme.textMuted, fontSize: 11 }}>
          Affichage limité aux {MAX_LOCAL_NOTES} notes les plus connectées : réduisez la profondeur ou ouvrez le graphe complet.
        </Text>
      )}
      {indexMode && linkIndex.progress.running && (
        <Text style={{ color: theme.textMuted, fontSize: 11 }}>
          Indexation des liens : {linkIndex.progress.done}/{linkIndex.progress.total}
        </Text>
      )}
      {!indexMode && data && data.unreadNotes > 0 && (
        <Text style={{ color: theme.textMuted, fontSize: 11 }}>
          {data.unreadNotes} notes du coffre ne sont pas lues (limite) : leurs liens manquent.
        </Text>
      )}
      {(options.tags || options.attachments) && (
        <Text style={{ color: theme.textMuted, fontSize: 11 }}>
          {options.tags ? '◆ tag' : ''}
          {options.tags && options.attachments ? '  ' : ''}
          {options.attachments ? '■ pièce jointe' : ''}
        </Text>
      )}
    </View>
  );
}

function OptionChip({ theme, label, checked, onPress }: { theme: Theme; label: string; checked: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      style={[
        styles.chip,
        { borderColor: checked ? theme.accent : theme.border, backgroundColor: checked ? `${theme.accent}22` : 'transparent' },
      ]}
    >
      <Text style={{ color: checked ? theme.accent : theme.text, fontSize: 12 }}>
        {checked ? '☑ ' : '☐ '}
        {label}
      </Text>
    </Pressable>
  );
}

function ToolButton({ theme, label, accessibilityLabel, onPress }: { theme: Theme; label: string; accessibilityLabel: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel} style={[styles.toolButton, { borderColor: theme.border }]}>
      <Text style={{ color: theme.text }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { borderTopWidth: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10, gap: 4 },
  body: { paddingHorizontal: 12, paddingBottom: 12, gap: 8 },
  optionsRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  optionLabel: { fontSize: 12 },
  toolsRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  toolButton: { width: 28, height: 26, borderWidth: 1, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  fullButton: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
  chip: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 3 },
  box: { borderRadius: 8, overflow: 'hidden' },
  message: { position: 'absolute', left: 0, right: 0, bottom: 8, alignItems: 'center', paddingHorizontal: 12 },
});
