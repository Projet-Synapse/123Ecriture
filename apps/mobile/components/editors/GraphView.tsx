import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, Line, Text as SvgText } from 'react-native-svg';

import { extractWikiLinks } from '../../lib/graph/linkIndex';
import {
  DEFAULT_FORCES,
  buildGraph,
  createForceSimulation,
  createGraphModel,
  folderColor,
  runForceLayout,
  type ForceOptions,
  type ForceSimulation,
  type GraphEdge,
  type GraphModel,
  type GraphNode,
} from '../../lib/graph/graphModel';
import { loadGraphLinks, planGraphReads, type GraphLoadProgress, type GraphReadPlan } from '../../lib/graph/graphLoader';
import { SliderField } from '../properties/SliderField';
import { GraphGroupsEditor } from './GraphGroupsEditor';
import {
  createGraphDocResolver,
  fillGroupMatchCache,
  normalizeGraphGroups,
  type GroupMatchCache,
  resolveGroupColors,
  type GraphGroupEntry,
} from '../../lib/graph/graphGroups';
import { usePreferences } from '../../preferences/PreferencesContext';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/editors/GraphView.tsx — vue graphique du coffre (graphe de liens)
//////////////////////////////////////////////////////////////////////////////
//
// Graphe de liens façon Obsidian : nœuds = notes (couleur par dossier,
// rayon selon le nombre de liens), arêtes = [[liens internes]], clic sur
// un nom = ouvrir la note. Le modèle et la simulation de forces
// (lib/graph/graphModel.ts) et la lecture des notes (lib/graph/graphLoader.ts)
// sont des fonctions pures testées ; le composant les orchestre, relance le
// layout quand les curseurs changent (débouncés) et rend le tout en
// react-native-svg, avec zoom (molette/boutons), pan au glisser et panneau de
// réglages redimensionnable (recherche, filtre orphelins, groupes de
// couleurs, tailles, 4 forces).
//
// Invariants du fichier :
//   • AUCUN écran de chargement bloquant : les nœuds apparaissent dès que
//     l'arborescence est lue (sans ouvrir une seule note), les liens
//     s'ajoutent par lots pendant que la simulation tourne (progression dans
//     le pied de page), et un échec s'affiche avec « Réessayer ». Sur
//     Android, lire 500 notes via SAF prend des minutes : l'ancien
//     « tout lire puis tout afficher » restait sur « Construction du
//     graphe… » sans fin visible.
//   • L'index des liens est DOUBLE (nom avec et sans extension) : un lien
//     `[[Note]]` et un lien `[[Note.md]]` retrouvent la même note.
//   • Les lectures de contenu sont limitées à 500 notes (Markdown d'abord),
//     concurrentes à 12, chacune bornée dans le temps.
//   • Le layout repart TOUJOURS d'une copie fraîche des positions de base
//     (modelRef.nodes, jamais déplacés) — les curseurs relancent une
//     simulation, ils ne l'ajustent pas à chaud. Chaque lot de liens
//     réchauffe la simulation en cours au lieu de la relancer.
//   • Les GROUPES (couleur par requête, lib/graph/graphGroups.ts) se
//     calculent à part de la simulation : ils ne dépendent que des fichiers
//     chargés (`entries`) et des requêtes, jamais des positions — bouger un
//     curseur de force ou changer la couleur d'un groupe ne ré-évalue rien.
//   • La simulation est bornée (itérations, refroidissement, pas borné) et
//     avance par tranches : jamais de boucle infinie ni de gel de l'écran.
//
// SOMMAIRE :
//   1. État du composant et chargement progressif du coffre
//   2. Dérivés, zoom/pan et rendu (svg, poignée, panneau)
//
//////////////////////////////////////////////////////////////////////////////

// Modèle, simulation et couleur des dossiers : lib/graph/graphModel.ts (pur,
// testé) ; lecture progressive des notes : lib/graph/graphLoader.ts. Noms
// re-exportés ici pour les importeurs historiques.
export { buildGraph, extractWikiLinks, folderColor, runForceLayout };
export type { ForceOptions, GraphEdge, GraphNode };

//////// 1. État du composant et chargement progressif du coffre //////////////////////

type Props = {
  theme: Theme;
  onOpenNote: (relPath: string) => void;
};

