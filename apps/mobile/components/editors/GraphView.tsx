import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, ClipPath, Defs, Image as SvgImage, Line, Path, Rect, Text as SvgText } from 'react-native-svg';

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
import { vaultLinkIndex } from '../../lib/linkIndex';
import { getSharedVaultTree } from '../../lib/notes/useVaultTree';
import { createLinkIndexStorage } from '../../lib/linkIndex/linkIndexStorage';
import {
  applyCachedPositions,
  batchEdges,
  publishInterval,
  smoothRenderMs,
  pickLabels,
  pointInRect,
  screenRect,
  serializePositions,
  placeNearNeighbors,
  settleOffscreen,
  shouldShowEdgeLabel,
  spiralLayout,
  type EdgeLabelSegment,
  type EdgeSegment,
} from '../../lib/graph/graphRender';
import { batchArrowPaths, linkDirection, type ArrowSegment } from '../../lib/graph/graphArrows';
import type { LinkIndexSnapshot } from '../../lib/linkIndex/vaultLinkIndex';
import {
  BUTTON_ZOOM_STEP,
  panBy,
  pinchTo,
  touchCenter,
  touchDistance,
  wheelZoomFactor,
  nodeZoomFactor,
  scaleNodeLook,
  zoomAtPoint,
  type PinchStart,
  type Point,
  screenToWorld,
  type Viewport,
} from '../../lib/graph/graphViewport';
import { clampMenuPosition, EDGE_HIT_THRESHOLD_TOUCH, EDGE_HIT_THRESHOLD_WEB, hitTestEdges, hitTestNodes, type HitEdge } from '../../lib/graph/graphHit';
import {
  applyPins,
  edgeLabelKey,
  getEdgeLabel,
  normalizeGraphSettings,
  resolveNodeShape,
  withEdgeLabel,
  withGlobalShape,
  withNoteShape,
  withFilter,
  withFocus,
  withLinkTypeHidden,
  withPin,
  withoutPins,
} from '../../lib/graph/graphSettings';
import { DEFAULT_NODE_SHAPE, shapeFromProperties, type NodeShape } from '../../lib/graph/graphShapes';
import {
  collectFacetIndex,
  isFilterActive,
  noteMatchesFilter,
  type NoteFacets,
} from '../../lib/graph/graphFacets';
import {
  LINK_SIZE_FUNCTIONS,
  LINK_SIZE_LABELS,
  NODE_SIZE_FUNCTIONS,
  NODE_SIZE_LABELS,
  computeNodeMetric,
  linkFactor,
  normalizeMetric,
  pairCount,
  radiusFromNorm,
  type Directed,
} from '../../lib/graph/graphStats';
import { focusNeighborhood, toggleFocusNote, type GraphFocus } from '../../lib/graph/graphFocus';
import { createImageCache, type NoteImageRef } from '../../lib/graph/graphImages';
import { addTypedLinks, isEdgeVisible, pairKey, TEXT_LINK_TYPE } from '../../lib/graph/graphLinkTypes';
import { SliderField } from '../properties/SliderField';
import { ChoiceChips } from './graph/ChoiceChips';
import { GraphFilterEditor } from './graph/GraphFilterEditor';
import { GraphNodeMenu } from './graph/GraphNodeMenu';
import { GraphEdgesCanvas } from './graph/GraphEdgesCanvas';
import { GraphNodeShape } from './graph/GraphNodeShape';
import { buildGraphSvg, exportFileName } from '../../lib/graph/graphExport';
import { baseLook, nodeLook, nodeOpacity, type NodeLook } from '../../lib/graph/graphHighlight';
import { GraphViewsEditor } from './graph/GraphViewsEditor';
import { GraphPanelSection } from './graph/GraphPanelSection';
import { ShapePicker } from './graph/ShapePicker';
import { GraphGroupsEditor } from './GraphGroupsEditor';
import { collectFolders } from '../../lib/graph/pathSuggestions';
import {
  compileGroupQuery,
  createGraphDocResolver,
  fillGroupMatchCache,
  normalizeGraphGroups,
  type GroupMatchCache,
  resolveGroupColors,
  type GraphGroupEntry,
} from '../../lib/graph/graphGroups';
import {
  BUBBLE_LABEL_OPACITY,
  BUBBLE_STROKE_WIDTH,
  bubbleFillOpacity,
  bubbleInRect,
  bubbleStrokeOpacity,
  buildGroupForceConfig,
  computeGroupBubbles,
  groupAssignmentSignature,
  projectGroupBubbles,
  type GroupForceConfig,
} from '../../lib/graph/groupBubbles';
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
// react-native-svg, avec zoom (molette sur le curseur, pincement, boutons),
// déplacement au glisser et panneau de
// réglages redimensionnable (recherche, filtre orphelins, groupes de
// couleurs, tailles, 4 forces).
//
// FLUIDITÉ (grands coffres, téléphones modestes) : répulsion de Barnes-Hut
// et arrêt de la simulation une fois stable (graphModel.ts), une tranche
// de calcul par image (requestAnimationFrame), positions lues EN PLACE
// (aucune copie des nœuds), filtrage indépendant des positions, culling,
// arêtes groupées en quelques <Path> et budget d'étiquettes
// (lib/graph/graphRender.ts), positions mémorisées par coffre hors coffre.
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
//   • FORMES (lib/graph/graphShapes.ts) : par note (menu du nœud) > propriété
//     `forme`/`shape` du frontmatter > forme du groupe de couleur gagnant >
//     forme globale > cercle. Le menu du nœud s'ouvre par clic droit (PC) ou
//     appui long (mobile) : la visée se fait par proximité en coordonnées
//     d'écran (lib/graph/graphHit.ts), identique sur web et sur natif.
//   • ÉPINGLES : glisser un nœud l'épingle là où on le lâche ; double-clic ou
//     menu du nœud pour (dés)épingler ; « Tout désépingler » dans le
//     panneau. Un nœud épinglé reste fixe dans la simulation (il repousse et
//     tire encore les autres). Positions dans preferences.graphSettings.pins
//     (repère du graphe, indépendant de l'écran), écrites au DÉPÔT seulement.
//     Pendant un glissement, le cadrage automatique est GELÉ (sinon la vue se
//     recadre sous le doigt à mesure que le nœud s'éloigne).
//   • FILTRE « tags et propriétés » (lib/graph/graphFacets.ts) : les facettes
//     de chaque note sont extraites UNE fois à sa lecture et publiées par lots
//     avec les liens ; le filtre s'évalue en mémoire (pas de requête, pas de
//     relecture) et se combine (ET) avec la recherche et les orphelins ; les
//     groupes colorent ce qui reste. Persisté dans graphSettings.filter.
//   • TAILLES STATISTIQUES (lib/graph/graphStats.ts) : rayon selon les
//     voisins (historique, par défaut), les liens entrants/sortants, PageRank,
//     l'intermédiarité, la taille du fichier ou la date ; épaisseur d'un lien
//     selon le nombre de liens entre les deux notes. Calcul asynchrone par
//     tranches, débouncé, relancé seulement quand les liens ou la fonction
//     changent ; échelle bornée.
//   • FOCUS (lib/graph/graphFocus.ts) : une ou plusieurs notes (menu du nœud)
//     et leurs voisins jusqu'à 1–3 liens restent nets, le reste est estompé
//     ou masqué ; bandeau au-dessus du graphe pour régler la profondeur et
//     sortir (✕, ou Échap sur PC). Persisté dans graphSettings.focus.
//   • IMAGES SUR LES NŒUDS (option, désactivée par défaut) : propriété
//     `image`/`cover` ou première image intégrée (lib/graph/graphImages.ts),
//     miniature ronde cerclée de la couleur du nœud. Léger : au plus
//     MAX_NODE_IMAGES images, lues 3 par 3 APRÈS les liens, cache borné
//     partagé entre ouvertures du graphe (par coffre), images trop lourdes
//     ignorées.
//   • TYPES DE LIENS (lib/graph/graphLinkTypes.ts) : un lien porté par une
//     propriété (`parent: [[X]]`) a pour type le nom de la propriété, un
//     lien du texte le type « texte ». Cases à cocher pour masquer des
//     types ; un lien n'est caché que si tous ses types le sont. Affichage
//     seulement (la simulation garde tous les liens).
//   • EXPORT SVG (partout) et PNG (web/desktop, rendu du SVG dans un
//     canvas) : tout le graphe visible, à l'échelle ajustée, écrit à la
//     racine du coffre (« graphe-AAAA-MM-JJ-HHhMM.svg »).
//   • NOTE ACTIVE (lib/graph/graphHighlight.ts) : la dernière note ouverte
//     (vault.getLastOpened) est agrandie, couleur d'accent, cerclée, nom
//     toujours affiché en gras ; désactivable (« Mettre en évidence la note
//     active »). Même apparence à l'export et pour le clic (rayon).
//   • RECHERCHE ET NOTES OUVERTES reflétées (même module) : recherche en
//     mode « Surligner » (résultats cerclés d'ambre, le reste estompé, rien
//     n'est masqué) ou « Filtrer » (comme avant) ; notes ouvertes en onglet
//     (vault.getOpenTabs) cerclées de la couleur d'accent, désactivable.
//   • VUES nommées (lib/graph/graphSettings.ts §7, GraphViewsEditor) :
//     chaque vue garde une copie des réglages ci-dessus et des groupes ;
//     la choisir remplace les réglages courants (les épingles et le focus
//     se réappliquent via les mêmes effets que d'habitude).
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

// Images des nœuds : cache de module (garde les images d'une ouverture du
// graphe à l'autre), propre à un coffre.
export const MAX_NODE_IMAGES = 80;
const IMAGE_READ_CONCURRENCY = 3;
// Pendant la lecture des notes, intervalle minimal entre deux recalculs des
// groupes qui interrogent le contenu (tags, propriétés, texte).
const GROUP_REFRESH_MS = 2000;
const INDEX_APPLY_MS = 2000;
// Simulation : tranche de calcul par image (requestAnimationFrame) et
// intervalle minimal entre deux dessins — le dessin de milliers d'éléments
// SVG coûte bien plus qu'une itération de Barnes-Hut.
// L'intervalle entre deux dessins s'allonge si le dessin coûte cher
// (publishInterval, lib/graph/graphRender.ts) : jamais plus d'environ un
// tiers du fil principal pour l'affichage pendant le placement.
const SIM_SLICE_MS = 8;
// Arêtes : couleur commune (canvas web et <Path> natif) ; sur le web elles
// sont tracées dans un calque <canvas> (voir lib/graph/graphRender.ts,
// drawEdgeSegments : le <Path> SVG saturait la rastérisation).
const EDGE_COLOR = '#c98a9a';
const nowPerf = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());
// Épaisseur maximale des liens pendant le placement (web), voir `placing`.
const PLACING_EDGE_WIDTH = 1;
const EDGES_ON_CANVAS = Platform.OS === 'web' && typeof document !== 'undefined';
// Positions mémorisées par coffre (hors coffre, comme l'index des liens) :
// le graphe réapparaît déjà placé. Si au moins 80 % des nœuds ont une
// position connue, la simulation repart « froide » (simple ajustement).
const POSITIONS_SAVE_MS = 1500;
// GRAPHE INSTANTANÉ (13/12/2026, comme Obsidian : le graphe est « déjà là »,
// il ne se forme pas sous les yeux) :
//   • positions gardées EN MÉMOIRE pour la session (sessionPositions, aucune
//     lecture d'IndexedDB à la réouverture) et sur disque, hors coffre ;
//   • reprise « à chaud » avec une chaleur FAIBLE (WARM_START_HEAT), et les
//     liens qui arrivent de l'index ne réchauffent plus qu'à WARM_REHEAT —
//     avant, le premier lot de liens remettait la chaleur à 0,5 et le graphe
//     mis en cache se « reformait » entièrement (la pièce manquante) ;
//   • nouveaux nœuds posés près de leurs voisins (placeNearNeighbors) ;
//   • sans cache : spirale + PRÉ-PLACEMENT HORS ÉCRAN (settleOffscreen, par
//     tranches, rien n'est dessiné), puis affichage déjà formé.
const WARM_START_HEAT = 0.08;
const WARM_REHEAT = 0.12;
const OFFSCREEN_MAX_MS = 8000;
const positionStorage = createLinkIndexStorage('graph-positions');
const sessionPositions = new Map<string, string>();
const raf: (cb: () => void) => unknown =
  typeof requestAnimationFrame === 'function' ? (cb) => requestAnimationFrame(cb) : (cb) => setTimeout(cb, 16);