export function GraphView({ theme, onOpenNote }: Props) {
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  // Phase de chargement : `listing` = lecture de l'ARBORESCENCE seulement
  // (les nœuds apparaissent dès qu'elle revient) ; les liens arrivent ensuite
  // par lots, sans écran bloquant (`progress`). `error` = échec VISIBLE,
  // avec « Réessayer ».
  const [phase, setPhase] = useState<'listing' | 'ready' | 'error'>('listing');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [progress, setProgress] = useState<(GraphLoadProgress & { truncated: boolean; total: number; finished: boolean }) | null>(null);
  const [recherche, setRecherche] = useState('');
  const { width, height } = useWindowDimensions();
  // Sur téléphone, le panneau de réglages démarre REPLIÉ (à 300 px il
  // masquait la moitié du graphe) — le bouton ⚙ l'ouvre. Sur grand écran
  // (≥ 720) : ouvert par défaut.
  const [panneau, setPanneau] = useState(width >= 720);
  // Sur un écran étroit (mobile), la largeur persistée du panneau (pensée
  // desktop, jusqu'à 520) masquait tout le graphe — plafond : la moitié de
  // l'écran. Le plafond se calcule sur la largeur MESURÉE du conteneur
  // (onLayout) et non sur useWindowDimensions : sur certains téléphones
  // (zoom d'affichage système) les deux échelles DIFFÈRENT — le mélange
  // rend le panneau figé au plafond, insensible à la poignée dans les deux
  // sens. `panneauWidth === null` = pas encore déplié/redimensionné : la
  // valeur par défaut (300, pensée desktop) s'applique, plafonnée.
  const [rowWidth, setRowWidth] = useState(0);
  const panneauCap = rowWidth > 0 ? Math.round(rowWidth * 0.5) : Math.round(width * 0.5);
  const [panneauWidth, setPanneauWidth] = useState<number | null>(null);
  const panneauEffectif = Math.min(panneauWidth ?? Math.min(300, panneauCap), panneauCap);

  const [nodeScale, setNodeScale] = useState(0.63);
  const [linkWidth, setLinkWidth] = useState(2.5);
  const [textThreshold, setTextThreshold] = useState(0.2);
  const [showOrphans, setShowOrphans] = useState(true);
  const [forcesOpen, setForcesOpen] = useState(true);
  const [forces, setForces] = useState<ForceOptions>(DEFAULT_FORCES);
  const forcesRef = useRef<ForceOptions>(DEFAULT_FORCES);

  // Groupes de couleurs : persistés dans les préférences (donc répliqués
  // dans le coffre et synchronisés). `groupSource` (fichiers + lecteur de contenu) est figé
  // au chargement du coffre ; les ensembles de correspondance se
  // recalculent seulement quand le TEXTE d'une requête change.
  const { preferences, setGraphGroups } = usePreferences();
  const groups = useMemo(() => normalizeGraphGroups(preferences.graphGroups), [preferences.graphGroups]);
  const [showLegend, setShowLegend] = useState(true);
  const [groupSource, setGroupSource] = useState<{
    entries: GraphGroupEntry[];
    docOf: ReturnType<typeof createGraphDocResolver>;
  } | null>(null);
  const entries = useMemo(() => groupSource?.entries ?? [], [groupSource]);
  const queriesKey = JSON.stringify(groups.map((g) => g.query));
  // Correspondances par TEXTE de requête, calculées HORS du rendu : par
  // tranches de quelques ms (la frappe et le dessin restent fluides), seules
  // les requêtes nouvelles ou modifiées sont évaluées (les autres groupes
  // gardent leur couleur), et un calcul périmé est abandonné. Pendant le
  // calcul, un groupe dont la requête vient de changer n'est simplement pas
  // coloré. Le cache est propre à un jeu de fichiers (groupSource).
  const matchCacheRef = useRef<{ source: unknown; cache: GroupMatchCache } | null>(null);
  const [matchState, setMatchState] = useState<{ source: unknown; byQuery: GroupMatchCache } | null>(null);
  useEffect(() => {
    if (!groupSource || groupSource.entries.length === 0) return;
    if (matchCacheRef.current?.source !== groupSource) matchCacheRef.current = { source: groupSource, cache: new Map() };
    const cache = matchCacheRef.current.cache;
    const control = new AbortController();
    // Pendant le calcul, on garde les résultats DÉJÀ connus (pas de
    // clignotement des couleurs quand le jeu de contenus change à la fin de
    // la lecture) ; à la fin, seules les requêtes encore utilisées restent.
    const publish = (complete: boolean) =>
      setMatchState((prev) => ({
        source: groupSource,
        byQuery: complete ? new Map(cache) : new Map([...(prev?.byQuery ?? []), ...cache]),
      }));
    fillGroupMatchCache(
      groupSource.entries,
      JSON.parse(queriesKey) as string[],
      groupSource.docOf,
      cache,
      { signal: control.signal },
      () => publish(false),
    ).then(
      () => publish(true),
      (error: unknown) => {
        if (error instanceof Error && error.name === 'AbortError') return;
        console.error('[graphe] calcul des groupes impossible :', error);
      },
    );
    return () => control.abort();
  }, [groupSource, queriesKey]);
  const groupMatches = useMemo(() => {
    const byQuery = matchState?.byQuery ?? null;
    return groups.map((g) => byQuery?.get(g.query) ?? null);
  }, [groups, matchState]);
  const { colorByPath, counts: groupCounts } = useMemo(
    () => resolveGroupColors(entries.map((e) => e.relPath), groups, groupMatches),
    [entries, groups, groupMatches],
  );

  const recomputeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Glisser en cours (pan du graphe) — espace enfoncé ou bouton milieu ;
  // simplifié : le glisser direct déplace toujours (le clic sur un NOM
  // de nœud reste prioritaire car porté par le SvgText, pas par la boîte).
  const panDragRef = useRef({ active: false, lastX: 0, lastY: 0 });
  // Modèle courant (nœuds de base jamais déplacés + arêtes qui s'ajoutent),
  // simulation par tranches et ses nœuds (copies que la simulation déplace).
  const modelRef = useRef<GraphModel | null>(null);
  const simRef = useRef<ForceSimulation | null>(null);
  const simNodesRef = useRef<GraphNode[]>([]);
  const pumpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPublish = useRef(0);
  // Glisser de la poignée du panneau de réglages — x de prise + largeur de
  // départ (voir onResponderGrant plus bas).
  const resizeDrag = useRef<{ startX: number; startWidth: number } | null>(null);

  // Simulation : avance par tranches de ~10 ms toutes les ~30 ms (la saisie
  // et le dessin passent entre deux), publie les positions au plus toutes
  // les 100 ms, s'arrête une fois refroidie.
  const pump = useRef<() => void>(() => undefined);
  useEffect(() => {
    pump.current = () => {
      pumpTimer.current = null;
      const sim = simRef.current;
      if (!sim) return;
      const done = sim.step(10);
      const nowMs = Date.now();
      if (done || nowMs - lastPublish.current >= 100) {
        lastPublish.current = nowMs;
        setNodes(simNodesRef.current.map((n) => ({ ...n })));
      }
      if (!done) pumpTimer.current = setTimeout(() => pump.current(), 30);
    };
  }, []);
  const kick = () => {
    if (!pumpTimer.current) pumpTimer.current = setTimeout(() => pump.current(), 0);
  };
  // Repart d'une copie FRAÎCHE des positions de base (liens à jour).
  const restartSimulation = (options: ForceOptions) => {
    const model = modelRef.current;
    if (!model) return;
    simNodesRef.current = model.nodes.map((n) => ({ ...n }));
    simRef.current = createForceSimulation(simNodesRef.current, () => model.edges, options);
    kick();
  };

  useEffect(() => {
    const control = new AbortController();
    const { signal } = control;
    const load = async () => {
      setPhase('listing');
      setLoadError(null);
      setProgress(null);
      try {
        const vault = typeof window === 'undefined' ? undefined : window.vault;
        if (!vault) throw new Error('Le coffre n’est pas disponible sur cet appareil.');
        const tree = await vault.listTree();
        if (signal.aborted) return;

        // 1. LES NŒUDS TOUT DE SUITE : une note = un nœud, sans lire un seul
        //    fichier. La simulation démarre aussitôt.
        const model = createGraphModel(tree);
        modelRef.current = model;
        const plan: GraphReadPlan = planGraphReads(tree);
        const nodeEntries = model.nodes.map((n) => ({
          relPath: n.id,
          name: n.name,
          fileName: n.id.slice(n.id.lastIndexOf('/') + 1),
          kind: n.kind,
        }));
        // Groupes : requêtes sur le chemin/nom utilisables dès maintenant ;
        // celles qui lisent le contenu sont recalculées à la fin de la lecture.
        setGroupSource({ docOf: createGraphDocResolver({}), entries: nodeEntries });
        setNodes(model.nodes.map((n) => ({ ...n })));
        setEdges([]);
        setPhase('ready');
        setProgress({ done: 0, total: plan.notes.length, failed: 0, truncated: plan.truncated, finished: plan.notes.length === 0 });
        restartSimulation(forcesRef.current);

        // 2. LES LIENS PAR LOTS, au fil des lectures.
        const contents: Record<string, string> = {};
        const final = await loadGraphLinks(model, plan, {
          readNote: (relPath) => vault.readNote(relPath),
          onContent: (relPath, content) => {
            contents[relPath] = content;
          },
          signal,
          onFlush: ({ edges: added, progress: p, final: isFinal }) => {
            if (signal.aborted) return;
            if (added.length > 0) {
              // Degrés à jour (taille des nœuds, orphelins), nouvelles arêtes,
              // et la simulation se réchauffe : les notes liées se rapprochent.
              model.nodes.forEach((n, i) => {
                const sim = simNodesRef.current[i];
                if (sim) sim.links = n.links;
              });
              setEdges([...model.edges]);
              simRef.current?.reheat();
              kick();
            }
            setProgress({ ...p, truncated: plan.truncated, finished: isFinal });
          },
        });
        if (signal.aborted) return;
        // 3. Contenus complets : les groupes qui interrogent le texte se calculent.
        setGroupSource({ docOf: createGraphDocResolver(contents), entries: nodeEntries });
        setProgress({ ...final, truncated: plan.truncated, finished: true });
      } catch (error) {
        if (signal.aborted) return;
        console.error('[graphe] chargement impossible :', error);
        setLoadError(error instanceof Error ? error.message : String(error));
        setPhase('error');
      }
    };
    void load();
    return () => {
      control.abort();
      if (recomputeTimer.current) clearTimeout(recomputeTimer.current);
      if (pumpTimer.current) clearTimeout(pumpTimer.current);
      pumpTimer.current = null;
      simRef.current = null;
    };
    // restartSimulation/kick ne lisent que des refs et des setters stables.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

//////// 2. Dérivés, zoom/pan et rendu (svg, poignée, panneau) /////////////

  const recompute = (next: ForceOptions) => {
    forcesRef.current = next;
    setForces(next);
    if (recomputeTimer.current) clearTimeout(recomputeTimer.current);
    recomputeTimer.current = setTimeout(() => restartSimulation(next), 300);
  };

  const q = recherche.trim().toLowerCase();
  // Dérivés mémoïsés : un nouveau rendu (changement de préférences à la
  // validation d'un groupe, zoom…) ne refiltre ni ne recalcule les bornes
  // des centaines de nœuds si rien de pertinent n'a bougé.
  const { visibles, visibleById, edgesVisibles, bounds } = useMemo(() => {
    const orphelinIds = new Set(nodes.filter((n) => n.links === 0).map((n) => n.id));
    const shown = nodes.filter(
      (n) =>
        (showOrphans || !orphelinIds.has(n.id)) &&
        (!q || n.name.toLowerCase().includes(q) || n.folder.toLowerCase().includes(q)),
    );
    const byId = new Map(shown.map((n) => [n.id, n]));
    const shownEdges = edges.filter((e) => byId.has(e.source) && byId.has(e.target));
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of shown) {
      if (n.x < minX) minX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.x > maxX) maxX = n.x;
      if (n.y > maxY) maxY = n.y;
    }
    const box = shown.length === 0 ? { minX: -100, minY: -100, maxX: 100, maxY: 100 } : { minX, minY, maxX, maxY };
    return { visibles: shown, visibleById: byId, edgesVisibles: shownEdges, bounds: box };
  }, [nodes, edges, showOrphans, q]);
  const spanX = Math.max(1, bounds.maxX - bounds.minX);
  const spanY = Math.max(1, bounds.maxY - bounds.minY);
  const fitScale = Math.min((width - (panneau ? panneauEffectif + 40 : 80)) / spanX, (height - 150) / spanY, 3);
  const [zoom, setZoom] = useState(1);
  // PAN : décalage du graphe dans son cadre — molette = zoom, glisser =
  // déplacer, boutons +/- conservés.
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const scale = fitScale * zoom;
  const toScreenX = (x: number) => (x - bounds.minX) * scale + 30 + pan.x;
  const toScreenY = (y: number) => (y - bounds.minY) * scale + 40 + pan.y;

  return (
    // onLayout : largeur RÉELLE du conteneur, dans le MÊME espace de
    // coordonnées que les pageX des responders (voir panneauCap ci-dessus).
    <View
      style={{ flex: 1, flexDirection: 'row' }}
      onLayout={(e) => setRowWidth(e.nativeEvent.layout.width)}
    >
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 }}>
          <Text style={{ color: theme.text, fontWeight: '700', fontSize: 16, flex: 1 }}>🔗 Vue graphique</Text>
          <Pressable onPress={() => setZoom((z) => Math.max(0.2, z - 0.2))} accessibilityRole="button" style={[styles.zoomButton, { borderColor: theme.border }]}>
            <Text style={{ color: theme.text }}>−</Text>
          </Pressable>
          <Text style={{ color: theme.textMuted, fontSize: 12, minWidth: 40, textAlign: 'center' }}>{Math.round(zoom * 100)}%</Text>
          <Pressable onPress={() => setZoom((z) => Math.min(5, z + 0.2))} accessibilityRole="button" style={[styles.zoomButton, { borderColor: theme.border }]}>
            <Text style={{ color: theme.text }}>+</Text>
          </Pressable>
          <Pressable onPress={() => setPanneau((v) => !v)} accessibilityRole="button" style={[styles.zoomButton, { borderColor: theme.border }]}>
            <Text style={{ color: theme.text }}>⚙</Text>
          </Pressable>
        </View>

        {phase === 'listing' ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: theme.textMuted }}>Lecture du coffre…</Text>
          </View>
        ) : phase === 'error' ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 }}>
            <Text style={{ color: theme.text, textAlign: 'center' }}>Impossible de construire le graphe.</Text>
            <Text style={{ color: theme.textMuted, fontSize: 12, textAlign: 'center' }}>{loadError}</Text>
            <Pressable
              onPress={() => setReloadKey((k) => k + 1)}
              accessibilityRole="button"
              style={{ backgroundColor: theme.accent, borderRadius: 8, paddingVertical: 8, paddingHorizontal: 16 }}
            >
              <Text style={{ color: '#ffffff', fontWeight: '600' }}>Réessayer</Text>
            </Pressable>
          </View>
        ) : nodes.length === 0 ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: theme.textMuted }}>Aucune note dans ce coffre.</Text>
          </View>
        ) : (
          <View
            style={[styles.graphBox, { backgroundColor: `${theme.border}33`, marginHorizontal: 12 }]}
            // MOLETTE = zoom, GLISSER = pan. wheel n'est pas une prop RN :
            // transmis tel quel par react-native-web jusqu'au div (même
            // échappatoire que draggable dans VaultTreeView).
            // @ts-expect-error prop web-only (voir commentaire)
            onWheel={(e: WheelEvent) => {
              e.preventDefault();
              setZoom((z) => Math.min(8, Math.max(0.1, z * (e.deltaY < 0 ? 1.12 : 0.89))));
            }}
            onStartShouldSetResponder={() => panDragRef.current.active}
            onMoveShouldSetResponder={() => panDragRef.current.active}
            onResponderGrant={(e) => {
              panDragRef.current.lastX = e.nativeEvent.pageX;
              panDragRef.current.lastY = e.nativeEvent.pageY;
            }}
            onResponderMove={(e) => {
              if (!panDragRef.current.active) return;
              const dx = e.nativeEvent.pageX - panDragRef.current.lastX;
              const dy = e.nativeEvent.pageY - panDragRef.current.lastY;
              panDragRef.current.lastX = e.nativeEvent.pageX;
              panDragRef.current.lastY = e.nativeEvent.pageY;
              setPan((p) => ({ x: p.x + dx, y: p.y + dy }));
            }}
          >
            <Svg width="100%" height="100%">
              {edgesVisibles.map((e, i) => {
                const a = visibleById.get(e.source);
                const b = visibleById.get(e.target);
                if (!a || !b) return null;
                return (
                  <Line
                    key={i}
                    x1={toScreenX(a.x)}
                    y1={toScreenY(a.y)}
                    x2={toScreenX(b.x)}
                    y2={toScreenY(b.y)}
                    stroke="#c98a9a"
                    strokeWidth={linkWidth}
                    opacity={0.55}
                  />
                );
              })}
              {visibles.map((n) => {
                const r = (3 + Math.min(9, n.links * 0.9)) * (0.5 + nodeScale);
                const isMatch = q && (n.name.toLowerCase().includes(q) || n.folder.toLowerCase().includes(q));
                const showLabel = zoom >= textThreshold || Boolean(isMatch) || n.links >= 5;
                return (
                  <>
                    <Circle
                      key={n.id}
                      cx={toScreenX(n.x)}
                      cy={toScreenY(n.y)}
                      r={r}
                      fill={colorByPath.get(n.id) ?? folderColor(n.folder)}
                    />
                    {showLabel && (
                      <SvgText
                        key={n.id + '-l'}
                        x={toScreenX(n.x) + r + 4}
                        y={toScreenY(n.y) + 4}
                        fill={theme.text}
                        fontSize={11}
                        onPress={() => onOpenNote(n.id)}
                      >
                        {n.name}
                      </SvgText>
                    )}
                  </>
                );
              })}
            </Svg>
          </View>
        )}
        {showLegend && groups.some((g, i) => g.query.trim() && groupCounts[i] > 0) && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: 14, paddingTop: 6 }}>
            {groups.map((g, i) =>
              g.query.trim() && groupCounts[i] > 0 ? (
                <View key={g.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 5, maxWidth: 260 }}>
                  <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: g.color }} />
                  <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 11, flexShrink: 1 }}>
                    {g.query.trim()} · {groupCounts[i]}
                  </Text>
                </View>
              ) : null,
            )}
          </View>
        )}
        <Text style={{ color: theme.textMuted, fontSize: 11, paddingHorizontal: 14, paddingVertical: 6 }}>
          {visibles.length} fichiers · {edgesVisibles.length} liens{q ? ` · filtré « ${recherche} »` : ''}
          {progress && !progress.finished ? ` · liens lus : ${progress.done}/${progress.total}…` : ''}
          {progress?.finished && progress.truncated ? ` · liens lus sur les ${progress.total} premières notes` : ''}
          {progress?.finished && progress.failed > 0
            ? ` · ${progress.failed} note${progress.failed > 1 ? 's' : ''} illisible${progress.failed > 1 ? 's' : ''}`
            : ''}
        </Text>
      </View>

      {panneau && (
        // View (PAS Pressable) : Pressable gère SES propres responders et
        // n'expose pas proprement onStartShouldSetResponder personnalisé —
        // la poignée ne capte alors jamais le geste. Le pattern
        // View+responders est celui de ResizeHandle.tsx.
        <View
          style={[
            styles.resizeHandle,
            // Barre visible fine côté graphe, fond transparent : la zone
            // de 24 dp doit se fondre dans l'interface (voir ci-dessus).
            { backgroundColor: 'transparent', borderRightWidth: 2, borderRightColor: theme.border },
          ]}
          // @ts-expect-error cursor web-only (RN n'admet que auto/pointer)
          cursor="ew-resize"
          onStartShouldSetResponder={() => true}
          onMoveShouldSetResponder={() => true}
          onResponderGrant={(e) => {
            resizeDrag.current = { startX: e.nativeEvent.pageX, startWidth: panneauEffectif };
          }}
          onResponderMove={(e) => {
            const drag = resizeDrag.current;
            if (!drag) return;
            // Panneau à DROITE : tirer vers la gauche (pageX décroissant)
            // l'élargit. Glissement ABSOLU (delta depuis la prise).
            // Bornes : [min(200, cap), cap] — la borne haute est le plafond
            // d'écran, la basse ne doit JAMAIS dépasser la haute.
            const next = drag.startWidth + (drag.startX - e.nativeEvent.pageX);
            setPanneauWidth(Math.max(Math.min(200, panneauCap), Math.min(next, panneauCap)));
          }}
          onResponderRelease={() => {
            resizeDrag.current = null;
          }}
          onResponderTerminate={() => {
            resizeDrag.current = null;
          }}
        />
      )}
      {panneau && (
        <ScrollView
          style={[
            styles.panneau,
            {
              borderLeftColor: theme.border,
              width: panneauEffectif,
              // Sur certains réglages d'affichage (zoom système), la largeur
              // fixe est ignorée au profit de la largeur du CONTENU (panneau
              // figé, insensible à la poignée) : flexGrow/Shrink à 0 force
              // la largeur.
              flexGrow: 0,
              flexShrink: 0,
            },
          ]}
          contentContainerStyle={{ padding: 12, gap: 12 }}
        >
          <View style={{ gap: 4 }}>
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>Rechercher des fichiers…</Text>
            <TextInput
              value={recherche}
              onChangeText={setRecherche}
              placeholder="Rechercher…"
              placeholderTextColor={theme.textMuted}
              style={[styles.input, { color: theme.text, borderColor: theme.border }]}
            />
          </View>

          <Text style={{ color: theme.text, fontSize: 13, fontWeight: '600' }}>Filtres</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ color: theme.text, fontSize: 13 }}>Orphelins (sans lien)</Text>
            <Switch value={showOrphans} onValueChange={setShowOrphans} trackColor={{ false: theme.border, true: theme.accent }} />
          </View>

          <GraphGroupsEditor groups={groups} counts={groupCounts} onChange={(next) => void setGraphGroups(next)} theme={theme} />
          {groups.length > 0 && (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ color: theme.text, fontSize: 13 }}>Afficher la légende</Text>
              <Switch value={showLegend} onValueChange={setShowLegend} trackColor={{ false: theme.border, true: theme.accent }} />
            </View>
          )}

          <Text style={{ color: theme.text, fontSize: 13, fontWeight: '600' }}>Réglages</Text>
          <SliderField
            label="Taille des nœuds"
            value={nodeScale}
            minimumValue={0.2}
            maximumValue={1.5}
            step={0.01}
            format={(v) => v.toFixed(2)}
            onValueChange={setNodeScale}
            theme={theme}
          />
          <SliderField
            label="Épaisseur des liens"
            value={linkWidth}
            minimumValue={0.3}
            maximumValue={5}
            step={0.1}
            format={(v) => v.toFixed(2)}
            onValueChange={setLinkWidth}
            theme={theme}
          />
          <SliderField
            label="Seuil d'affichage du texte"
            value={textThreshold}
            minimumValue={0}
            maximumValue={1}
            step={0.05}
            format={(v) => v.toFixed(2)}
            onValueChange={setTextThreshold}
            theme={theme}
          />

          <Pressable onPress={() => setForcesOpen((v) => !v)} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>{forcesOpen ? '▾' : '▸'}</Text>
            <Text style={{ color: theme.text, fontSize: 13, fontWeight: '600' }}>Forces</Text>
          </Pressable>
          {forcesOpen && (
            <View style={{ gap: 12 }}>
              <SliderField
                label="Force centrale"
                value={forces.centrale}
                minimumValue={0}
                maximumValue={3}
                step={0.05}
                format={(v) => v.toFixed(2)}
                onValueChange={(v) => recompute({ ...forces, centrale: v })}
                theme={theme}
              />
              <SliderField
                label="Force de répulsion"
                value={forces.repulsion}
                minimumValue={2}
                maximumValue={60}
                step={1}
                format={(v) => v.toFixed(0)}
                onValueChange={(v) => recompute({ ...forces, repulsion: v })}
                theme={theme}
              />
              <SliderField
                label="Force de liaison"
                value={forces.liaison}
                minimumValue={0.05}
                maximumValue={1.5}
                step={0.01}
                format={(v) => v.toFixed(2)}
                onValueChange={(v) => recompute({ ...forces, liaison: v })}
                theme={theme}
              />
              <SliderField
                label="Distance des liens"
                value={forces.distance}
                minimumValue={30}
                maximumValue={200}
                step={5}
                format={(v) => v.toFixed(0)}
                onValueChange={(v) => recompute({ ...forces, distance: v })}
                theme={theme}
              />
            </View>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  zoomButton: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  graphBox: {
    flex: 1,
    borderRadius: 10,
    overflow: 'hidden',
  },
  panneau: {
    borderLeftWidth: 1,
  },
  resizeHandle: {
    // Largeur TACTILE (24 dp) — la barre visible est la bordure elle-même ;
    // sur desktop le curseur 'ew-resize' rend les 24 dp aussi confortables.
    width: 24,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
    fontSize: 13,
  },
});