const cancelRaf = (handle: unknown) => {
  if (typeof cancelAnimationFrame === 'function' && typeof handle === 'number') cancelAnimationFrame(handle);
  clearTimeout(handle as ReturnType<typeof setTimeout>);
};
let nodeImageCache: { vaultKey: string; cache: ReturnType<typeof createImageCache> } | null = null;
function imageCacheFor(vaultKey: string) {
  if (!nodeImageCache || nodeImageCache.vaultKey !== vaultKey) {
    nodeImageCache = {
      vaultKey,
      cache: createImageCache(async (target) => {
        const vault = typeof window === 'undefined' ? undefined : window.vault;
        return vault ? vault.readAttachmentDataUrl(target) : null;
      }),
    };
  }
  return nodeImageCache.cache;
}

// PNG : rendu du SVG dans un canvas — seulement là où le DOM existe (web et
// Electron) ; sur mobile, l'export SVG reste disponible.
const PNG_EXPORT = Platform.OS === 'web' && typeof document !== 'undefined';
const PNG_SCALE = 2;

const SEARCH_MODES = ['filter', 'highlight'] as const;
const SEARCH_MODE_LABELS: Record<(typeof SEARCH_MODES)[number], string> = { filter: 'Filtrer', highlight: 'Surligner' };

function svgToPngBase64(svg: string, width: number, height: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * PNG_SCALE);
      canvas.height = Math.round(height * PNG_SCALE);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('canvas indisponible'));
        return;
      }
      ctx.scale(PNG_SCALE, PNG_SCALE);
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, ''));
    };
    img.onerror = () => reject(new Error('rendu du SVG impossible'));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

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
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  // Note ACTIVE (dernière ouverte dans l'éditeur, mémorisée par coffre) :
  // relue à chaque ouverture du graphe — l'écran des notes et le graphe ne
  // sont jamais montés ensemble.
  const [activePath, setActivePath] = useState<string | null>(null);
  // Notes OUVERTES (onglets de l'éditeur, persistés par coffre) — idem.
  const [openPaths, setOpenPaths] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    const vault = typeof window === 'undefined' ? undefined : window.vault;
    if (!vault) return;
    let cancelled = false;
    vault.getLastOpened?.().then(
      (relPath) => {
        if (!cancelled) setActivePath(relPath);
      },
      () => undefined,
    );
    vault.getOpenTabs?.().then(
      (relPaths) => {
        if (!cancelled) setOpenPaths(new Set(relPaths));
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, []);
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
  const { preferences, setGraphGroups, updateGraphSettings } = usePreferences();
  const graphSettings = useMemo(() => normalizeGraphSettings(preferences.graphSettings), [preferences.graphSettings]);
  const pinsRef = useRef(graphSettings.pins);
  useEffect(() => {
    pinsRef.current = graphSettings.pins;
  });
  const groups = useMemo(() => normalizeGraphGroups(preferences.graphGroups), [preferences.graphGroups]);
  const [showLegend, setShowLegend] = useState(true);
  const [groupSource, setGroupSource] = useState<{
    entries: GraphGroupEntry[];
    docOf: ReturnType<typeof createGraphDocResolver>;
  } | null>(null);
  const entries = useMemo(() => groupSource?.entries ?? [], [groupSource]);
  // Dossiers du coffre (suggestions des groupes `path:`).
  const pathFolders = useMemo(() => collectFolders(entries.map((e) => e.relPath)), [entries]);
  const queriesKey = JSON.stringify(groups.map((g) => g.query));
  // Un groupe qui interroge tags/propriétés/texte (`tag:`, `[statut]`…) doit
  // attendre le contenu des notes ; la lecture progressive (lots) l'alimente
  // alors en cours de route au lieu de tout colorer à la toute fin (plusieurs
  // minutes sur un coffre Android lu note à note).
  const groupsNeedContentRef = useRef(false);
  // Contenu des notes déjà lu (ou en cours de lecture) pour le chargement courant.
  const groupContentLoadedRef = useRef(false);
  const [groupContentRequest, setGroupContentRequest] = useState(0);
  useEffect(() => {
    groupsNeedContentRef.current = (JSON.parse(queriesKey) as string[]).some((q) => compileGroupQuery(q)?.needsContent);
  }, [queriesKey]);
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
  const {
    colorByPath,
    shapeByPath: groupShapeByPath,
    memberCounts: groupCounts,
    groupIndexByPath,
    groupIndicesByPath,
    hiddenPaths,
    hierarchy: groupHierarchy,
  } = useMemo(
    () => resolveGroupColors(entries.map((e) => e.relPath), groups, groupMatches),
    [entries, groups, groupMatches],
  );
  const groupForceConfig = useMemo(
    () => buildGroupForceConfig(groups, groupCounts, groupIndexByPath, undefined, groupHierarchy, groupIndicesByPath),
    [groups, groupCounts, groupIndexByPath, groupHierarchy, groupIndicesByPath],
  );
  const groupForceRef = useRef<GroupForceConfig | null>(null);
  const groupSig = useMemo(
    () => groupAssignmentSignature(groups, groupIndexByPath, groupHierarchy),
    [groups, groupIndexByPath, groupHierarchy],
  );
  const lastGroupSigRef = useRef<string | null>(null);

  // Formes lues dans la propriété `forme`/`shape` du frontmatter : connues à
  // la fin de la lecture des notes. Menu d'un nœud : null = fermé.
  const [facets, setFacets] = useState<ReadonlyMap<string, NoteFacets>>(() => new Map());
  const [imageRefs, setImageRefs] = useState<ReadonlyMap<string, NoteImageRef>>(() => new Map());
  const [imageUrls, setImageUrls] = useState<ReadonlyMap<string, string>>(() => new Map());
  const vaultKeyRef = useRef('');
  // Types des liens : arête → types, et nombre de liens par type.
  const [linkTypes, setLinkTypes] = useState<{ table: ReadonlyMap<string, ReadonlySet<string>>; counts: ReadonlyMap<string, number> }>(() => ({
    table: new Map(),
    counts: new Map(),
  }));
  const propShapes = useMemo(() => {
    const out = new Map<string, NodeShape>();
    for (const [id, f] of facets) {
      const shape = shapeFromProperties(f.data);
      if (shape) out.set(id, shape);
    }
    return out;
  }, [facets]);
  const facetIndex = useMemo(() => collectFacetIndex(facets.values()), [facets]);
  // Liens orientés et leur nombre (modèle), republiés à chaque lot lu : la
  // version change, le calcul des tailles statistiques se relance.
  const [linkStats, setLinkStats] = useState<{ directed: Directed; version: number }>(() => ({ directed: new Map(), version: 0 }));
  const fileSizesRef = useRef(new Map<string, number>());
  const [metricNorm, setMetricNorm] = useState<ReadonlyMap<string, number> | null>(null);
  const [nodeMenu, setNodeMenu] = useState<{ id: string; left: number; top: number } | null>(null);
  const [hoveredEdgeKey, setHoveredEdgeKey] = useState<string | null>(null);
  const hoveredEdgeKeyRef = useRef<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<{ key: string; source: string; target: string; left: number; top: number } | null>(null);
  const [edgeLabelDraft, setEdgeLabelDraft] = useState('');
  const hitEdgesRef = useRef<HitEdge[]>([]);

  // Tailles statistiques : calcul débouncé (les lots de liens arrivent toutes
  // les ~150 ms pendant la lecture), par tranches, abandonné si périmé.
  const nodeSizeFn = graphSettings.nodeSize ?? 'degree';
  const linkSizeFn = graphSettings.linkSize ?? 'uniform';
  useEffect(() => {
    if (nodeSizeFn === 'degree') return;
    const control = new AbortController();
    const timer = setTimeout(() => {
      const model = modelRef.current;
      if (!model) return;
      const modifiedAt = new Map<string, number>();
      for (const n of model.nodes) if (typeof n.modifiedAt === 'number') modifiedAt.set(n.id, n.modifiedAt);
      computeNodeMetric(
        nodeSizeFn,
        { ids: model.nodes.map((n) => n.id), directed: linkStats.directed, fileSize: fileSizesRef.current, modifiedAt },
        { signal: control.signal },
      ).then(
        (values) => setMetricNorm(normalizeMetric(values)),
        (error: unknown) => {
          if (error instanceof Error && error.name === 'AbortError') return;
          console.error('[graphe] calcul des tailles impossible :', error);
        },
      );
    }, 300);
    return () => {
      clearTimeout(timer);
      control.abort();
    };
  }, [nodeSizeFn, linkStats]);

  const recomputeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Modèle courant (nœuds de base jamais déplacés + arêtes qui s'ajoutent),
  // simulation par tranches et ses nœuds (copies que la simulation déplace).
  const modelRef = useRef<GraphModel | null>(null);
  const simRef = useRef<ForceSimulation | null>(null);
  const simNodesRef = useRef<GraphNode[]>([]);
  const pumpTimer = useRef<unknown>(null);
  const positionsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Compteur d'images : les positions sont lues EN PLACE dans les nœuds de
  // la simulation (aucune copie) ; incrémenter ce compteur redessine.
  const [, setFrame] = useState(0);
  const lastPublish = useRef(0);
  // Coût mesuré d'un dessin demandé par la simulation (budget adaptatif) :
  // début noté à la demande, fin dans l'effet de mise en page qui suit.
  const renderStartRef = useRef(0);
  // PLACEMENT EN COURS (simulation active) : sur le web, les liens sont
  // alors tracés en traits fins de 1 px (drawEdgeSegments, widthCap) —
  // rastériser des milliers de traits épais anticrénelés coûte ~30 fois
  // plus (mesure : 2,3 s contre 70 ms par image pour 24 000 liens en
  // rendu logiciel). L'image finale, simulation stable, reprend la vraie
  // épaisseur : le rendu au repos est inchangé. État mis à jour seulement
  // aux transitions (pas un rendu de plus par image).
  const [placing, setPlacing] = useState(false);
  // Pré-placement hors écran en cours (aucun cache de positions).
  const [settling, setSettling] = useState(false);
  const placingRef = useRef(false);
  const setPlacingOnce = (value: boolean) => {
    if (placingRef.current === value) return;
    placingRef.current = value;
    setPlacing(value);
  };
  const renderMsRef = useRef(0);
  useLayoutEffect(() => {
    if (!renderStartRef.current) return;
    renderMsRef.current = smoothRenderMs(renderMsRef.current, nowPerf() - renderStartRef.current);
    renderStartRef.current = 0;
  });
  // Glisser de la poignée du panneau de réglages — x de prise + largeur de
  // départ (voir onResponderGrant plus bas).
  const resizeDrag = useRef<{ startX: number; startWidth: number } | null>(null);

  // Positions de la simulation stable → cache du coffre (différé, groupé).
  const scheduleSavePositions = () => {
    if (positionsTimer.current) clearTimeout(positionsTimer.current);
    positionsTimer.current = setTimeout(() => {
      positionsTimer.current = null;
      const key = vaultKeyRef.current;
      if (!key || simNodesRef.current.length === 0) return;
      const json = serializePositions(simNodesRef.current);
      sessionPositions.set(key, json);
      positionStorage.save(key, json).catch((error: unknown) => {
        console.warn('[graphe] positions non enregistrées :', error);
      });
    }, POSITIONS_SAVE_MS);
  };
  // Simulation : une tranche de ~8 ms par image (requestAnimationFrame ; le
  // reste de l'image va à la saisie et au dessin), un dessin au plus toutes
  // les 50 ms, ARRÊT complet une fois stable (graphModel : refroidissement
  // + arrêt anticipé). Elle ne repart que sur interaction (glisser, épingle,
  // nouveaux liens, curseurs de forces).
  const pump = useRef<() => void>(() => undefined);
  useEffect(() => {
    pump.current = () => {
      pumpTimer.current = null;
      const sim = simRef.current;
      if (!sim) {
        setPlacingOnce(false);
        return;
      }
      const done = sim.step(SIM_SLICE_MS);
      // Image finale : liens dessinés à leur vraie épaisseur.
      if (done) setPlacingOnce(false);
      const nowMs = Date.now();
      if (done || nowMs - lastPublish.current >= publishInterval(renderMsRef.current)) {
        lastPublish.current = nowMs;
        renderStartRef.current = nowPerf();
        setFrame((frame) => frame + 1);
      }
      if (!done) pumpTimer.current = raf(() => pump.current());
      else scheduleSavePositions();
    };
  }, []);
  const kick = () => {
    if (!pumpTimer.current) pumpTimer.current = raf(() => pump.current());
    setPlacingOnce(true);
  };
  // Repart d'une copie FRAÎCHE des positions de base (liens à jour).
  const restartSimulation = (options: ForceOptions, startHeat = 1) => {
    const model = modelRef.current;
    if (!model) return;
    simNodesRef.current = model.nodes.map((n) => ({ ...n }));
    applyPins(simNodesRef.current, pinsRef.current);
    simRef.current = createForceSimulation(simNodesRef.current, () => model.edges, options, undefined, undefined, startHeat, () => groupForceRef.current);
    // Les nœuds AFFICHÉS sont ceux de la simulation (lus en place).
    setNodes(simNodesRef.current);
    kick();
  };

  // Index des liens (lib/linkIndex) appliqué au modèle courant : chaque note
  // indexée n'est ajoutée qu'UNE fois (arêtes, tags/propriétés, types de
  // liens, image, taille) ; les nouveautés publiées par l'index pendant que
  // le graphe est ouvert s'ajoutent au fil de l'eau.
  const indexStateRef = useRef<{
    model: GraphModel;
    applied: Set<string>;
    markdown: number;
    facets: Map<string, NoteFacets>;
    images: Map<string, NoteImageRef>;
    typeTable: Map<string, Set<string>>;
    typeCounts: Map<string, number>;
  } | null>(null);
  const lastIndexApply = useRef(0);
  // Graphe repris du cache ou pré-placé : réchauffements légers seulement.
  const warmRef = useRef(false);
  const applyIndex = (snap: LinkIndexSnapshot) => {
    const st = indexStateRef.current;
    if (!st || modelRef.current !== st.model) return;
    const { model } = st;
    let added = 0;
    let newEdges = false;
    for (const [relPath, entry] of snap.entries) {
      if (st.applied.has(relPath)) continue;
      st.applied.add(relPath);
      added += 1;
      if (model.addTargets(relPath, entry.links.map((l) => l.target)).length > 0) newEdges = true;
      st.facets.set(relPath, { tags: entry.tags, props: entry.props, data: entry.data });
      addTypedLinks(st.typeTable, st.typeCounts, relPath, entry.links, model.resolve);
      if (entry.image) st.images.set(relPath, entry.image);
      fileSizesRef.current.set(relPath, entry.size);
    }
    const done = Math.min(st.markdown, st.applied.size);
    setProgress({ done, total: st.markdown, failed: 0, truncated: false, finished: !snap.progress.running || done >= st.markdown });
    if (added === 0) return;
    if (newEdges) {
      model.nodes.forEach((n, i) => {
        const sim = simNodesRef.current[i];
        if (sim) sim.links = n.links;
      });
      setEdges([...model.edges]);
      if (simRef.current) {
        simRef.current.reheat(warmRef.current ? WARM_REHEAT : undefined);
        kick();
      }
    }
    setFacets(new Map(st.facets));
    setLinkTypes({ table: new Map(st.typeTable), counts: new Map(st.typeCounts) });
    setLinkStats((prev) => ({ directed: model.directed, version: prev.version + 1 }));
    setImageRefs(new Map(st.images));
  };
  // ABONNEMENT DIRECT à l'index (pas useVaultLinkIndex) : l'index publie
  // jusqu'à 4 fois par seconde pendant une indexation ; un hook ferait
  // redessiner TOUT le graphe (des milliers d'éléments) à chaque
  // publication, alors que les nouveautés ne sont appliquées qu'au plus
  // toutes les 2 s. Mesure (2000 notes) : ces rendus inutiles prenaient le
  // fil principal pendant le placement. Seules les applications redessinent.
  useEffect(() => {
    if (phase !== 'ready') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const run = () => {
      timer = null;
      lastIndexApply.current = Date.now();
      applyIndex(vaultLinkIndex.getSnapshot());
    };
    // Pendant une indexation, les nouveautés sont appliquées au plus toutes
    // les 2 s : chaque application redessine et réchauffe la simulation.
    const onPublish = () => {
      if (timer) return;
      const running = vaultLinkIndex.getSnapshot().progress.running;
      const wait = running ? Math.max(0, lastIndexApply.current + INDEX_APPLY_MS - Date.now()) : 0;
      if (wait === 0) run();
      else timer = setTimeout(run, wait);
    };
    onPublish();
    const unsubscribe = vaultLinkIndex.subscribe(onPublish);
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
    // applyIndex ne lit que des refs et des setters stables.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // Épingles modifiées (ici ou par un autre appareil, via la synchro) : les
  // nœuds de la simulation suivent et le reste se réorganise.
  useEffect(() => {
    if (simNodesRef.current.length === 0) return;
    applyPins(simNodesRef.current, graphSettings.pins);
    simRef.current?.reheat();
    kick();
    // kick ne lit que des refs et des setters stables.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphSettings.pins]);

  // Composition ou visibilité des groupes modifiée : met à jour la config
  // d'ancres et réchauffe la simulation en douceur sans figer l'interface.
  useEffect(() => {
    groupForceRef.current = groupForceConfig;
  }, [groupForceConfig]);

  useEffect(() => {
    if (lastGroupSigRef.current === null) {
      lastGroupSigRef.current = groupSig;
      return;
    }
    if (lastGroupSigRef.current === groupSig) return;
    lastGroupSigRef.current = groupSig;
    if (simNodesRef.current.length === 0 || !simRef.current) return;
    simRef.current.reheat(0.65);
    kick();
    // kick ne lit que des refs et des setters stables.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupSig]);

  useEffect(() => {
    const control = new AbortController();
    const { signal } = control;
    const load = async () => {
      setPhase('listing');
      setLoadError(null);
      setProgress(null);
      setFacets(new Map());
      setImageRefs(new Map());
      setLinkTypes({ table: new Map(), counts: new Map() });
      fileSizesRef.current = new Map();
      setNodeMenu(null);
      try {
        const vault = typeof window === 'undefined' ? undefined : window.vault;
        if (!vault) throw new Error('Le coffre n’est pas disponible sur cet appareil.');
        vaultKeyRef.current = (await vault.getCurrentPath().catch(() => null)) ?? '';
        const tree = await getSharedVaultTree(vaultKeyRef.current || null);
        if (signal.aborted) return;
        groupContentLoadedRef.current = false;

        // 1. LES NŒUDS TOUT DE SUITE : une note = un nœud, sans lire un seul
        //    fichier. La simulation démarre aussitôt.
        const model = createGraphModel(tree);
        // Positions mémorisées pour ce coffre : le graphe apparaît déjà placé.
        // Mémoire de la session d'abord (instantané), disque ensuite.
        const key = vaultKeyRef.current;
        const cachedJson = key ? (sessionPositions.get(key) ?? (await positionStorage.load(key).catch(() => null))) : null;
        if (signal.aborted) return;
        const placedIds = new Set<string>();
        const placed = cachedJson ? applyCachedPositions(model.nodes, cachedJson, placedIds) : 0;
        const warm = model.nodes.length > 0 && placed / model.nodes.length >= 0.8;
        if (!warm) spiralLayout(model.nodes);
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
        setEdges([]);
        simRef.current = null;
        simNodesRef.current = [];
        warmRef.current = false;

        // 2. LIENS, TAGS, PROPRIÉTÉS, IMAGES DEPUIS L'INDEX DES LIENS de l'app
        //    (lib/linkIndex) : aucune lecture de fichier ici. Ce qui est déjà
        //    indexé est appliqué AVANT le premier affichage (le placement en
        //    tient compte) ; le reste arrive au fil de l'indexation en
        //    arrière-plan (effet « linkIndex » plus bas).
        indexStateRef.current = {
          model,
          applied: new Set(),
          markdown: model.nodes.filter((n) => n.kind === 'markdown').length,
          facets: new Map(),
          images: new Map(),
          typeTable: new Map(),
          typeCounts: new Map(),
        };
        applyIndex(vaultLinkIndex.getSnapshot());
        if (warm) {
          // Nouveaux nœuds près de leurs voisins, reprise à chaud.
          placeNearNeighbors(model.nodes, model.edges, placedIds);
        } else if (model.nodes.length > 0) {
          // Pas de positions connues : placement HORS ÉCRAN avant le premier
          // affichage (le pied de page indique « Placement du graphe… »).
          setSettling(true);
          const offNodes = model.nodes.map((n) => ({ ...n }));
          applyPins(offNodes, pinsRef.current);
          const off = createForceSimulation(offNodes, () => model.edges, forcesRef.current, undefined, undefined, undefined, () => groupForceRef.current);
          await settleOffscreen(off.step, { signal, maxMs: OFFSCREEN_MAX_MS });
          setSettling(false);
          if (signal.aborted) return;
          offNodes.forEach((n, i) => {
            model.nodes[i].x = n.x;
            model.nodes[i].y = n.y;
          });
        }
        warmRef.current = true;
        setPhase('ready');
        restartSimulation(forcesRef.current, WARM_START_HEAT);

        // 3. Groupes de couleur qui interrogent le TEXTE des notes : lecture
        //    en arrière-plan comme avant (le graphe est déjà affiché).
        if (!groupsNeedContentRef.current) return;
        groupContentLoadedRef.current = true;
        const contents: Record<string, string> = {};
        let lastGroupPublish = Date.now();
        await loadGraphLinks(createGraphModel([]), plan, {
          readNote: (relPath) => vault.readNote(relPath),
          onContent: (relPath, content) => {
            contents[relPath] = content;
          },
          signal,
          onFlush: ({ final: isFinal }) => {
            if (signal.aborted || isFinal || Date.now() - lastGroupPublish < GROUP_REFRESH_MS) return;
            lastGroupPublish = Date.now();
            setGroupSource({ docOf: createGraphDocResolver({ ...contents }), entries: nodeEntries });
          },
        });
        if (signal.aborted) return;
        setGroupSource({ docOf: createGraphDocResolver(contents), entries: nodeEntries });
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
      if (pumpTimer.current) cancelRaf(pumpTimer.current);
      pumpTimer.current = null;
      if (positionsTimer.current) clearTimeout(positionsTimer.current);
      positionsTimer.current = null;
      // Fermeture du graphe : positions courantes gardées pour la session
      // (la prochaine ouverture repart exactement d'ici).
      if (vaultKeyRef.current && simNodesRef.current.length > 0 && warmRef.current) {
        sessionPositions.set(vaultKeyRef.current, serializePositions(simNodesRef.current));
      }
      simRef.current = null;
    };
    // restartSimulation/kick ne lisent que des refs et des setters stables.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  // Un groupe `tag:` / `[propriété]` / texte ajouté APRÈS l'ouverture, alors
  // que le contenu n'avait pas été lu (aucun groupe n'en avait besoin), restait
  // à « 0 fichier » jusqu'au rechargement : on lit alors le contenu une fois.
  useEffect(() => {
    const needs = (JSON.parse(queriesKey) as string[]).some((q) => compileGroupQuery(q)?.needsContent);
    if (needs && phase === 'ready' && !groupContentLoadedRef.current) setGroupContentRequest((k) => k + 1);
  }, [queriesKey, phase]);

  useEffect(() => {
    if (groupContentRequest === 0 || groupContentLoadedRef.current || phase !== 'ready') return;
    const vault = typeof window === 'undefined' ? undefined : window.vault;
    const model = modelRef.current;
    if (!vault || !model) return;
    groupContentLoadedRef.current = true;
    const control = new AbortController();
    const { signal } = control;
    const nodeEntries = model.nodes.map((n) => ({
      relPath: n.id,
      name: n.name,
      fileName: n.id.slice(n.id.lastIndexOf('/') + 1),
      kind: n.kind,
    }));
    void (async () => {
      const contents: Record<string, string> = {};
      let lastGroupPublish = Date.now();
      try {
        const tree = await getSharedVaultTree(vaultKeyRef.current || null);
        if (signal.aborted) return;
        await loadGraphLinks(createGraphModel([]), planGraphReads(tree), {
          readNote: (relPath) => vault.readNote(relPath),
          onContent: (relPath, content) => {
            contents[relPath] = content;
          },
          signal,
          onFlush: ({ final: isFinal }) => {
            if (signal.aborted || isFinal || Date.now() - lastGroupPublish < GROUP_REFRESH_MS) return;
            lastGroupPublish = Date.now();
            setGroupSource({ docOf: createGraphDocResolver({ ...contents }), entries: nodeEntries });
          },
        });
        if (signal.aborted) return;
        setGroupSource({ docOf: createGraphDocResolver(contents), entries: nodeEntries });
      } catch (error) {
        if (!signal.aborted) {
          groupContentLoadedRef.current = false;
          console.error('[graphe] lecture du contenu pour les groupes impossible :', error);
        }
      }
    })();
    return () => control.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupContentRequest]);

//////// 2. Dérivés, zoom/pan et rendu (svg, poignée, panneau) /////////////

  const recompute = (next: ForceOptions) => {
    forcesRef.current = next;
    setForces(next);
    if (recomputeTimer.current) clearTimeout(recomputeTimer.current);
    recomputeTimer.current = setTimeout(() => restartSimulation(next), 300);
  };

  const q = recherche.trim().toLowerCase();
  // Recherche « surligner » (lib/graph/graphHighlight.ts) : ne masque rien.
  const searchHighlight = graphSettings.searchMode === 'highlight';
  // Dérivés mémoïsés : un nouveau rendu (changement de préférences à la
  // validation d'un groupe, zoom…) ne refiltre ni ne recalcule les bornes
  // des centaines de nœuds si rien de pertinent n'a bougé.
  // Images des nœuds : lues seulement quand l'option est active, après la
  // lecture des liens (imageRefs n'est publié qu'à la fin), 3 par 3.
  const imagesOn = graphSettings.images === true;
  // Flèches de sens des liens : activées par défaut.
  const arrowsOn = graphSettings.arrows !== false;
  useEffect(() => {
    if (!imagesOn || imageRefs.size === 0) return;
    let cancelled = false;
    const cache = imageCacheFor(vaultKeyRef.current);
    const queue = [...imageRefs].slice(0, MAX_NODE_IMAGES);
    const found = new Map<string, string>();
    const worker = async () => {
      for (let item = queue.shift(); item && !cancelled; item = queue.shift()) {
        const [id, ref] = item;
        const url = ref.kind === 'url' ? ref.url : await cache.get(ref.target);
        if (cancelled) return;
        if (url) {
          found.set(id, url);
          setImageUrls(new Map(found));
        }
      }
    };
    for (let i = 0; i < IMAGE_READ_CONCURRENCY; i++) void worker();
    return () => {
      cancelled = true;
    };
  }, [imagesOn, imageRefs]);

  const hiddenTypes = useMemo(() => new Set(graphSettings.hiddenLinkTypes ?? []), [graphSettings.hiddenLinkTypes]);
  const graphFilter = graphSettings.filter;
  // PANNEAU SIMPLIFIÉ (30/12/2026) : résumés des sections repliables et
  // réinitialisation de la recherche et des filtres. Ne touche ni aux vues
  // enregistrées, ni aux groupes, ni aux épingles, ni à l'apparence.
  const selectedTagCount = (graphFilter?.tags?.length ?? 0) + (graphFilter?.props?.length ?? 0);
  const tagSummary = selectedTagCount > 0 ? `${selectedTagCount} actif${selectedTagCount > 1 ? 's' : ''}` : undefined;
  const displayActive = (showOrphans ? 0 : 1) + hiddenTypes.size;
  const displaySummary = displayActive > 0 ? `${displayActive} masqué${displayActive > 1 ? 's' : ''}` : undefined;
  const savedViewCount = Object.keys(graphSettings.views ?? {}).length;
  const viewSummary = savedViewCount > 0 ? String(savedViewCount) : undefined;
  const resetGraphPanel = () => {
    setRecherche('');
    setShowOrphans(true);
    void updateGraphSettings((cur) => {
      const next = { ...cur };
      delete next.searchMode;
      delete next.filter;
      delete next.hiddenLinkTypes;
      return next;
    });
  };
  const focus = graphSettings.focus;
  const focusDist = useMemo(() => (focus ? focusNeighborhood(focus.ids, edges, focus.depth) : null), [focus, edges]);
  const hideOutOfFocus = Boolean(focusDist && focus?.mode === 'hide');
  const setFocus = (next: GraphFocus | undefined) => void updateGraphSettings((cur) => withFocus(cur, next));
  const filterOn = isFilterActive(graphFilter);
  // FILTRAGE (orphelins, recherche, filtre, focus, types de liens) : ne
  // dépend que de l'identité des nœuds et des liens, PAS des positions — la
  // simulation qui avance ne refiltre rien. Les positions sont lues en
  // place dans les nœuds de la simulation, et les bornes recalculées à
  // chaque dessin (O(n), négligeable).
  const { visibles, visibleById, edgesVisibles } = useMemo(() => {
    const orphelinIds = new Set(nodes.filter((n) => n.links === 0).map((n) => n.id));
    const shown = nodes.filter(
      (n) =>
        !hiddenPaths.has(n.id) &&
        (showOrphans || !orphelinIds.has(n.id)) &&
        (!q || searchHighlight || n.name.toLowerCase().includes(q) || n.folder.toLowerCase().includes(q)) &&
        (!filterOn || noteMatchesFilter(facets.get(n.id), graphFilter)) &&
        (!hideOutOfFocus || Boolean(focusDist?.has(n.id))),
    );
    const byId = new Map(shown.map((n) => [n.id, n]));
    const shownEdges = edges.filter(
      (e) => byId.has(e.source) && byId.has(e.target) && isEdgeVisible(linkTypes.table.get(pairKey(e.source, e.target)), hiddenTypes),
    );
    return { visibles: shown, visibleById: byId, edgesVisibles: shownEdges };
  }, [nodes, edges, hiddenPaths, showOrphans, q, searchHighlight, filterOn, facets, graphFilter, hideOutOfFocus, focusDist, linkTypes, hiddenTypes]);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of visibles) {
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x > maxX) maxX = n.x;
    if (n.y > maxY) maxY = n.y;
  }
  const worldBubbles = computeGroupBubbles(visibles, groups, groupIndicesByPath, { hierarchy: groupHierarchy });
  for (const b of worldBubbles) {
    if (b.x - b.radius < minX) minX = b.x - b.radius;
    if (b.y - b.radius - 16 < minY) minY = b.y - b.radius - 16;
    if (b.x + b.radius > maxX) maxX = b.x + b.radius;
    if (b.y + b.radius > maxY) maxY = b.y + b.radius;
  }
  const bounds = visibles.length === 0 ? { minX: -100, minY: -100, maxX: 100, maxY: 100 } : { minX, minY, maxX, maxY };
  const spanX = Math.max(1, bounds.maxX - bounds.minX);
  const spanY = Math.max(1, bounds.maxY - bounds.minY);
  const fitScale = Math.min((width - (panneau ? panneauEffectif + 40 : 80)) / spanX, (height - 150) / spanY, 3);
  // VUE (zoom + décalage), calculs dans lib/graph/graphViewport.ts :
  //   • molette / pavé tactile (PC) : zoom CENTRÉ SUR LE CURSEUR ;
  //   • pincement à deux doigts (mobile) : zoom autour des doigts + déplacement ;
  //   • glisser (souris ou un doigt) : déplace le graphe ;
  //   • boutons − / + (pas ×1,25 au centre du cadre) et ⤢ (recentrer).
  const [view, setView] = useState<Viewport>({ zoom: 1, pan: { x: 0, y: 0 } });
  const { zoom, pan } = view;
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  });
  // ZOOM ET DÉPLACEMENT FLUIDES (web, 13/12/2026) : pendant un geste
  // (molette, glisser), la vue n'est PAS redessinée à chaque événement —
  // redessiner ~4 700 nœuds SVG prenait jusqu'à 1,3 s par image en zoom.
  // Le calque (canvas des liens + SVG des nœuds) reçoit une simple
  // transformation CSS (composée par le GPU, comme le sprite d'Obsidian),
  // et la vraie vue est appliquée 140 ms après le dernier événement.
  // Écran : s = (x − minX)·fit·zoom + 30 + pan ⇒ passer de la vue v0 à v1
  // revient à s1 = k·s0 + t, avec k = zoom1/zoom0.
  const layerRef = useRef<View | null>(null);
  const pendingViewRef = useRef<Viewport | null>(null);
  const viewCommitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queueView = useCallback((update: (v: Viewport) => Viewport) => {
    const el = layerRef.current as unknown as HTMLElement | null;
    if (Platform.OS !== 'web' || !el || !el.style) {
      setView(update);
      return;
    }
    const v0 = viewRef.current;
    const v1 = update(pendingViewRef.current ?? v0);
    pendingViewRef.current = v1;
    const k = v1.zoom / v0.zoom;
    const tx = 30 + v1.pan.x - k * (30 + v0.pan.x);
    const ty = 40 + v1.pan.y - k * (40 + v0.pan.y);
    el.style.transformOrigin = '0 0';
    el.style.transform = `translate(${tx}px, ${ty}px) scale(${k})`;
    if (viewCommitTimer.current) clearTimeout(viewCommitTimer.current);
    viewCommitTimer.current = setTimeout(() => {
      viewCommitTimer.current = null;
      const next = pendingViewRef.current;
      pendingViewRef.current = null;
      if (next) setView(next);
    }, 140);
  }, []);
  // La vraie vue est dessinée : la transformation provisoire disparaît.
  useLayoutEffect(() => {
    const el = layerRef.current as unknown as HTMLElement | null;
    if (Platform.OS === 'web' && el?.style && !pendingViewRef.current) el.style.transform = '';
  });
  useEffect(
    () => () => {
      if (viewCommitTimer.current) clearTimeout(viewCommitTimer.current);
    },
    [],
  );
  const boxRef = useRef<View | null>(null);
  const [boxNode, setBoxNode] = useState<View | null>(null);
  const setBox = useCallback((node: View | null) => {
    boxRef.current = node;
    setBoxNode(node);
  }, []);
  const boxSize = useRef({ w: 0, h: 0 });
  // Même taille, en ÉTAT : sert au culling pendant le rendu.
  const [boxDims, setBoxDims] = useState({ w: 0, h: 0 });
  const boxOrigin = useRef<Point>({ x: 0, y: 0 });
  const gesture = useRef<{
    mode: 'none' | 'pan' | 'pinch' | 'node';
    last: Point;
    start: Point;
    moved: boolean;
    pinch: PinchStart | null;
    // Nœud saisi (glissement) : cherché UNE fois, au premier vrai mouvement.
    dragChecked: boolean;
    dragId: string | null;
    dragWorld: Point | null;
  }>({ mode: 'none', last: { x: 0, y: 0 }, start: { x: 0, y: 0 }, moved: false, pinch: null, dragChecked: false, dragId: null, dragWorld: null });
  // Cadrage gelé pendant le glissement d'un nœud (voir l'en-tête du fichier).
  const [frozen, setFrozen] = useState<{ minX: number; minY: number; fit: number } | null>(null);
  const frozenRef = useRef<{ minX: number; minY: number; fit: number } | null>(null);
  // Un glisser qui finit sur un nom de nœud ne doit pas ouvrir la note.
  const lastDragEnd = useRef(0);
  // Nœuds en coordonnées d'écran (remplis après chaque rendu), pour viser un
  // nœud : clic droit (écouteur natif) ou appui long.
  const hitNodesRef = useRef<{ id: string; x: number; y: number; r: number }[]>([]);
  const openNodeMenuAt = useCallback((point: Point) => {
    const id = hitTestNodes(hitNodesRef.current, point);
    if (!id) return false;
    setNodeMenu({ id, ...clampMenuPosition(point, boxSize.current) });
    return true;
  }, []);
  // (Dés)épingler : un nœud libre est épinglé à sa position ACTUELLE.
  const setPinned = useCallback(
    (id: string, pinned: boolean) => {
      const sim = simNodesRef.current.find((n) => n.id === id);
      void updateGraphSettings((cur) => withPin(cur, id, pinned && sim ? { x: sim.x, y: sim.y } : null));
    },
    [updateGraphSettings],
  );
  const togglePinAt = useCallback(
    (point: Point) => {
      const id = hitTestNodes(hitNodesRef.current, point, 4);
      if (id) setPinned(id, !pinsRef.current?.[id]);
    },
    [setPinned],
  );
  const zoomFromButton = (factor: number) =>
    setView((v) => zoomAtPoint(v, factor, { x: boxSize.current.w / 2, y: boxSize.current.h / 2 }));

  // Échap (PC) : ferme l'éditeur de lien s'il est ouvert, sinon quitte le focus.
  const focusActive = Boolean(focus);
  const edgeEditorOpen = Boolean(selectedEdge);
  useEffect(() => {
    if (Platform.OS !== 'web' || (!focusActive && !edgeEditorOpen) || typeof document === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (edgeEditorOpen) {
        setSelectedEdge(null);
        return;
      }
      if (focusActive) void updateGraphSettings((cur) => withFocus(cur, undefined));
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [focusActive, edgeEditorOpen, updateGraphSettings]);

  // Molette (web/desktop) : écouteur NATIF non passif (preventDefault doit
  // marcher, sinon la page défile en même temps) ; point de zoom = curseur.
  useEffect(() => {
    if (Platform.OS !== 'web' || !boxNode) return;
    const el = boxNode as unknown as HTMLElement;
    if (typeof el.addEventListener !== 'function') return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      queueView((v) => zoomAtPoint(v, wheelZoomFactor(e), { x: e.clientX - rect.left, y: e.clientY - rect.top }));
    };
    // Clic droit sur un nœud : menu du nœud (le menu du navigateur est
    // supprimé dans le graphe dans tous les cas).
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      openNodeMenuAt({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    };
    // Double-clic sur un nœud : (dés)épingle à sa position actuelle.
    const onDoubleClick = (e: MouseEvent) => {
      const rect = el.getBoundingClientRect();
      togglePinAt({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    };
    const onMouseMove = (e: MouseEvent) => {
      if (gesture.current.mode !== 'none') return;
      const rect = el.getBoundingClientRect();
      const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      const hit = hitTestEdges(hitEdgesRef.current, pt, hitNodesRef.current, { threshold: EDGE_HIT_THRESHOLD_WEB });
      const nextKey = hit ? hit.key : null;
      if (hoveredEdgeKeyRef.current !== nextKey) {
        hoveredEdgeKeyRef.current = nextKey;
        setHoveredEdgeKey(nextKey);
      }
    };
    const onMouseLeave = () => {
      if (hoveredEdgeKeyRef.current !== null) {
        hoveredEdgeKeyRef.current = null;
        setHoveredEdgeKey(null);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('contextmenu', onContextMenu);
    el.addEventListener('dblclick', onDoubleClick);
    el.addEventListener('mousemove', onMouseMove);
    el.addEventListener('mouseleave', onMouseLeave);
    return () => {
      el.removeEventListener('dblclick', onDoubleClick);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('contextmenu', onContextMenu);
      el.removeEventListener('mousemove', onMouseMove);
      el.removeEventListener('mouseleave', onMouseLeave);
    };
  }, [boxNode, openNodeMenuAt, togglePinAt, queueView]);

  // Appui long (mobile) : ouvre le menu si le doigt n'a pas bougé.
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelLongPress = () => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
    longPressTimer.current = null;
  };
  useEffect(() => cancelLongPress, []);

  // Fin d'un geste : un nœud glissé est ÉPINGLÉ là où il a été lâché (une
  // seule écriture des préférences, pas une par mouvement).
  const endGesture = (endedAt: number) => {
    cancelLongPress();
    const g = gesture.current;
    if (g.moved) lastDragEnd.current = endedAt;
    if (g.mode === 'node' && g.dragId && g.dragWorld) {
      const id = g.dragId;
      const world = g.dragWorld;
      void updateGraphSettings((cur) => withPin(cur, id, { x: world.x, y: world.y }));
    }
    if (g.mode === 'node') {
      frozenRef.current = null;
      setFrozen(null);
    }
    if (!g.moved && g.mode === 'none') {
      const pt = toBox(g.start);
      const hitEdge = hitTestEdges(hitEdgesRef.current, pt, hitNodesRef.current, {
        threshold: Platform.OS === 'web' ? EDGE_HIT_THRESHOLD_WEB : EDGE_HIT_THRESHOLD_TOUCH,
      });
      if (hitEdge) {
        const mid = { x: (hitEdge.x1 + hitEdge.x2) / 2, y: (hitEdge.y1 + hitEdge.y2) / 2 };
        const pos = clampMenuPosition(mid, boxSize.current, { w: 260, h: 145 });
        setNodeMenu(null);
        setSelectedEdge({ key: hitEdge.key, source: hitEdge.source, target: hitEdge.target, ...pos });
        setEdgeLabelDraft(getEdgeLabel(graphSettings, hitEdge.source, hitEdge.target) ?? '');
      } else if (selectedEdge) {
        setSelectedEdge(null);
      }
    }
    g.mode = 'none';
    g.pinch = null;
    g.dragId = null;
    g.dragWorld = null;
  };

  // Doigts/souris du responder → points de page (la souris n'a pas toujours `touches`).
  const pointsOf = (e: { nativeEvent: { touches?: readonly { pageX: number; pageY: number }[]; pageX: number; pageY: number } }): Point[] => {
    const touches = e.nativeEvent.touches;
    if (touches && touches.length > 0) return Array.from(touches, (t) => ({ x: t.pageX, y: t.pageY }));
    return [{ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY }];
  };
  const toBox = (p: Point): Point => ({ x: p.x - boxOrigin.current.x, y: p.y - boxOrigin.current.y });
  const mapMinX = frozen?.minX ?? bounds.minX;
  const mapMinY = frozen?.minY ?? bounds.minY;
  const scale = (frozen?.fit ?? fitScale) * zoom;
  // Nœuds et noms suivent le zoom (voir nodeZoomFactor, graphViewport.ts).
  const nodeZoom = nodeZoomFactor(zoom);
  const lookAtZoom = (n: GraphNode): NodeLook => scaleNodeLook(lookOf(n), nodeZoom);
  const toScreenX = (x: number) => (x - mapMinX) * scale + 30 + pan.x;
  const toScreenY = (y: number) => (y - mapMinY) * scale + 40 + pan.y;
  const radiusOf = (n: GraphNode) =>
    (nodeSizeFn === 'degree' || !metricNorm ? 3 + Math.min(9, n.links * 0.9) : radiusFromNorm(metricNorm.get(n.id))) * (0.5 + nodeScale);
  const shapeOf = (id: string): NodeShape =>
    resolveNodeShape({
      note: graphSettings.noteShapes?.[id],
      property: propShapes.get(id),
      group: groupShapeByPath.get(id),
      global: graphSettings.shape,
    });

  // Apparence finale d'un nœud (taille, couleur, contour) : base + mise en
  // évidence de la note active (lib/graph/graphHighlight.ts).
  const highlightActive = graphSettings.highlightActive !== false;
  const highlightOpen = graphSettings.highlightOpen !== false;
  const searchHits = q ? visibles.filter((n) => n.name.toLowerCase().includes(q) || n.folder.toLowerCase().includes(q)).length : 0;
  const lookOf = (n: GraphNode): NodeLook =>
    nodeLook(
      n.id,
      baseLook(radiusOf(n), colorByPath.get(n.id) ?? folderColor(n.folder)),
      {
        activePath,
        highlightActive,
        openPaths,
        highlightOpen,
        searching: searchHighlight && q.length > 0,
        searchHit: Boolean(q) && (n.name.toLowerCase().includes(q) || n.folder.toLowerCase().includes(q)),
      },
      { accent: theme.accent, text: theme.text },
    );

  // EXPORT (lib/graph/graphExport.ts) : tout le graphe visible, à l'échelle
  // « ajustée » (zoom 1, sans déplacement), mêmes formes, couleurs, tailles,
  // opacités et étiquettes qu'à l'écran. Fichier écrit à la racine du coffre.
  const exportGraph = async (format: 'svg' | 'png') => {
    const vault = typeof window === 'undefined' ? undefined : window.vault;
    if (!vault) return;
    const fit = frozen?.fit ?? fitScale;
    const ex = (x: number) => (x - mapMinX) * fit;
    const ey = (y: number) => (y - mapMinY) * fit;
    const { svg, width: w, height: h } = buildGraphSvg({
      background: theme.background,
      textColor: theme.text,
      surfaceColor: theme.background,
      borderColor: theme.border,
      bubbles: worldBubbles.map((b) => ({
        x: ex(b.x),
        y: ey(b.y),
        r: Math.max(16, b.radius * fit),
        color: b.color,
        label: b.label,
        depth: b.depth,
      })),
      edges: edgesVisibles.flatMap((e) => {
        const a = visibleById.get(e.source);
        const b = visibleById.get(e.target);
        if (!a || !b) return [];
        const edgeDimmed = focusDist !== null && !(focusDist.has(e.source) && focusDist.has(e.target));
        const edgeLabel = getEdgeLabel(graphSettings, e.source, e.target);
        return [{
          x1: ex(a.x),
          y1: ey(a.y),
          x2: ex(b.x),
          y2: ey(b.y),
          color: '#c98a9a',
          width: linkWidth * linkFactor(linkSizeFn, pairCount(linkStats.directed, e.source, e.target)),
          opacity: edgeDimmed ? 0.08 : 0.55,
          ...(edgeLabel ? { label: edgeLabel } : {}),
          ...(arrowsOn
            ? (() => {
                const dir = linkDirection(linkStats.directed, e.source, e.target);
                return { r1: lookOf(a).r, r2: lookOf(b).r, arrowAtEnd: dir.toTarget, arrowAtStart: dir.toSource };
              })()
            : {}),
        }];
      }),
      nodes: visibles.map((n) => {
        const isMatch = q && (n.name.toLowerCase().includes(q) || n.folder.toLowerCase().includes(q));
        const dimmed = focusDist !== null && !focusDist.has(n.id);
        const inFocus = Boolean(focus?.ids.includes(n.id));
        const look = lookOf(n);
        const showLabel = look.forceLabel || inFocus || (!dimmed && (zoom >= textThreshold || Boolean(isMatch) || n.links >= 5));
        return {
          x: ex(n.x),
          y: ey(n.y),
          r: look.r,
          shape: shapeOf(n.id),
          fill: look.fill,
          stroke: look.stroke,
          strokeWidth: look.strokeWidth,
          opacity: nodeOpacity(dimmed, look),
          label: showLabel ? n.name : undefined,
          bold: inFocus || look.bold,
          pinned: Boolean(graphSettings.pins?.[n.id]),
        };
      }),
    });
    const name = exportFileName(new Date(), format);
    try {
      if (format === 'svg') {
        await vault.writeNote(name, svg);
      } else {
        if (!vault.writeNoteBinary) throw new Error('PNG non disponible ici');
        await vault.writeNoteBinary(name, await svgToPngBase64(svg, w, h));
      }
      setExportMsg(`Enregistré à la racine du coffre : ${name}`);
    } catch (err) {
      setExportMsg(`Échec de l’export : ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  // CE QUI SERA DESSINÉ (lib/graph/graphRender.ts) : seulement ce qui
  // touche l'écran (culling), arêtes regroupées en quelques <Path>, et au
  // plus LABEL_BUDGET noms (les plus liés) en plus des noms imposés — en
  // dézoomant, les petits nœuds perdent leur nom.
  const viewRect = boxDims.w > 0 ? screenRect(boxDims.w, boxDims.h) : null;
  const drawNodes: { n: GraphNode; sx: number; sy: number; look: NodeLook; dimmed: boolean; inFocus: boolean; forced: boolean; eligible: boolean }[] = [];
  for (const n of visibles) {
    const sx = toScreenX(n.x);
    const sy = toScreenY(n.y);
    if (viewRect && !pointInRect(sx, sy, viewRect)) continue;
    const look = lookOf(n);
    const isMatch = Boolean(q) && (n.name.toLowerCase().includes(q) || n.folder.toLowerCase().includes(q));
    const dimmed = focusDist !== null && !focusDist.has(n.id);
    const inFocus = Boolean(focus?.ids.includes(n.id));
    const forced = Boolean(look.forceLabel) || inFocus || (!dimmed && isMatch);
    const eligible = !forced && !dimmed && (zoom >= textThreshold || n.links >= 5);
    drawNodes.push({ n, sx, sy, look, dimmed, inFocus, forced, eligible });
  }
  const labelled = pickLabels(drawNodes.filter((d) => d.eligible).map((d) => ({ id: d.n.id, links: d.n.links })));
  const activeEdgeKey = selectedEdge?.key ?? hoveredEdgeKey;
  const edgeSegments: EdgeSegment[] = [];
  const arrowSegments: ArrowSegment[] = [];
  const hitEdges: HitEdge[] = [];
  const edgeLabelSegments: EdgeLabelSegment[] = [];
  let highlightedEdgeSegment: EdgeSegment | null = null;
  for (const e of edgesVisibles) {
    const a = visibleById.get(e.source);
    const b = visibleById.get(e.target);
    if (!a || !b) continue;
    const x1 = toScreenX(a.x);
    const y1 = toScreenY(a.y);
    const x2 = toScreenX(b.x);
    const y2 = toScreenY(b.y);
    const edgeDimmed = focusDist !== null && !(focusDist.has(e.source) && focusDist.has(e.target));
    const seg: EdgeSegment = {
      x1,
      y1,
      x2,
      y2,
      width: linkWidth * linkFactor(linkSizeFn, pairCount(linkStats.directed, e.source, e.target)),
      opacity: edgeDimmed ? 0.08 : 0.55,
    };
    edgeSegments.push(seg);
    const key = edgeLabelKey(e.source, e.target);
    const isHighlighted = activeEdgeKey === key;
    if (isHighlighted) highlightedEdgeSegment = seg;
    if (!viewRect || Math.max(x1, x2) >= viewRect.minX && Math.min(x1, x2) <= viewRect.maxX && Math.max(y1, y2) >= viewRect.minY && Math.min(y1, y2) <= viewRect.maxY) {
      hitEdges.push({
        key,
        source: e.source,
        target: e.target,
        x1,
        y1,
        x2,
        y2,
        r1: radiusOf(a) * nodeZoom,
        r2: radiusOf(b) * nodeZoom,
      });
    }
    if (arrowsOn) {
      // Sens lu dans `directed` (jamais dans source/target de l'arête, qui
      // dépend de l'ordre de lecture) : pointe côté cible, ou aux deux bouts
      // si les deux notes se citent.
      const dir = linkDirection(linkStats.directed, e.source, e.target);
      if (dir.toTarget || dir.toSource) {
        arrowSegments.push({
          ...seg,
          r1: lookAtZoom(a).r,
          r2: lookAtZoom(b).r,
          arrowAtEnd: dir.toTarget,
          arrowAtStart: dir.toSource,
        });
      }
    }
    const label = getEdgeLabel(graphSettings, e.source, e.target);
    if (label) {
      edgeLabelSegments.push({
        key,
        mx: (x1 + x2) / 2,
        my: (y1 + y2) / 2,
        label,
        length: Math.hypot(x2 - x1, y2 - y1),
        dimmed: edgeDimmed,
        highlighted: isHighlighted,
      });
    }
  }
  const screenBubbles = projectGroupBubbles(worldBubbles, toScreenX, toScreenY, scale, zoom);
  const visibleSvgBubbles = EDGES_ON_CANVAS
    ? []
    : screenBubbles.filter((b) => !viewRect || bubbleInRect(b, viewRect));
  // Web : arêtes et bulles sur canvas (GraphEdgesCanvas) — pas de chaîne SVG à bâtir.
  const edgeBatches = EDGES_ON_CANVAS ? [] : batchEdges(edgeSegments, viewRect);
  const arrowBatches = EDGES_ON_CANVAS ? [] : batchArrowPaths(arrowSegments, viewRect);
  const visibleSvgEdgeLabels = EDGES_ON_CANVAS
    ? []
    : edgeLabelSegments.filter(
        (item) => shouldShowEdgeLabel(item.length, zoom, item.highlighted) && (!viewRect || pointInRect(item.mx, item.my, viewRect)),
      );

  useEffect(() => {
    hitNodesRef.current = drawNodes.map((d) => ({ id: d.n.id, x: d.sx, y: d.sy, r: d.look.r * nodeZoom }));
    hitEdgesRef.current = hitEdges;
  });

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
          <Pressable onPress={() => zoomFromButton(1 / BUTTON_ZOOM_STEP)} accessibilityRole="button" style={[styles.zoomButton, { borderColor: theme.border }]}>
            <Text style={{ color: theme.text }}>−</Text>
          </Pressable>
          <Text style={{ color: theme.textMuted, fontSize: 12, minWidth: 40, textAlign: 'center' }}>{Math.round(zoom * 100)}%</Text>
          <Pressable onPress={() => zoomFromButton(BUTTON_ZOOM_STEP)} accessibilityRole="button" style={[styles.zoomButton, { borderColor: theme.border }]}>
            <Text style={{ color: theme.text }}>+</Text>
          </Pressable>
          <Pressable
            onPress={() => setView({ zoom: 1, pan: { x: 0, y: 0 } })}
            accessibilityRole="button"
            accessibilityLabel="Recentrer le graphe"
            style={[styles.zoomButton, { borderColor: theme.border }]}
          >
            <Text style={{ color: theme.text }}>⤢</Text>
          </Pressable>
          <Pressable onPress={() => setPanneau((v) => !v)} accessibilityRole="button" style={[styles.zoomButton, { borderColor: theme.border }]}>
            <Text style={{ color: theme.text }}>⚙</Text>
          </Pressable>
        </View>

        {phase === 'listing' ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: theme.textMuted }}>{settling ? 'Placement du graphe…' : 'Lecture du coffre…'}</Text>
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
          <>
          {focus && (
            <View
              accessibilityLabel="Bandeau du focus"
              style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginHorizontal: 12, marginBottom: 6 }}
            >
              <Text numberOfLines={1} style={{ color: theme.text, fontSize: 12, fontWeight: '600', flexShrink: 1 }}>
                🎯 Focus : {focus.ids.map((id) => id.slice(id.lastIndexOf('/') + 1).replace(/\.(md|markdown)$/i, '')).join(', ')}
              </Text>
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>Profondeur</Text>
              {[1, 2, 3].map((d) => (
                <Pressable
                  key={d}
                  onPress={() => setFocus({ ...focus, depth: d })}
                  accessibilityRole="button"
                  accessibilityLabel={`Profondeur ${d}`}
                  accessibilityState={{ selected: focus.depth === d }}
                  style={[styles.focusChip, { borderColor: focus.depth === d ? theme.accent : theme.border, backgroundColor: focus.depth === d ? theme.accent : 'transparent' }]}
                >
                  <Text style={{ color: focus.depth === d ? '#ffffff' : theme.text, fontSize: 12 }}>{d}</Text>
                </Pressable>
              ))}
              <Pressable
                onPress={() => setFocus({ ...focus, mode: focus.mode === 'dim' ? 'hide' : 'dim' })}
                accessibilityRole="button"
                style={[styles.focusChip, { borderColor: theme.border }]}
              >
                <Text style={{ color: theme.text, fontSize: 12 }}>{focus.mode === 'dim' ? 'Masquer le reste' : 'Estomper le reste'}</Text>
              </Pressable>
              <Pressable onPress={() => setFocus(undefined)} accessibilityRole="button" accessibilityLabel="Quitter le focus" style={[styles.focusChip, { borderColor: theme.border }]}>
                <Text style={{ color: theme.text, fontSize: 12 }}>✕ Quitter</Text>
              </Pressable>
            </View>
          )}
          <View
            ref={setBox}
            style={[
              styles.graphBox,
              { backgroundColor: `${theme.border}33`, marginHorizontal: 12 },
              // Web : pas de sélection de texte ni de défilement/zoom du
              // navigateur pendant un geste sur le graphe.
              Platform.OS === 'web' ? ({ touchAction: 'none', userSelect: 'none', cursor: hoveredEdgeKey ? 'pointer' : 'grab' } as object) : null,
            ]}
            onLayout={(e) => {
              boxSize.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height };
              const { width: lw, height: lh } = e.nativeEvent.layout;
              setBoxDims((prev) => (prev.w === lw && prev.h === lh ? prev : { w: lw, h: lh }));
            }}
            // Le point de départ est noté en phase de CAPTURE (toujours
            // appelée) ; le glisser ne « vole » le geste à un nom de nœud
            // (appui = ouvrir la note) qu'au-delà de 8 px ou à deux doigts.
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
              gesture.current = { mode: 'none', last: pts[0], start: pts[0], moved: false, pinch: null, dragChecked: false, dragId: null, dragWorld: null };
              // Origine du cadre dans l'espace des pageX (zoom autour des doigts).
              boxRef.current?.measure?.((_x, _y, _w, _h, pageX, pageY) => {
                boxOrigin.current = { x: pageX, y: pageY };
              });
              setNodeMenu(null);
              // Appui long (surtout mobile ; le clic droit a son écouteur) : seulement
              // un doigt qui reste immobile sur un nœud.
              cancelLongPress();
              longPressTimer.current = setTimeout(() => {
                longPressTimer.current = null;
                const g = gesture.current;
                if (g.moved || g.mode !== 'none' || g.pinch) return;
                openNodeMenuAt(toBox(g.start));
              }, 500);
            }}
            onResponderMove={(e) => {
              const g = gesture.current;
              const pts = pointsOf(e);
              if (pts.length >= 2) {
                cancelLongPress();
                const center = touchCenter(pts[0], pts[1]);
                const distance = touchDistance(pts[0], pts[1]);
                if (g.mode !== 'pinch' || !g.pinch) {
                  g.mode = 'pinch';
                  g.pinch = { view: viewRef.current, distance, center: toBox(center) };
                } else {
                  setView(pinchTo(g.pinch, { distance, center: toBox(center) }));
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
              // Premier vrai mouvement d'un doigt : un nœud sous le doigt
              // est SAISI (glissé puis épinglé), sinon on déplace la vue.
              if (g.mode === 'none' && !g.dragChecked) {
                g.dragChecked = true;
                const id = hitTestNodes(hitNodesRef.current, toBox(g.start), 6);
                if (id) {
                  g.mode = 'node';
                  g.dragId = id;
                  cancelLongPress();
                  const f = { minX: mapMinX, minY: mapMinY, fit: frozen?.fit ?? fitScale };
                  frozenRef.current = f;
                  setFrozen(f);
                  setNodeMenu(null);
                }
              }
              if (g.mode === 'node' && g.dragId && frozenRef.current) {
                g.moved = true;
                g.last = pts[0];
                const f = frozenRef.current;
                const v = viewRef.current;
                const world = screenToWorld(toBox(pts[0]), { minX: f.minX, minY: f.minY, scale: f.fit * v.zoom, pan: v.pan });
                g.dragWorld = world;
                const sim = simNodesRef.current.find((n) => n.id === g.dragId);
                if (sim) {
                  sim.x = world.x;
                  sim.y = world.y;
                  sim.vx = 0;
                  sim.vy = 0;
                  sim.pinned = true;
                  setFrame((frame) => frame + 1);
                  simRef.current?.reheat();
                  kick();
                }
                return;
              }
              g.mode = 'pan';
              const dx = pts[0].x - g.last.x;
              const dy = pts[0].y - g.last.y;
              g.last = pts[0];
              if (Math.hypot(pts[0].x - g.start.x, pts[0].y - g.start.y) > 4) {
                g.moved = true;
                cancelLongPress();
              }
              queueView((v) => panBy(v, dx, dy));
            }}
            onResponderRelease={() => endGesture(Date.now())}
            onResponderTerminate={() => endGesture(Date.now())}
          >
            <View ref={layerRef} style={StyleSheet.absoluteFill} pointerEvents="box-none">
            {EDGES_ON_CANVAS && (
              <GraphEdgesCanvas
                segments={edgeSegments}
                arrowSegments={arrowSegments}
                bubbles={screenBubbles}
                highlightedSegment={highlightedEdgeSegment}
                highlightColor={theme.accent}
                edgeLabels={edgeLabelSegments}
                labelColors={{ background: theme.background, border: theme.border, text: theme.text, accent: theme.accent }}
                zoom={zoom}
                rect={viewRect}
                width={boxDims.w}
                height={boxDims.h}
                color={EDGE_COLOR}
                widthCap={placing ? PLACING_EDGE_WIDTH : undefined}
              />
            )}
            <Svg width="100%" height="100%" style={EDGES_ON_CANVAS ? styles.svgOverCanvas : undefined}>
              {visibleSvgBubbles.map((b) => (
                <Fragment key={`bubble-${b.groupId}`}>
                  <Circle
                    cx={b.sx}
                    cy={b.sy}
                    r={b.sr}
                    fill={b.color}
                    fillOpacity={bubbleFillOpacity(b.depth)}
                    stroke={b.color}
                    strokeOpacity={bubbleStrokeOpacity(b.depth)}
                    strokeWidth={BUBBLE_STROKE_WIDTH}
                  />
                  {b.label ? (
                    <SvgText
                      x={b.labelX}
                      y={b.labelY}
                      textAnchor="middle"
                      fill={b.color}
                      fontSize={b.fontSize}
                      fontWeight="600"
                      opacity={BUBBLE_LABEL_OPACITY}
                    >
                      {b.label}
                    </SvgText>
                  ) : null}
                </Fragment>
              ))}
              {edgeBatches.map((batch) => (
                <Path key={batch.key} d={batch.d} stroke={EDGE_COLOR} strokeWidth={batch.width} opacity={batch.opacity} fill="none" />
              ))}
              {!EDGES_ON_CANVAS && highlightedEdgeSegment && (
                <Line
                  x1={highlightedEdgeSegment.x1}
                  y1={highlightedEdgeSegment.y1}
                  x2={highlightedEdgeSegment.x2}
                  y2={highlightedEdgeSegment.y2}
                  stroke={theme.accent}
                  strokeWidth={Math.max(highlightedEdgeSegment.width + 1.5, 2.5)}
                  strokeLinecap="round"
                  opacity={0.95}
                />
              )}
              {arrowBatches.map((batch) => (
                <Path key={batch.key} d={batch.d} fill={EDGE_COLOR} opacity={batch.opacity} />
              ))}
              {visibleSvgEdgeLabels.map((item) => {
                const pillW = Math.max(24, item.label.length * 6.2 + 12);
                const pillH = 16;
                const op = item.dimmed && !item.highlighted ? 0.25 : 1;
                return (
                  <Fragment key={`elabel-${item.key}`}>
                    <Rect
                      x={item.mx - pillW / 2}
                      y={item.my - pillH / 2}
                      width={pillW}
                      height={pillH}
                      rx={pillH / 2}
                      fill={theme.background}
                      fillOpacity={0.88 * op}
                      stroke={item.highlighted ? theme.accent : theme.border}
                      strokeOpacity={(item.highlighted ? 0.95 : 0.7) * op}
                      strokeWidth={item.highlighted ? 1.5 : 1}
                    />
                    <SvgText
                      x={item.mx}
                      y={item.my + 3.5}
                      textAnchor="middle"
                      fontSize={10}
                      fontWeight="500"
                      fill={item.highlighted ? theme.accent : theme.text}
                      opacity={op}
                    >
                      {item.label}
                    </SvgText>
                  </Fragment>
                );
              })}
              {drawNodes.map(({ n, sx, sy, look: baseNodeLook, dimmed, inFocus, forced }, index) => {
                const look = scaleNodeLook(baseNodeLook, nodeZoom);
                const r = look.r;
                const showLabel = forced || labelled.has(n.id);
                return (
                  <Fragment key={n.id}>
                    {imagesOn && imageUrls.get(n.id) ? (
                      // Miniature ronde (rayon au moins 8 px pour être lisible),
                      // cerclée de la couleur du nœud.
                      <>
                        <Defs>
                          <ClipPath id={`gimg-${index}`}>
                            <Circle cx={sx} cy={sy} r={Math.max(r, 8 * nodeZoom)} />
                          </ClipPath>
                        </Defs>
                        <SvgImage
                          href={imageUrls.get(n.id) ?? ''}
                          x={sx - Math.max(r, 8 * nodeZoom)}
                          y={sy - Math.max(r, 8 * nodeZoom)}
                          width={Math.max(r, 8 * nodeZoom) * 2}
                          height={Math.max(r, 8 * nodeZoom) * 2}
                          preserveAspectRatio="xMidYMid slice"
                          clipPath={`url(#gimg-${index})`}
                          opacity={nodeOpacity(dimmed, look)}
                        />
                        <Circle
                          cx={sx}
                          cy={sy}
                          r={Math.max(r, 8 * nodeZoom)}
                          fill="none"
                          stroke={look.stroke ?? colorByPath.get(n.id) ?? folderColor(n.folder)}
                          strokeWidth={look.strokeWidth ?? 2}
                          opacity={nodeOpacity(dimmed, look)}
                        />
                      </>
                    ) : (
                      <GraphNodeShape
                        shape={shapeOf(n.id)}
                        cx={sx}
                        cy={sy}
                        r={r}
                        fill={look.fill}
                        stroke={look.stroke}
                        strokeWidth={look.strokeWidth}
                        opacity={nodeOpacity(dimmed, look)}
                      />
                    )}
                    {graphSettings.pins?.[n.id] && (
                      <SvgText x={sx + r * 0.5} y={sy - r * 0.5} fontSize={10 * nodeZoom}>
                        📌
                      </SvgText>
                    )}
                    {showLabel && (
                      <SvgText
                        x={sx + r + 4 * nodeZoom}
                        y={sy + 4 * nodeZoom}
                        fill={theme.text}
                        fontSize={11 * nodeZoom}
                        fontWeight={inFocus || look.bold ? 'bold' : 'normal'}
                        onPress={() => {
                          if (Date.now() - lastDragEnd.current < 250) return;
                          onOpenNote(n.id);
                        }}
                      >
                        {n.name}
                      </SvgText>
                    )}
                  </Fragment>
                );
              })}
            </Svg>
            </View>
            {nodeMenu && visibleById.get(nodeMenu.id) && (
              <GraphNodeMenu
                theme={theme}
                title={visibleById.get(nodeMenu.id)?.name ?? ''}
                position={nodeMenu}
                onClose={() => setNodeMenu(null)}
              >
                <Pressable
                  onPress={() => {
                    const id = nodeMenu.id;
                    setNodeMenu(null);
                    onOpenNote(id);
                  }}
                  accessibilityRole="button"
                >
                  <Text style={{ color: theme.accent, fontSize: 13 }}>Ouvrir la note</Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    setFocus({ ids: [nodeMenu.id], depth: focus?.depth ?? 1, mode: focus?.mode ?? 'dim' });
                    setNodeMenu(null);
                  }}
                  accessibilityRole="button"
                >
                  <Text style={{ color: theme.accent, fontSize: 13 }}>🎯 Se focaliser sur ce nœud</Text>
                </Pressable>
                {focus && (
                  <Pressable
                    onPress={() => {
                      setFocus(toggleFocusNote(focus, nodeMenu.id));
                      setNodeMenu(null);
                    }}
                    accessibilityRole="button"
                  >
                    <Text style={{ color: theme.accent, fontSize: 13 }}>
                      {focus.ids.includes(nodeMenu.id) ? 'Retirer du focus' : 'Ajouter au focus'}
                    </Text>
                  </Pressable>
                )}
                <Pressable
                  onPress={() => {
                    setPinned(nodeMenu.id, !graphSettings.pins?.[nodeMenu.id]);
                    setNodeMenu(null);
                  }}
                  accessibilityRole="button"
                >
                  <Text style={{ color: theme.accent, fontSize: 13 }}>
                    {graphSettings.pins?.[nodeMenu.id] ? '📌 Désépingler ce nœud' : '📌 Épingler ce nœud ici'}
                  </Text>
                </Pressable>
                <Text style={{ color: theme.textMuted, fontSize: 11 }}>Forme de ce nœud</Text>
                <ShapePicker
                  value={graphSettings.noteShapes?.[nodeMenu.id] ?? null}
                  onChange={(shape) => void updateGraphSettings((cur) => withNoteShape(cur, nodeMenu.id, shape))}
                  theme={theme}
                  label="Forme de la note"
                  defaultLabel="Auto"
                />
              </GraphNodeMenu>
            )}
            {selectedEdge && (
              <View
                accessibilityLabel="Nommer le fil de liaison"
                onStartShouldSetResponder={() => true}
                style={{
                  position: 'absolute',
                  left: selectedEdge.left,
                  top: selectedEdge.top,
                  width: 260,
                  padding: 10,
                  gap: 8,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: theme.border,
                  backgroundColor: theme.background,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text numberOfLines={1} style={{ color: theme.text, fontWeight: '600', fontSize: 12, flex: 1 }}>
                    {(() => {
                      const aName = visibleById.get(selectedEdge.source)?.name ?? selectedEdge.source;
                      const bName = visibleById.get(selectedEdge.target)?.name ?? selectedEdge.target;
                      const aToB = (linkStats.directed.get(selectedEdge.source)?.get(selectedEdge.target) ?? 0) > 0;
                      const bToA = (linkStats.directed.get(selectedEdge.target)?.get(selectedEdge.source) ?? 0) > 0;
                      const arrow = aToB && bToA ? '↔' : aToB ? '→' : bToA ? '←' : '↔';
                      return `${aName} ${arrow} ${bName}`;
                    })()}
                  </Text>
                  <Pressable
                    onPress={() => setSelectedEdge(null)}
                    accessibilityRole="button"
                    accessibilityLabel="Fermer l'éditeur de lien"
                    hitSlop={8}
                  >
                    <Text style={{ color: theme.textMuted, fontSize: 14 }}>✕</Text>
                  </Pressable>
                </View>
                <TextInput
                  value={edgeLabelDraft}
                  onChangeText={setEdgeLabelDraft}
                  autoFocus
                  placeholder="Nature du lien (ex. frère de, ennemi…)"
                  placeholderTextColor={theme.textMuted}
                  accessibilityLabel="Nom du fil de liaison"
                  onSubmitEditing={() => {
                    const { source, target } = selectedEdge;
                    const nextLabel = edgeLabelDraft.trim();
                    void updateGraphSettings((cur) => withEdgeLabel(cur, source, target, nextLabel || null));
                    setSelectedEdge(null);
                  }}
                  style={[styles.input, { color: theme.text, borderColor: theme.border }]}
                />
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
                  {Boolean(getEdgeLabel(graphSettings, selectedEdge.source, selectedEdge.target)) && (
                    <Pressable
                      onPress={() => {
                        const { source, target } = selectedEdge;
                        void updateGraphSettings((cur) => withEdgeLabel(cur, source, target, null));
                        setSelectedEdge(null);
                      }}
                      accessibilityRole="button"
                      style={{
                        borderWidth: 1,
                        borderColor: theme.border,
                        borderRadius: 7,
                        paddingVertical: 5,
                        paddingHorizontal: 9,
                      }}
                    >
                      <Text style={{ color: theme.textMuted, fontSize: 12 }}>Supprimer le nom</Text>
                    </Pressable>
                  )}
                  <Pressable
                    onPress={() => {
                      const { source, target } = selectedEdge;
                      const nextLabel = edgeLabelDraft.trim();
                      void updateGraphSettings((cur) => withEdgeLabel(cur, source, target, nextLabel || null));
                      setSelectedEdge(null);
                    }}
                    accessibilityRole="button"
                    style={{
                      backgroundColor: theme.accent,
                      borderRadius: 7,
                      paddingVertical: 5,
                      paddingHorizontal: 11,
                    }}
                  >
                    <Text style={{ color: '#ffffff', fontSize: 12, fontWeight: '600' }}>Enregistrer</Text>
                  </Pressable>
                </View>
              </View>
            )}
          </View>
          </>
        )}
        {showLegend && groups.some((g, i) => !g.hidden && g.query.trim() && groupCounts[i] > 0) && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: 14, paddingTop: 6 }}>
            {groups.map((g, i) =>
              !g.hidden && g.query.trim() && groupCounts[i] > 0 ? (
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
          {visibles.length} fichiers · {edgesVisibles.length} lien{edgesVisibles.length > 1 ? 's' : ''}{q ? (searchHighlight ? ` · « ${recherche} » surligné (${searchHits})` : ` · filtré « ${recherche} »`) : ''}{filterOn ? ' · filtre tags/propriétés actif' : ''}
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
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>🔍 Rechercher un fichier</Text>
            <TextInput
              value={recherche}
              onChangeText={setRecherche}
              placeholder="Rechercher…"
              placeholderTextColor={theme.textMuted}
              style={[styles.input, { color: theme.text, borderColor: theme.border }]}
            />
            <ChoiceChips
              options={SEARCH_MODES}
              labels={SEARCH_MODE_LABELS}
              value={searchHighlight ? 'highlight' : 'filter'}
              onChange={(mode) =>
                void updateGraphSettings((cur) => {
                  const next = { ...cur };
                  if (mode === 'highlight') next.searchMode = 'highlight';
                  else delete next.searchMode;
                  return next;
                })
              }
              theme={theme}
              label="Recherche"
            />
            <Text style={{ color: theme.textMuted, fontSize: 11 }}>
              {searchHighlight ? 'Surligner : les résultats sont cerclés, le reste est estompé.' : 'Filtrer : seuls les fichiers trouvés restent affichés.'}
            </Text>
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
              <Pressable
                onPress={resetGraphPanel}
                accessibilityRole="button"
                accessibilityLabel="Réinitialiser la recherche et les filtres du graphe"
                style={{ borderRadius: 8, borderWidth: 1, borderColor: theme.border, paddingVertical: 4, paddingHorizontal: 10 }}
              >
                <Text style={{ color: theme.accent, fontSize: 12 }}>↺ Réinitialiser</Text>
              </Pressable>
            </View>
          </View>

          <GraphPanelSection
            icon="👁️"
            title="Affichage"
            hint="Ce qui est montré ou mis en avant dans le graphe."
            summary={displaySummary}
            defaultOpen
            theme={theme}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ color: theme.text, fontSize: 13 }}>Afficher les fichiers sans lien (orphelins)</Text>
              <Switch value={showOrphans} onValueChange={setShowOrphans} trackColor={{ false: theme.border, true: theme.accent }} />
            </View>
            {linkTypes.counts.size > 0 && (
              <View style={{ gap: 4 }}>
                <Text style={{ color: theme.text, fontSize: 13, fontWeight: '600' }}>Types de liens</Text>
                {[...linkTypes.counts]
                  .sort((a, b) => (a[0] === TEXT_LINK_TYPE ? -1 : b[0] === TEXT_LINK_TYPE ? 1 : b[1] - a[1] || a[0].localeCompare(b[0])))
                  .map(([type, count]) => (
                    <View key={type} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      <Text style={{ color: theme.text, fontSize: 13, flex: 1 }} numberOfLines={1}>
                        {type === TEXT_LINK_TYPE ? 'Liens du texte' : `Propriété « ${type} »`} · {count}
                      </Text>
                      <Switch
                        value={!hiddenTypes.has(type)}
                        onValueChange={(on) => void updateGraphSettings((cur) => withLinkTypeHidden(cur, type, !on))}
                        trackColor={{ false: theme.border, true: theme.accent }}
                        accessibilityLabel={`Afficher les liens de type ${type}`}
                      />
                    </View>
                  ))}
              </View>
            )}

            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ color: theme.text, fontSize: 13, flex: 1 }}>Mettre en évidence la note active</Text>
              <Switch
                value={highlightActive}
                onValueChange={(on) =>
                  void updateGraphSettings((cur) => {
                    const next = { ...cur };
                    if (on) delete next.highlightActive;
                    else next.highlightActive = false;
                    return next;
                  })
                }
                trackColor={{ false: theme.border, true: theme.accent }}
                accessibilityLabel="Mettre en évidence la note active"
              />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ color: theme.text, fontSize: 13, flex: 1 }}>Mettre en évidence les notes ouvertes{openPaths.size > 0 ? ` (${openPaths.size})` : ''}</Text>
              <Switch
                value={highlightOpen}
                onValueChange={(on) =>
                  void updateGraphSettings((cur) => {
                    const next = { ...cur };
                    if (on) delete next.highlightOpen;
                    else next.highlightOpen = false;
                    return next;
                  })
                }
                trackColor={{ false: theme.border, true: theme.accent }}
                accessibilityLabel="Mettre en évidence les notes ouvertes"
              />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ color: theme.text, fontSize: 13, flex: 1 }}>Flèches de sens des liens</Text>
              <Switch
                value={arrowsOn}
                onValueChange={(on) =>
                  void updateGraphSettings((cur) => {
                    const next = { ...cur };
                    if (on) delete next.arrows;
                    else next.arrows = false;
                    return next;
                  })
                }
                trackColor={{ false: theme.border, true: theme.accent }}
                accessibilityLabel="Flèches de sens des liens"
              />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ color: theme.text, fontSize: 13, flex: 1 }}>Images sur les nœuds</Text>
              <Switch
                value={imagesOn}
                onValueChange={(on) => void updateGraphSettings((cur) => ({ ...cur, images: on }))}
                trackColor={{ false: theme.border, true: theme.accent }}
                accessibilityLabel="Images sur les nœuds"
              />
            </View>
            {imagesOn && (
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>
                Propriété « image » ou « cover », sinon première image de la note ({imageUrls.size} affichée{imageUrls.size > 1 ? 's' : ''}, {MAX_NODE_IMAGES} au plus).
              </Text>
            )}
          </GraphPanelSection>

          <GraphPanelSection
            icon="🏷️"
            title="Tags et propriétés"
            hint="Touchez un tag pour ne garder que les fichiers qui le portent."
            summary={tagSummary}
            theme={theme}
          >
            <GraphFilterEditor
              filter={graphFilter}
              index={facetIndex}
              matching={visibles.length}
              onChange={(next) => void updateGraphSettings((cur) => withFilter(cur, next))}
              theme={theme}
              hideTitle
              compact
            />
          </GraphPanelSection>

          <GraphPanelSection
            icon="🎨"
            title="Groupes de couleurs"
            hint="Coloriez les fichiers selon un dossier (path:), un tag (tag:) ou une recherche."
            summary={groups.length > 0 ? String(groups.length) : undefined}
            theme={theme}
          >
            <GraphGroupsEditor
              groups={groups}
              counts={groupCounts}
              facets={facetIndex}
              folders={pathFolders}
              onChange={(next) => void setGraphGroups(next)}
              theme={theme}
              hideTitle
            />
            {groups.length > 0 && (
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={{ color: theme.text, fontSize: 13 }}>Afficher la légende</Text>
                <Switch value={showLegend} onValueChange={setShowLegend} trackColor={{ false: theme.border, true: theme.accent }} />
              </View>
            )}
          </GraphPanelSection>

          <GraphPanelSection
            icon="💾"
            title="Vues enregistrées"
            hint="Gardez une combinaison de filtres et de couleurs pour la retrouver plus tard."
            summary={viewSummary}
            theme={theme}
          >
            <GraphViewsEditor
              settings={graphSettings}
              groups={groups}
              onUpdateSettings={(update) => void updateGraphSettings(update)}
              onSetGroups={(next) => void setGraphGroups(next)}
              theme={theme}
              hideTitle
            />
          </GraphPanelSection>

          <GraphPanelSection
            icon="⚙️"
            title="Options avancées"
            hint="Formes, tailles, disposition (forces), épingles et export."
            theme={theme}
          >
            <View style={{ gap: 6 }}>
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>Forme des nœuds</Text>
              <ShapePicker
                value={graphSettings.shape ?? DEFAULT_NODE_SHAPE}
                onChange={(shape) => void updateGraphSettings((cur) => withGlobalShape(cur, shape ?? DEFAULT_NODE_SHAPE))}
                theme={theme}
                label="Forme des nœuds"
              />
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>
                Réglable par groupe, par note (clic droit ou appui long sur un nœud) ou avec la propriété « forme ».
              </Text>
            </View>
            <View style={{ gap: 6 }}>
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>Taille des nœuds selon</Text>
              <ChoiceChips
                options={NODE_SIZE_FUNCTIONS}
                labels={NODE_SIZE_LABELS}
                value={nodeSizeFn}
                onChange={(fn) => void updateGraphSettings((cur) => ({ ...cur, nodeSize: fn }))}
                theme={theme}
                label="Taille des nœuds selon"
              />
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>Épaisseur des liens selon</Text>
              <ChoiceChips
                options={LINK_SIZE_FUNCTIONS}
                labels={LINK_SIZE_LABELS}
                value={linkSizeFn}
                onChange={(fn) => void updateGraphSettings((cur) => ({ ...cur, linkSize: fn }))}
                theme={theme}
                label="Épaisseur des liens selon"
              />
            </View>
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

            <View style={{ gap: 6 }}>
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                Nœuds épinglés : {Object.keys(graphSettings.pins ?? {}).length}
              </Text>
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>
                Glisser un nœud l’épingle là où vous le lâchez ; double-clic ou menu du nœud pour épingler / désépingler.
              </Text>
              {Object.keys(graphSettings.pins ?? {}).length > 0 && (
                <Pressable
                  onPress={() => void updateGraphSettings((cur) => withoutPins(cur))}
                  accessibilityRole="button"
                  style={{ alignSelf: 'flex-start', borderRadius: 8, borderWidth: 1, borderColor: theme.border, paddingVertical: 6, paddingHorizontal: 12 }}
                >
                  <Text style={{ color: theme.text, fontSize: 13 }}>Tout désépingler</Text>
                </Pressable>
              )}
            </View>

            <View style={{ gap: 6 }}>
              <Text style={{ color: theme.text, fontSize: 13, fontWeight: '600' }}>Exporter une image du graphe</Text>
              <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                {(PNG_EXPORT ? (['svg', 'png'] as const) : (['svg'] as const)).map((format) => (
                  <Pressable
                    key={format}
                    onPress={() => void exportGraph(format)}
                    accessibilityRole="button"
                    accessibilityLabel={`Exporter le graphe en ${format.toUpperCase()}`}
                    style={{ borderRadius: 8, borderWidth: 1, borderColor: theme.border, paddingVertical: 6, paddingHorizontal: 12 }}
                  >
                    <Text style={{ color: theme.text, fontSize: 13 }}>{format.toUpperCase()}</Text>
                  </Pressable>
                ))}
              </View>
              {exportMsg && <Text style={{ color: theme.textMuted, fontSize: 11 }}>{exportMsg}</Text>}
            </View>
          </GraphPanelSection>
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
  focusChip: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  graphBox: {
    flex: 1,
    borderRadius: 10,
    overflow: 'hidden',
  },
  // Web : le <Svg> des nœuds se superpose au calque canvas des arêtes.
  svgOverCanvas: {
    position: 'absolute',
    left: 0,
    top: 0,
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
