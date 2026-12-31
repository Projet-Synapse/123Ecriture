import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';

import { isImageFile } from '../../lib/files/imageFormats';
import { matchesMapImageFormat, visibleMapImageFormats, type MapImageFormatId } from '../../lib/maps/mapImageFormats';
import { isModelFile } from '../../lib/models/modelFormats';
import { ModelViewer } from '../models/ModelViewer';
import { mapsStore, newMapId, useMaps } from '../../lib/maps';
import { gridOf, lassoPolygon, parseRoomName, PLAN_SIZES, ROOM_SHAPES, roomFontSize, roomShapeFromCorners, snapOn, snapPoint, snapToGrid, snapRelative, snapRoomToNeighbors, visualCenter, roomSnapThreshold, type RoomShape , doorSwingPath, nearestEdge, openingGeom, OPENING_TYPES, remapOpeningsOnInsert, remapOpeningsOnRemove, type OpeningType } from '../../lib/maps/mapPlan';
import { addFloor, countOnFloor, floorBelow, floorOf, moveFloor, onFloor, removeFloor, renameFloor } from '../../lib/maps/mapFloors';
import { addOpening, removeOpening, removeShapeWithOpenings, setOpenings, updateOpening } from '../../lib/maps/mapsFile';
import type { OpeningDisplay , ShapeDisplay } from './ShapesLayer';
import { createWikilinkResolver } from '../../lib/notes/wikilinkResolution';
import { addMap, addPlanMap, addPin, addShape, baseName, removeMap, removePin, removeShape, shapesOf, updatePin, updateShape, type VaultMap } from '../../lib/maps/mapsFile';
import { useVaultLinkIndex } from '../../lib/linkIndex';
import { cartoSpecs, cartoTagOf, unplacedNotes } from '../../lib/maps/mapTags';
import { useSupertags } from '../../lib/supertags';
import { loadVaultTree, useVaultTreeEntry } from '../../lib/notes/useVaultTree';
import { notify } from '../../lib/notify/notify';
import { useVaults } from '../../lib/sync/VaultsContext';
import type { Theme } from '../../theme';
import { MapCanvas, type MapCanvasApi, type PinDisplay, type ResizeHandleScreen } from './MapView';
import { MapLegend } from './MapLegend';
import { PinStyleEditor, type PinStylePatch } from './PinStyleEditor';
import { descriptionExcerptOf, excerptOf } from '../../lib/maps/noteExcerpt';
import { foldText, searchPins } from '../../lib/maps/mapSearch';
import { DEFAULT_ROOM_FILL, DEFAULT_WALL_COLOR, DEFAULT_WALL_WIDTH, type MapRoom, centroid, DEFAULT_PATH_COLOR, DEFAULT_PATH_WIDTH, DEFAULT_ZONE_COLOR, DEFAULT_ZONE_OPACITY, minPoints, type MapPath, type MapZone, type Pt, type ShapeKind } from '../../lib/maps/mapShapes';
import { ShapeCard } from './ShapeCard';
import { DEFAULT_PIN_COLOR } from '../../lib/maps/mapStyle';
import { resizeCursor, snapAxis, type ResizeOptions } from '../../lib/maps/mapResize';

// ✒️ 123ECRITURE — components/maps/MapsScreen.tsx — la section 🗺️ Cartographie
//////////////////////////////////////////////////////////////////////////////
//
// Cartes de son monde imaginaire (images du coffre déclarées comme cartes,
// lib/maps) : liste des cartes, ajout depuis une image du coffre, vue
// zoomable (MapView.tsx), épingles liées à des notes. Tout est rangé dans
// `.123ecriture/maps.json` (synchronisé) — JAMAIS dans le frontmatter des
// notes (réservé aux informations techniques des fichiers).
//
// SOMMAIRE :
//   1. Données (cartes, notes du coffre, images)
//   2. Actions (cartes, épingles)
//   3. Rendu (barre, carte, liste des épingles, fenêtres)
//
//////////////////////////////////////////////////////////////////////////////

// onOpenWikilink : ouvre la note d'un [[lien]] (et la crée si elle n'existe
// pas), avec le mécanisme des liens de l'éditeur (NotesScreen).
type Props = { theme: Theme; onOpenNote: (relPath: string) => void; onOpenWikilink?: (target: string) => void };

const now = () => new Date().toISOString();

// Barre des épingles masquée : préférence d'affichage locale (localStorage
// desktop/web ; en mémoire seulement si indisponible, ex. Android).
const PINS_PANEL_KEY = '123ecriture.carto.pinsPanelHidden';
let pinsPanelHiddenMemory = false;
function readPinsPanelHidden(): boolean {
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    if (ls) return ls.getItem(PINS_PANEL_KEY) === '1';
  } catch {
    // stockage indisponible
  }
  return pinsPanelHiddenMemory;
}
function writePinsPanelHidden(h: boolean) {
  pinsPanelHiddenMemory = h;
  try {
    (globalThis as { localStorage?: Storage }).localStorage?.setItem(PINS_PANEL_KEY, h ? '1' : '0');
  } catch {
    // stockage indisponible
  }
}
const PIN_COLOR = DEFAULT_PIN_COLOR;

// Extraits de notes déjà lus (aperçu au survol, fiche) : une lecture par note.
const excerptCache = new Map<string, string>();
function useNoteExcerpt(relPath: string | null): string | null {
  const [got, setGot] = useState<{ path: string; text: string } | null>(null);
  useEffect(() => {
    if (!relPath || excerptCache.has(relPath)) return;
    let cancelled = false;
    const vault = typeof window !== 'undefined' ? window.vault : undefined;
    if (!vault) return;
    vault.readNote(relPath).then(
      (t) => {
        excerptCache.set(relPath, excerptOf(t));
        if (!cancelled) setGot({ path: relPath, text: excerptCache.get(relPath) ?? '' });
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [relPath]);
  if (!relPath) return null;
  return excerptCache.get(relPath) ?? (got && got.path === relPath ? got.text : null);
}

const descriptionCache = new Map<string, string>();
function useNoteDescription(relPath: string | null): string | null {
  const [got, setGot] = useState<{ path: string; text: string } | null>(null);
  useEffect(() => {
    if (!relPath) return;
    let cancelled = false;
    const vault = typeof window !== 'undefined' ? window.vault : undefined;
    if (!vault?.readNote) return;
    vault.readNote(relPath).then(
      (t) => {
        const desc = descriptionExcerptOf(t);
        descriptionCache.set(relPath, desc);
        if (!cancelled) setGot({ path: relPath, text: desc });
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [relPath]);
  if (!relPath) return null;
  if (got && got.path === relPath) return got.text;
  return descriptionCache.get(relPath) ?? null;
}

function flattenNotes(tree: readonly VaultTreeNode[], out: { relPath: string; name: string }[] = [], images?: Set<string>): { relPath: string; name: string }[] {
  for (const n of tree) {
    if (n.type === 'folder') flattenNotes(n.children, out, images);
    else if (n.kind === 'markdown') out.push({ relPath: n.relPath, name: n.name.replace(/\.(md|mdx|markdown)$/i, '') });
    else if (n.kind === 'model') out.push({ relPath: n.relPath, name: n.name });
    else if (images && isImageFile(n.relPath)) images.add(n.relPath);
  }
  return out;
}

export function MapsScreen({ theme, onOpenNote, onOpenWikilink }: Props) {
  //////// 1. Données ////////////////////////////////////////////////////////
  const { file, loaded } = useMaps();
  const { activeVaultPath } = useVaults();
  const { tree } = useVaultTreeEntry(activeVaultPath);
  const { width } = useWindowDimensions();
  const wide = width >= 720;
  const notes = useMemo(() => flattenNotes(tree), [tree]);
  const noteByPath = useMemo(() => new Map(notes.map((n) => [n.relPath, n])), [notes]);
  // Note renommée hors de l'app : retrouvée par son nom de fichier.
  const noteByName = useMemo(() => new Map(notes.map((n) => [n.name.toLowerCase(), n])), [notes]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const active: VaultMap | null = file.maps.find((m) => m.id === activeId) ?? file.maps[0] ?? null;
  const [img, setImg] = useState<{ image: string; uri: string; w: number; h: number } | { image: string; error: string } | null>(null);
  const [addMode, setAddMode] = useState(false);
  const [zoomCmd, setZoomCmd] = useState<{ n: number; kind: 'in' | 'out' | 'fit' }>({ n: 0, kind: 'fit' });
  const [dialog, setDialog] = useState<null | { kind: 'formats' } | { kind: 'map' } | { kind: 'new' } | { kind: 'plan' } | { kind: 'note'; rx: number; ry: number; pinId?: string; shape?: { kind: ShapeKind; id: string } }>(null);
  const [cardId, setCardId] = useState<string | null>(null);
  const [styling, setStyling] = useState(false);
  const [hover, setHover] = useState<{ pin: PinDisplay; x: number; y: number } | null>(null);
  const [mapBox, setMapBox] = useState({ w: 0, h: 0 });
  // Poignées de redimensionnement dessinées au-dessus de la fiche du bas (qui
  // sinon recouvre celles du bas de la pièce) : positions dans la carte +
  // décalage de la carte dans l'écran.
  const screenRef = useRef<View>(null);
  const mapAreaRef = useRef<View>(null);
  const canvasApi = useRef<MapCanvasApi>(null);
  const [rzHandles, setRzHandles] = useState<ResizeHandleScreen[] | null>(null);
  const [mapOffset, setMapOffset] = useState({ x: 0, y: 0 });
  const measureMapOffset = useCallback(() => {
    const screen = screenRef.current;
    const area = mapAreaRef.current;
    if (!screen || !area) return;
    screen.measureInWindow((sx, sy) => {
      area.measureInWindow((ax, ay) => {
        setMapOffset((o) => (o.x === ax - sx && o.y === ay - sy ? o : { x: ax - sx, y: ay - sy }));
      });
    });
  }, []);
  useEffect(() => {
    if (rzHandles) measureMapOffset();
  }, [rzHandles, measureMapOffset]);
  const [query, setQuery] = useState('');
  const [showResults, setShowResults] = useState(false);
  const [focus, setFocus] = useState<{ n: number; x: number; y: number } | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  // Zones et chemins : tracé en cours, sélection, édition, annulation.
  const [draft, setDraft] = useState<{ kind: ShapeKind; points: Pt[]; rect?: boolean; roomShape?: RoomShape } | null>(null);
  const [roomShape, setRoomShape] = useState<RoomShape>('rect');
  const [roomMenuOpen, setRoomMenuOpen] = useState(false);
  const [selShape, setSelShape] = useState<{ kind: ShapeKind; id: string } | null>(null);
  const [editVerts, setEditVerts] = useState(false);
  // Ouvertures : outil actif (type à poser) et ouverture sélectionnée.
  const [openTool, setOpenTool] = useState<OpeningType | null>(null);
  // Lasso : zone dessinée à main levée (simplifiée par Ramer-Douglas-Peucker).
  const [lassoMode, setLassoMode] = useState(false);
  // Étages : étage affiché, filigrane de l'étage inférieur, renommage, confirmation.
  const [floorSel, setFloorSel] = useState<string | null>(null);
  const [ghost, setGhost] = useState(true);
  const [floorName, setFloorName] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  // Retrait de la carte : confirmation (comme pour un étage), liée à la carte visée.
  const [confirmRemoveMapId, setConfirmRemoveMapId] = useState<string | null>(null);
  const [selOpening, setSelOpening] = useState<string | null>(null);
  // Barre des épingles : masquable pour voir la carte en entier (état retenu sur l'appareil).
  const [pinsPanelHidden, setPinsPanelHidden] = useState(readPinsPanelHidden);
  const togglePinsPanel = () =>
    setPinsPanelHidden((h) => {
      writePinsPanelHidden(!h);
      return !h;
    });
  const [undo, setUndo] = useState<{ mapId: string; kind: ShapeKind; id: string; before: MapZone | MapPath | MapRoom | null }[]>([]);
  // Rôle « 🗺️ Cartographique » : couleur du supertag, filtre, « À placer ».
  const { file: stFile } = useSupertags();
  const index = useVaultLinkIndex();
  const specs = useMemo(() => cartoSpecs(stFile.supertags), [stFile.supertags]);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [placeNote, setPlaceNote] = useState<string | null>(null);

  // Image de la carte active : lue UNE fois par carte (data URL), taille
  // naturelle mesurée sans décoder dans React.
  // Plan vierge : pas d'image à lire.
  const activeImage = active && !active.plan ? active.image : null;
  useEffect(() => {
    if (!activeImage) return;
    let cancelled = false;
    const vault = typeof window !== 'undefined' ? window.vault : undefined;
    if (!vault) return;
    vault.readAttachmentDataUrl(activeImage).then(
      (uri) => {
        Image.getSize(
          uri,
          (w, h) => {
            if (!cancelled) setImg({ image: activeImage, uri, w, h });
          },
          () => {
            if (!cancelled) setImg({ image: activeImage, error: 'Image illisible (format non pris en charge ?)' });
          },
        );
      },
      () => {
        if (!cancelled) setImg({ image: activeImage, error: 'Image introuvable dans le coffre : ' + activeImage });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [activeImage]);
  const shownImg = img && img.image === activeImage ? img : null;
  const floors = active?.floors;
  const curFloor = floors && floors.length ? (floors.find((f) => f.id === floorSel)?.id ?? floors[0].id) : null;
  const flr = useMemo(() => (curFloor ? { floor: curFloor } : {}), [curFloor]);
  const plan = active?.plan ?? null;
  const ready = plan ? { uri: '', w: plan.width, h: plan.height } : shownImg && !('error' in shownImg) ? shownImg : null;

  const pins: PinDisplay[] = useMemo(() => {
    if (!active) return [];
    return active.pins.map((p) => {
      const n = noteByPath.get(p.note) ?? noteByName.get(baseName(p.note).toLowerCase());
      const rel = n?.relPath ?? p.note;
      const spec = cartoTagOf(index.entries.get(rel)?.tags, specs);
      return { ...p, note: rel, title: n?.name ?? baseName(p.note), color: p.color ?? spec?.color ?? PIN_COLOR, autoColor: spec?.color ?? PIN_COLOR, tagId: spec?.id ?? null, missing: !n && tree.length > 0 };
    });
  }, [active, noteByPath, noteByName, tree.length, index.entries, specs]);
  // Notes taguées sans épingle sur cette carte : calcul seulement quand
  // l'index, les supertags ou les épingles changent (jamais par image).
  const unplaced = useMemo(() => (active ? unplacedNotes(index.entries, specs, new Set(pins.map((p) => p.note))) : []), [active, index.entries, specs, pins]);
  const tagChips = useMemo(() => {
    const m = new Map<string, { id: string; name: string; color: string; icon: string | null; count: number }>();
    for (const p of pins) {
      if (!p.tagId) continue;
      const spec = [...specs.values()].find((s) => s.id === p.tagId);
      if (!spec) continue;
      const c = m.get(spec.id);
      if (c) c.count += 1;
      else m.set(spec.id, { ...spec, count: 1 });
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }, [pins, specs]);
  const card = useMemo(() => (cardId ? (pins.find((p) => p.id === cardId) ?? null) : null), [pins, cardId]);
  const specById = useMemo(() => new Map([...specs.values()].map((sp) => [sp.id, sp])), [specs]);
  const legendIcons = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of pins) if (p.icon) m.set(p.icon, (m.get(p.icon) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [pins]);
  const legendColors = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of pins) if (p.color && p.color !== p.autoColor) m.set(p.color, (m.get(p.color) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [pins]);
  const toggleTag = useCallback((id: string) => setHidden((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; }), []);
  const onHoverPin = useCallback((p: PinDisplay | null, x: number, y: number) => setHover(p ? { pin: p, x, y } : null), []);
  const hoverExcerpt = useNoteExcerpt(hover && !hover.pin.missing ? hover.pin.note : null);
  const cardExcerpt = useNoteExcerpt(card && !card.missing ? card.note : null);
  // Filtres et recherche ESTOMPENT (dim) au lieu de masquer : on garde
  // le repère géographique. Objets recréés seulement pour les estompées.
  const matches = useMemo(() => searchPins(pins, query), [pins, query]);
  const visiblePins = useMemo(() => {
    const q = query.trim() ? new Set(matches.map((p) => p.id)) : null;
    // Étage affiché seulement (la recherche, elle, parcourt tous les étages).
    const here = curFloor ? pins.filter((p) => floorOf(p, floors) === curFloor) : pins;
    if (!q && !hidden.size) return here;
    return here.map((p) => ((p.tagId && hidden.has(p.tagId)) || (q && !q.has(p.id)) ? { ...p, dim: true } : p));
  }, [pins, hidden, matches, query, curFloor, floors]);
  const linkResolver = useMemo(() => createWikilinkResolver(notes), [notes]);
  const resolveNote = useCallback((rel: string | undefined) => {
    if (!rel) return null;
    return noteByPath.get(rel) ?? noteByName.get(baseName(rel).toLowerCase()) ?? null;
  }, [noteByPath, noteByName]);
  const shapes: ShapeDisplay[] = useMemo(() => {
    if (!active) return [];
    const q = foldText(query);
    const out: ShapeDisplay[] = [];
    // Pièces (plan) : dessous ; nom au centre visuel, en unités du plan.
    const pw = active.plan?.width ?? 1;
    const ph = active.plan?.height ?? 1;
    for (const room of shapesOf(active, 'rooms')) {
      const { label, target } = parseRoomName(room.name);
      const pts = room.points.map(([x, y]) => [x * pw, y * ph] as Pt);
      const vc = visualCenter(pts);
      let x0 = Infinity, x1 = -Infinity;
      for (const p of pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); }
      const hay = foldText(label + ' ' + (target ?? ''));
      const dim = Boolean(q && !hay.includes(q));
      out.push({ floor: floorOf(room, active.floors), kind: 'rooms', id: room.id, points: room.points, name: label, color: room.color ?? DEFAULT_ROOM_FILL, opacity: 1, width: 0, dash: 'solid', dim, wallColor: room.wallColor ?? DEFAULT_WALL_COLOR, wallWidth: room.wallWidth ?? DEFAULT_WALL_WIDTH, label: label ? { text: label, x: vc.x, y: vc.y, size: roomFontSize(label, vc.r, x1 - x0), target, resolved: target ? linkResolver.resolve(target) !== null : true } : null });
    }
    for (const kind of ['zones', 'paths'] as const)
      for (const sh of shapesOf(active, kind)) {
        const n = resolveNote(sh.note);
        const rel = n?.relPath ?? sh.note;
        const spec = rel ? cartoTagOf(index.entries.get(rel)?.tags, specs) : null;
        const name = sh.name ?? (n ? baseName(n.name) : '');
        const hay = foldText(name + ' ' + (rel ?? ''));
        const dim = Boolean((spec && hidden.has(spec.id)) || (q && !hay.includes(q)));
        const z = sh as MapZone;
        const p = sh as MapPath;
        out.push({ floor: floorOf(sh, active.floors), kind, id: sh.id, points: sh.points, name, note: rel, tagId: spec?.id ?? null, color: sh.color ?? spec?.color ?? (kind === 'zones' ? DEFAULT_ZONE_COLOR : DEFAULT_PATH_COLOR), opacity: z.opacity ?? DEFAULT_ZONE_OPACITY, width: p.width ?? DEFAULT_PATH_WIDTH, dash: p.dash ?? 'solid', dim });
      }
    return out;
  }, [active, query, resolveNote, index.entries, specs, hidden, linkResolver]);
  // Formes de l'étage affiché, et pièces de l'étage du dessous en filigrane
  // (estompées, sans nom ni clic).
  const floorShapes = useMemo(() => {
    if (!curFloor) return shapes;
    const below = ghost ? floorBelow(floors, curFloor) : null;
    const ghosts = below ? shapes.filter((x) => x.kind === 'rooms' && x.floor === below).map((x) => ({ ...x, id: 'ghost-' + x.id, dim: true, label: null })) : [];
    return [...ghosts, ...shapes.filter((x) => x.floor === curFloor)];
  }, [shapes, curFloor, floors, ghost]);
  const shapeMatches = useMemo(() => (query.trim() ? shapes.filter((x) => !x.dim && x.name) : []), [shapes, query]);
  const selected = useMemo(() => {
    if (!active || !selShape) return null;
    const raw = shapesOf(active, selShape.kind).find((x) => x.id === selShape.id);
    const disp = shapes.find((x) => x.id === selShape.id);
    return raw && disp ? { raw, disp } : null;
  }, [active, selShape, shapes]);
  const selectedRoomNotePath = useMemo(() => {
    if (!selected || selShape?.kind !== 'rooms') return null;
    const target = selected.disp.label?.target;
    if (target) {
      const resolved = linkResolver.resolve(target);
      if (resolved && resolved !== 'self') return resolved.relPath;
    }
    if (selected.raw.note) {
      const resolved = resolveNote(selected.raw.note);
      return resolved?.relPath ?? null;
    }
    return null;
  }, [selected, selShape?.kind, linkResolver, resolveNote]);
  const selectedRoomDescription = useNoteDescription(selectedRoomNotePath);
  const curRoomShape = ROOM_SHAPES.find((s) => s.id === roomShape) ?? ROOM_SHAPES[0];
  const goTo = useCallback((p: PinDisplay) => {
    setShowResults(false);
    setHighlightId(p.id);
    setFloorSel(floorOf(p, floors));
    setFocus((f) => ({ n: (f?.n ?? 0) + 1, x: p.x, y: p.y }));
  }, [floors]);

  //////// 2. Actions ////////////////////////////////////////////////////////
  const run = useCallback((change: Parameters<typeof mapsStore.update>[0]) => {
    mapsStore.update(change).catch((e: unknown) => notify({ type: 'error', message: e instanceof Error ? e.message : String(e) }));
  }, []);
  const mapId = active?.id ?? '';
  const onAddAt = useCallback(
    (rx: number, ry: number) => {
      setAddMode(false);
      if (placeNote) {
        const note = placeNote;
        setPlaceNote(null);
        run((f) => addPin(f, mapId, { id: newMapId('pin'), x: rx, y: ry, note, ...flr }, now()));
      } else setDialog({ kind: 'note', rx, ry });
    },
    [placeNote, run, mapId, flr],
  );
  const onPinPress = useCallback(
    (p: PinDisplay) => {
      // Clic ou appui : la fiche (aperçu, Ouvrir / Modifier / Supprimer).
      setHover(null);
      setStyling(false);
      setCardId(p.id);
    },
    [],
  );
  const onPinMoved = useCallback((p: PinDisplay, rx: number, ry: number) => run((f) => updatePin(f, mapId, p.id, { x: rx, y: ry }, now())), [run, mapId]);

  // Zones et chemins : chaque modification garde l'état d'avant (↶ Annuler).
  const changeShape = useCallback(
    (kind: ShapeKind, id: string, change: Parameters<typeof mapsStore.update>[0]) => {
      const before = active ? (shapesOf(active, kind).find((x) => x.id === id) ?? null) : null;
      setUndo((u) => [...u.slice(-49), { mapId, kind, id, before }]);
      run(change);
    },
    [active, mapId, run],
  );
  const undoLast = useCallback(() => {
    setUndo((u) => {
      const last = u[u.length - 1];
      if (!last) return u;
      const { before } = last;
      run((f) => (before ? addShape(f, last.mapId, last.kind, before, now()) : removeShape(f, last.mapId, last.kind, last.id, now())));
      return u.slice(0, -1);
    });
  }, [run]);
  const snapNewRoom = useCallback((ptsRel: Pt[]): Pt[] => {
    if (!active || !plan) return ptsRel;
    const neighbors = onFloor(shapesOf(active, 'rooms'), curFloor, active.floors)
      .map((r) => r.points.map(([x, y]) => [x * plan.width, y * plan.height] as Pt));
    if (!neighbors.length) return ptsRel;
    const ptsUnits = ptsRel.map(([x, y]) => [x * plan.width, y * plan.height] as Pt);
    const g = gridOf(plan);
    const thresh = Math.max(24, g * 1.2);
    const snapped = snapRoomToNeighbors(ptsUnits, neighbors, thresh, { width: plan.width, height: plan.height });
    return snapped.map(([x, y]) => [Math.min(1, Math.max(0, x / plan.width)), Math.min(1, Math.max(0, y / plan.height))] as Pt);
  }, [active, plan, curFloor]);
  const startDraw = (kind: ShapeKind, rect = false, shape?: RoomShape) => {
    setAddMode(false);
    setLassoMode(false);
    setOpenTool(null);
    setRoomMenuOpen(false);
    setPlaceNote(null);
    setSelShape(null);
    setCardId(null);
    rectPts.current = [];
    setDraft({ kind, points: [], rect: rect || undefined, roomShape: shape });
  };
  const startDrawRoom = (shape: RoomShape) => {
    const spec = ROOM_SHAPES.find((s) => s.id === shape) ?? ROOM_SHAPES[0];
    setRoomShape(spec.id);
    startDraw('rooms', spec.drag, spec.id);
  };
  const onDrawPoint = useCallback((rx: number, ry: number) => setDraft((d) => (d ? { ...d, points: [...d.points, [rx, ry]] } : d)), []);
  const finishDraw = () => {
    if (!draft || draft.points.length < minPoints(draft.kind)) return;
    const kind = draft.kind;
    const id = kind === 'rooms' ? 'room-' + newMapId('zone').slice(5) : newMapId(kind === 'zones' ? 'zone' : 'path');
    const pts = kind === 'rooms' ? snapNewRoom(draft.points) : draft.points;
    changeShape(kind, id, (f) => addShape(f, mapId, kind, { id, points: pts, ...flr }, now()));
    setDraft(null);
    setSelShape({ kind, id });
    setEditVerts(false);
  };
  const onShapePress = useCallback((kind: ShapeKind, id: string) => {
    setCardId(null);
    setEditVerts(false);
    setSelShape({ kind, id });
  }, []);
  const onVertexMove = useCallback(
    (i: number, rx: number, ry: number, insert: boolean) => {
      if (!selected || !selShape) return;
      const pts = selected.raw.points.slice();
      const n0 = pts.length;
      if (insert) pts.splice(i, 0, [rx, ry]);
      else pts[i] = [rx, ry];
      const { kind, id } = selShape;
      // Pièce : portes et fenêtres gardées sur leur morceau de mur.
      changeShape(kind, id, (f) => { const g = updateShape(f, mapId, kind, id, { points: pts }, now()); return kind === 'rooms' && insert ? setOpenings(g, mapId, (l) => remapOpeningsOnInsert(l, id, i, n0), now()) : g; });
    },
    [selected, selShape, changeShape, mapId],
  );
  const onVertexRemove = useCallback(
    (i: number) => {
      if (!selected || !selShape || selected.raw.points.length <= minPoints(selShape.kind)) return;
      const pts = selected.raw.points.filter((_, k) => k !== i);
      const n0 = selected.raw.points.length;
      const { kind, id } = selShape;
      changeShape(kind, id, (f) => { const g = updateShape(f, mapId, kind, id, { points: pts }, now()); return kind === 'rooms' ? setOpenings(g, mapId, (l) => remapOpeningsOnRemove(l, id, i, n0), now()) : g; });
    },
    [selected, selShape, changeShape, mapId],
  );
  const goToShape = (x: ShapeDisplay) => {
    setShowResults(false);
    const c = centroid(x.points);
    if (x.floor) setFloorSel(x.floor);
    setFocus((f) => ({ n: (f?.n ?? 0) + 1, x: c[0], y: c[1] }));
    onShapePress(x.kind, x.id);
  };

  const chooseNote = async (relPath: string | null, createName?: string) => {
    if (!dialog || dialog.kind !== 'note') return;
    let target = relPath;
    if (!target && createName) {
      try {
        const entry = await window.vault!.createNote(createName);
        target = entry.relPath;
        if (activeVaultPath) void loadVaultTree(activeVaultPath).catch(() => undefined);
      } catch (e) {
        notify({ type: 'error', message: 'Note non créée : ' + (e instanceof Error ? e.message : String(e)) });
        return;
      }
    }
    if (!target) return;
    const t = target;
    if (dialog.shape) {
      const { kind, id } = dialog.shape;
      changeShape(kind, id, (f) => updateShape(f, mapId, kind, id, { note: t }, now()));
    } else if (dialog.pinId) {
      const id = dialog.pinId;
      run((f) => updatePin(f, mapId, id, { note: t }, now()));
    } else {
      const { rx, ry } = dialog;
      run((f) => addPin(f, mapId, { id: newMapId('pin'), x: rx, y: ry, note: t, ...flr }, now()));
    }
    setDialog(null);
  };

  const addMapFrom = (image: string) => {
    const id = newMapId('map');
    run((f) => addMap(f, { id, name: baseName(image), image }, now()));
    setActiveId(id);
    setDialog(null);
  };

  // Plan vierge avec aimant : tout point posé est aimanté à la grille
  // (épingles, sommets de zones et de chemins).
  const onAddAtS = useCallback((rx: number, ry: number) => { const [x, y] = snapRelative(plan, rx, ry); onAddAt(x, y); }, [plan, onAddAt]);
  // Pièces : aimantées aux sommets des pièces voisines (murs qui se
  // touchent), sinon à la grille. Seuil : la moitié d'une case.
  const roomVerts = useMemo(() => (plan && active ? onFloor(shapesOf(active, 'rooms'), curFloor, active.floors).flatMap((r) => r.points.map(([x, y]) => [x * plan.width, y * plan.height] as Pt)) : []), [plan, active, curFloor]);
  const snapRoomPt = useCallback((rx: number, ry: number): [number, number] => {
    if (!plan) return [rx, ry];
    const g = gridOf(plan);
    const p = snapPoint([rx * plan.width, ry * plan.height], roomVerts, roomSnapThreshold(g), snapOn(plan) ? g : 0);
    return [Math.min(1, Math.max(0, p[0] / plan.width)), Math.min(1, Math.max(0, p[1] / plan.height))];
  }, [plan, roomVerts]);
  // Rectangle : terminé dès le second coin (les deux coins peuvent arriver
  // dans le même geste, d'où la ref plutôt que l'état).
  const rectPts = useRef<Pt[]>([]);
  const onDrawPointS = useCallback((rx: number, ry: number) => {
    const p = draft?.kind === 'rooms' ? snapRoomPt(rx, ry) : snapRelative(plan, rx, ry);
    if (!draft?.rect) {
      onDrawPoint(p[0], p[1]);
      return;
    }
    rectPts.current = [...rectPts.current, p];
    if (rectPts.current.length < 2) {
      setDraft((d) => (d ? { ...d, points: [p] } : d));
      return;
    }
    const [c0, c1] = rectPts.current;
    const shape = draft.roomShape && draft.roomShape !== 'polygon' ? draft.roomShape : 'rect';
    rectPts.current = [];
    setDraft(null);
    if (Math.abs(c1[0] - c0[0]) < 0.005 || Math.abs(c1[1] - c0[1]) < 0.005) return;
    const pts = snapNewRoom(roomShapeFromCorners(c0, c1, shape));
    const id = 'room-' + newMapId('zone').slice(5);
    changeShape('rooms', id, (f) => addShape(f, mapId, 'rooms', { id, points: pts, ...flr }, now()));
    setSelShape({ kind: 'rooms', id });
    setEditVerts(false);
  }, [plan, onDrawPoint, draft?.kind, draft?.rect, draft?.roomShape, snapRoomPt, snapNewRoom, changeShape, mapId, flr]);

  const onRoomMoved = useCallback((id: string, drx: number, dry: number) => {
    if (!active || !plan) return;
    const room = shapesOf(active, 'rooms').find((r) => r.id === id);
    if (!room) return;
    const pts = room.points.map(([x, y]) => [x * plan.width, y * plan.height] as Pt);
    const g = gridOf(plan);
    // Grille d'abord (si activée), puis aimantation naturelle aux pièces
    // voisines : collage bord-à-bord et alignement des murs, sans recouvrement.
    const gridded = pts.map(([x, y]) => [x + drx * plan.width, y + dry * plan.height] as Pt);
    let onGrid = gridded;
    if (snapOn(plan) && gridded.length) {
      const [sx, sy] = snapToGrid(gridded[0], g);
      onGrid = gridded.map(([x, y]) => [x + sx - gridded[0][0], y + sy - gridded[0][1]] as Pt);
    }
    const neighborRooms = shapesOf(active, 'rooms').filter((r) => r.id !== id && (!curFloor || floorOf(r, active.floors) === curFloor)).map((r) => r.points.map(([x, y]) => [x * plan.width, y * plan.height] as Pt));
    const moved = snapRoomToNeighbors(onGrid, neighborRooms, roomSnapThreshold(g), { width: plan.width, height: plan.height }).map(([x, y]) => [x / plan.width, y / plan.height] as Pt);
    changeShape('rooms', id, (f) => updateShape(f, mapId, 'rooms', id, { points: moved }, now()));
  }, [active, plan, changeShape, mapId, curFloor]);
  // Redimensionner (fiche) : largeur/hauteur ± une case, coin haut-gauche fixe.
  const resizeRoom = (id: string, dw: number, dh: number) => {
    if (!active || !plan) return;
    const room = shapesOf(active, 'rooms').find((r) => r.id === id);
    if (!room) return;
    const g = gridOf(plan);
    const xs = room.points.map((p) => p[0] * plan.width);
    const ys = room.points.map((p) => p[1] * plan.height);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const nw = Math.max(g, x1 - x0 + dw * g), nh = Math.max(g, y1 - y0 + dh * g);
    const kx = x1 > x0 ? nw / (x1 - x0) : 1, ky = y1 > y0 ? nh / (y1 - y0) : 1;
    const pts = room.points.map(([x, y]) => [Math.min(1, (x0 + (x * plan.width - x0) * kx) / plan.width), Math.min(1, (y0 + (y * plan.height - y0) * ky) / plan.height)] as Pt);
    changeShape('rooms', id, (f) => updateShape(f, mapId, 'rooms', id, { points: pts }, now()));
  };
  // Poignées de redimensionnement : le côté déplacé s'aimante aux sommets
  // des autres pièces (murs alignés), sinon à la grille ; taille minimale
  // d'une case. Sans plan (carte image), pas d'aimantation.
  const resizeOptions = useMemo<ResizeOptions>(() => {
    if (!plan || !active) return {};
    const sel = selShape?.kind === 'rooms' ? selShape.id : null;
    const others = onFloor(shapesOf(active, 'rooms'), curFloor, active.floors).filter((r) => r.id !== sel).flatMap((r) => r.points);
    const g = gridOf(plan);
    const step = snapOn(plan) ? g : 0;
    const thresh = roomSnapThreshold(g);
    const xs = others.map(([x]) => x * plan.width);
    const ys = others.map(([, y]) => y * plan.height);
    return {
      minW: g / plan.width,
      minH: g / plan.height,
      snapX: (v: number) => Math.min(1, Math.max(0, snapAxis(v * plan.width, xs, thresh, step) / plan.width)),
      snapY: (v: number) => Math.min(1, Math.max(0, snapAxis(v * plan.height, ys, thresh, step) / plan.height)),
    };
  }, [plan, active, selShape, curFloor]);
  // Fin du glisser d'une poignée : une seule écriture (donc une seule annulation ↶).
  const onRoomResized = useCallback(
    (id: string, points: Pt[]) => {
      if (!active) return;
      const room = shapesOf(active, 'rooms').find((r) => r.id === id);
      if (!room || room.points.length !== points.length) return;
      if (room.points.every(([x, y], i) => Math.abs(x - points[i][0]) < 1e-9 && Math.abs(y - points[i][1]) < 1e-9)) return;
      changeShape('rooms', id, (f) => updateShape(f, mapId, 'rooms', id, { points }, now()));
    },
    [active, changeShape, mapId],
  );
  const resizeRoomId = selShape?.kind === 'rooms' && !editVerts && !draft && !lassoMode && !openTool ? selShape.id : null;
  const onPinMovedS = useCallback((p: PinDisplay, rx: number, ry: number) => { const [x, y] = snapRelative(plan, rx, ry); onPinMoved(p, x, y); }, [plan, onPinMoved]);
  const onVertexMoveS = useCallback((i: number, rx: number, ry: number, insert: boolean) => { const [x, y] = selShape?.kind === 'rooms' ? snapRoomPt(rx, ry) : snapRelative(plan, rx, ry); onVertexMove(i, x, y, insert); }, [plan, onVertexMove, selShape?.kind, snapRoomPt]);
  // Portes et fenêtres : géométrie calculée une fois (unités), à partir du
  // mur auquel chacune est rattachée.
  const openingDisplays: OpeningDisplay[] = useMemo(() => {
    if (!active || !plan || !active.openings?.length) return [];
    const byId = new Map(onFloor(shapesOf(active, 'rooms'), curFloor, active.floors).map((r) => [r.id, r]));
    const out: OpeningDisplay[] = [];
    for (const o of active.openings) {
      const room = byId.get(o.room);
      if (!room) continue;
      const g = openingGeom(room.points.map(([x, y]) => [x * plan.width, y * plan.height] as Pt), o);
      if (!g) continue;
      out.push({ id: o.id, a: g.a, b: g.b, n: g.n, type: o.type, wallWidth: room.wallWidth ?? DEFAULT_WALL_WIDTH, swing: o.type === 'door' ? doorSwingPath(g, o.flip, o.hinge) : null });
    }
    return out;
  }, [active, plan, curFloor]);
  const roomsUnits = useMemo(() => (active && plan ? onFloor(shapesOf(active, 'rooms'), curFloor, active.floors).map((r) => ({ id: r.id, points: r.points.map(([x, y]) => [x * plan.width, y * plan.height] as Pt) })) : []), [active, plan, curFloor]);
  const onPlanTap = useCallback((rx: number, ry: number): boolean => {
    if (!plan || !active || draft) return false;
    const p: Pt = [rx * plan.width, ry * plan.height];
    const g = gridOf(plan);
    if (openTool) {
      const e = nearestEdge(p, roomsUnits, Math.max(20, g));
      if (!e) {
        notify({ type: 'info', message: 'Touche un mur de pièce pour y poser l’ouverture.' });
        return true;
      }
      const spec = OPENING_TYPES.find((o) => o.id === openTool) ?? OPENING_TYPES[0];
      // Position aimantée à la grille le long du mur.
      const t = snapOn(plan) && e.length > 0 ? Math.min(1, Math.max(0, (Math.round((e.t * e.length) / g) * g) / e.length)) : e.t;
      const id = 'op-' + newMapId('zone').slice(5);
      run((f) => addOpening(f, mapId, { id, room: e.room, edge: e.edge, t, width: spec.width, type: openTool }, now()));
      setOpenTool(null);
      setSelOpening(id);
      setSelShape(null);
      return true;
    }
    // Choisir une ouverture : appui à moins d'une demi-case du trou.
    for (const o of openingDisplays) {
      const c: Pt = [(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2];
      const half = Math.hypot(o.b[0] - o.a[0], o.b[1] - o.a[1]) / 2;
      if (Math.hypot(p[0] - c[0], p[1] - c[1]) <= half + Math.max(8, g * 0.4)) {
        setSelOpening(o.id);
        setSelShape(null);
        setCardId(null);
        return true;
      }
    }
    if (selOpening) setSelOpening(null);
    return false;
  }, [plan, active, draft, openTool, roomsUnits, openingDisplays, run, mapId, selOpening]);
  const readyW = ready?.w ?? 0;
  const readyH = ready?.h ?? 0;
  const onLasso = useCallback((raw: Pt[]) => {
    setLassoMode(false);
    const W = readyW;
    const H = readyH;
    if (!W || !H) return;
    const big = Math.max(W, H);
    const poly = lassoPolygon(raw.map(([x, y]) => [x * W, y * H] as Pt), big * 0.003, (big * 0.01) ** 2);
    if (!poly) {
      notify({ type: 'info', message: 'Tracé trop petit : entoure la zone d’un geste plus large.' });
      return;
    }
    const id = newMapId('zone');
    const pts = poly.map(([x, y]) => [x / W, y / H] as Pt);
    changeShape('zones', id, (f) => addShape(f, mapId, 'zones', { id, points: pts, ...flr }, now()));
    setSelShape({ kind: 'zones', id });
    setEditVerts(false);
  }, [readyW, readyH, changeShape, mapId, flr]);
  const openingSel = active?.openings?.find((o) => o.id === selOpening) ?? null;
  const addPlan = (name: string, w: number, h: number) => {
    const id = newMapId('map');
    run((f) => addPlanMap(f, { id, name, width: w, height: h }, now()));
    setActiveId(id);
    setDialog(null);
  };

  //////// 3. Rendu ////////////////////////////////////////////////////////////
  const btn = [styles.btn, { borderColor: theme.border }];
  return (
    <View ref={screenRef} style={[styles.screen, { backgroundColor: theme.background }]}>
      <View style={[styles.toolbar, { borderBottomColor: theme.border }]}>
        <Text style={[styles.title, { color: theme.text }]}>🗺️ Cartographie</Text>
        <ScrollView horizontal style={styles.chipsBar} contentContainerStyle={styles.chips} showsHorizontalScrollIndicator={false}>
          {file.maps.map((m) => (
            <Pressable key={m.id} onPress={() => { setActiveId(m.id); setConfirmRemoveMapId(null); }} accessibilityRole="button" accessibilityState={{ selected: m.id === active?.id }} style={[styles.chip, { borderColor: theme.accent, backgroundColor: m.id === active?.id ? theme.accent + '33' : 'transparent' }]}>
              <Text style={{ color: theme.text, fontSize: 12 }}>{m.plan ? '📐 ' : ''}{m.name} · {m.pins.length}</Text>
            </Pressable>
          ))}
          <Pressable onPress={() => setDialog({ kind: 'new' })} style={btn} accessibilityLabel="Nouvelle carte">
            <Text style={{ color: theme.accent, fontSize: 12 }}>＋ Nouvelle carte</Text>
          </Pressable>
          {active && (confirmRemoveMapId === active.id ? (
            <>
              <Pressable onPress={() => { run((f) => removeMap(f, active.id)); setConfirmRemoveMapId(null); setActiveId(null); }} style={[styles.btn, { borderColor: theme.danger }]} accessibilityLabel={'Confirmer le retrait de la carte ' + active.name}>
                <Text style={{ color: theme.danger, fontSize: 12 }} numberOfLines={1}>Retirer la carte « {active.name} » de la cartographie ?</Text>
              </Pressable>
              <Pressable onPress={() => setConfirmRemoveMapId(null)} style={btn} accessibilityLabel="Annuler le retrait de la carte">
                <Text style={{ color: theme.textMuted, fontSize: 12 }}>✕</Text>
              </Pressable>
            </>
          ) : (
            <Pressable onPress={() => setConfirmRemoveMapId(active.id)} style={btn} accessibilityLabel="Retirer la carte">
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>Retirer</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
      {active && (
        <View style={[styles.toolbar, { borderBottomColor: theme.border }]}>
          {draft ? (
            <>
              <Text style={{ color: theme.accent, fontSize: 12, flexShrink: 1 }} numberOfLines={1}>{draft.rect ? (ROOM_SHAPES.find((s) => s.id === draft.roomShape)?.icon ?? '▭') + ' ' + (ROOM_SHAPES.find((s) => s.id === draft.roomShape)?.label ?? 'Pièce') + ' : glisse d’un coin à l’autre (ou touche deux coins)' : (draft.kind === 'zones' ? '⬠' : draft.kind === 'rooms' ? '⬡' : '〰') + (draft.kind === 'paths' ? ' Glisse pour tracer le chemin, ou touche la carte : sommet ' : ' Touche la carte : sommet ') + (draft.points.length + 1)}</Text>
              <Pressable onPress={() => setDraft((d) => (d ? { ...d, points: d.points.slice(0, -1) } : d))} style={btn} accessibilityLabel="Retirer le dernier point"><Text style={{ color: theme.text, fontSize: 12 }}>↶ Point</Text></Pressable>
              <Pressable onPress={finishDraw} disabled={draft.points.length < minPoints(draft.kind)} style={[styles.btn, { borderColor: theme.accent, opacity: draft.points.length < minPoints(draft.kind) ? 0.4 : 1 }]} accessibilityLabel="Terminer le tracé"><Text style={{ color: theme.accent, fontSize: 12 }}>✓ Terminer</Text></Pressable>
              <Pressable onPress={() => setDraft(null)} style={btn} accessibilityLabel="Abandonner le tracé"><Text style={{ color: theme.textMuted, fontSize: 12 }}>✕</Text></Pressable>
            </>
          ) : (
            <ToolRow wide={wide}>
              <Pressable onPress={() => { setRoomMenuOpen(false); setPlaceNote(null); setLassoMode(false); setOpenTool(null); setAddMode((a) => !a); }} style={[styles.btn, { borderColor: addMode ? theme.accent : theme.border, backgroundColor: addMode ? theme.accent + '33' : 'transparent' }]} accessibilityLabel="Ajouter une épingle">
            <Text style={{ color: addMode ? theme.accent : theme.text, fontSize: 12 }}>{addMode ? (placeNote ? '📍 Où placer « ' + baseName(placeNote) + ' » ?' : '📍 Clique sur la carte…') : '📍 Épingle'}</Text>
          </Pressable>
              <Pressable onPress={() => { setRoomMenuOpen(false); setAddMode(false); setOpenTool(null); setSelShape(null); setLassoMode((l) => !l); }} style={[styles.btn, { borderColor: lassoMode ? theme.accent : theme.border, backgroundColor: lassoMode ? theme.accent + '33' : 'transparent' }]} accessibilityLabel="Dessiner une zone au lasso" accessibilityState={{ selected: lassoMode }}><Text style={{ color: lassoMode ? theme.accent : theme.text, fontSize: 12 }}>{lassoMode ? '⬠ Entoure la zone…' : '⬠ Zone'}</Text></Pressable>
              <Pressable onPress={() => startDraw('paths')} style={btn} accessibilityLabel="Dessiner un chemin"><Text style={{ color: theme.text, fontSize: 12 }}>〰 Chemin</Text></Pressable>
              {active.plan && (
                <>
                  <Pressable onPress={() => { setAddMode(false); setLassoMode(false); setOpenTool(null); setRoomMenuOpen((o) => !o); }} style={[styles.btn, { borderColor: roomMenuOpen ? theme.accent : theme.border, backgroundColor: roomMenuOpen ? theme.accent + '33' : 'transparent' }]} accessibilityRole="button" accessibilityLabel="Choisir une forme de pièce" accessibilityState={{ expanded: roomMenuOpen }}><Text style={{ color: roomMenuOpen ? theme.accent : theme.text, fontSize: 12 }}>{curRoomShape.icon} Pièce · {curRoomShape.label} {roomMenuOpen ? '▴' : '▾'}</Text></Pressable>
                  {OPENING_TYPES.map((o) => (
                    <Pressable key={o.id} onPress={() => { setRoomMenuOpen(false); setAddMode(false); setLassoMode(false); setSelShape(null); setOpenTool((t) => (t === o.id ? null : o.id)); }} style={[styles.btn, { borderColor: openTool === o.id ? theme.accent : theme.border, backgroundColor: openTool === o.id ? theme.accent + '33' : 'transparent' }]} accessibilityLabel={o.label}><Text style={{ color: openTool === o.id ? theme.accent : theme.text, fontSize: 12 }}>{openTool === o.id ? o.icon + ' Touche un mur…' : o.icon + ' ' + o.label}</Text></Pressable>
                  ))}
                </>
              )}
              {undo.length > 0 && <Pressable onPress={undoLast} style={btn} accessibilityLabel="Annuler la dernière modification"><Text style={{ color: theme.text, fontSize: 12 }}>↶</Text></Pressable>}
            </ToolRow>
          )}
          <TextInput
            value={query}
            onChangeText={(t) => { setQuery(t); setShowResults(true); if (!t.trim()) setHighlightId(null); }}
            onFocus={() => setShowResults(true)}
            onSubmitEditing={() => { if (matches[0]) goTo(matches[0]); }}
            onKeyPress={(e) => { if (e.nativeEvent.key === 'Escape') { setQuery(''); setHighlightId(null); setShowResults(false); } }}
            placeholder="🔎 Lieu…"
            placeholderTextColor={theme.textMuted}
            accessibilityLabel="Rechercher une épingle"
            style={[styles.search, { color: theme.text, borderColor: query ? theme.accent : theme.border }]}
          />
          {query.trim() !== '' && <Text style={{ color: theme.textMuted, fontSize: 11 }}>{matches.length}/{pins.length}</Text>}
          <View style={styles.flex1} />
          <Pressable onPress={() => setZoomCmd((z) => ({ n: z.n + 1, kind: 'out' }))} style={btn} accessibilityLabel="Dézoomer"><Text style={{ color: theme.text }}>−</Text></Pressable>
          <Pressable onPress={() => setZoomCmd((z) => ({ n: z.n + 1, kind: 'in' }))} style={btn} accessibilityLabel="Zoomer"><Text style={{ color: theme.text }}>＋</Text></Pressable>
          <Pressable onPress={() => setZoomCmd((z) => ({ n: z.n + 1, kind: 'fit' }))} style={btn} accessibilityLabel="Tout voir"><Text style={{ color: theme.text, fontSize: 12 }}>Tout voir</Text></Pressable>
        </View>
      )}
      {active?.plan && roomMenuOpen && !draft && (
        <ScrollView horizontal style={[styles.roomShapeBar, { borderBottomColor: theme.border, backgroundColor: theme.surface }]} contentContainerStyle={styles.chips2} showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          {ROOM_SHAPES.map((s) => {
            const sel = s.id === roomShape;
            return (
              <Pressable key={s.id} onPress={() => startDrawRoom(s.id)} style={[styles.btn, { borderColor: sel ? theme.accent : theme.border, backgroundColor: sel ? theme.accent + '33' : 'transparent' }]} accessibilityRole="button" accessibilityLabel={'Pièce ' + s.label} accessibilityState={{ selected: sel }}>
                <Text style={{ color: sel ? theme.accent : theme.text, fontSize: 12 }}>{s.icon} {s.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
      {active && (floors?.length || active.plan) ? (
        <ScrollView horizontal style={styles.chipsBar2} contentContainerStyle={styles.chips2} showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          {(floors ?? []).map((f) => (
            <Pressable key={f.id} onPress={() => { setFloorSel(f.id); setConfirmDel(false); setFloorName(null); setSelShape(null); setSelOpening(null); }} accessibilityRole="button" accessibilityLabel={'Étage ' + f.name} accessibilityState={{ selected: f.id === curFloor }} style={[styles.chip, { borderColor: theme.accent, backgroundColor: f.id === curFloor ? theme.accent + '33' : 'transparent' }]}>
              <Text style={{ color: theme.text, fontSize: 12 }}>🏢 {f.name}</Text>
            </Pressable>
          ))}
          <Pressable onPress={() => { const id = 'f-' + newMapId('zone').slice(5); const n = (floors?.length ?? 1); run((fl) => addFloor(fl, active.id, { id, name: n === 1 ? '1er étage' : n + 'e étage' }, now())); setFloorSel(id); }} style={[styles.chip, { borderColor: theme.border }]} accessibilityLabel="Ajouter un étage"><Text style={{ color: theme.accent, fontSize: 12 }}>＋ Étage</Text></Pressable>
          {curFloor && floors && (
            <>
              {floorName === null ? (
                <Pressable onPress={() => setFloorName(floors.find((f) => f.id === curFloor)?.name ?? '')} style={[styles.chip, { borderColor: theme.border }]} accessibilityLabel="Renommer l’étage"><Text style={{ color: theme.text, fontSize: 12 }}>✎</Text></Pressable>
              ) : (
                <TextInput value={floorName} onChangeText={setFloorName} autoFocus accessibilityLabel="Nom de l’étage" onSubmitEditing={() => { run((fl) => renameFloor(fl, active.id, curFloor, floorName, now())); setFloorName(null); }} onBlur={() => { run((fl) => renameFloor(fl, active.id, curFloor, floorName, now())); setFloorName(null); }} style={[styles.search, { color: theme.text, borderColor: theme.accent, width: 120 }]} />
              )}
              <Pressable onPress={() => run((fl) => moveFloor(fl, active.id, curFloor, -1, now()))} style={[styles.chip, { borderColor: theme.border }]} accessibilityLabel="Descendre l’étage"><Text style={{ color: theme.text, fontSize: 12 }}>▼</Text></Pressable>
              <Pressable onPress={() => run((fl) => moveFloor(fl, active.id, curFloor, 1, now()))} style={[styles.chip, { borderColor: theme.border }]} accessibilityLabel="Monter l’étage"><Text style={{ color: theme.text, fontSize: 12 }}>▲</Text></Pressable>
              <Pressable onPress={() => setGhost((x) => !x)} style={[styles.chip, { borderColor: ghost ? theme.accent : theme.border }]} accessibilityLabel="Étage inférieur en filigrane" accessibilityState={{ selected: ghost }}><Text style={{ color: theme.text, fontSize: 12 }}>👻 Filigrane</Text></Pressable>
              {floors.length > 1 && (confirmDel ? (
                <Pressable onPress={() => { run((fl) => removeFloor(fl, active.id, curFloor, now())); setConfirmDel(false); setFloorSel(null); }} style={[styles.chip, { borderColor: theme.danger }]} accessibilityLabel="Confirmer la suppression de l’étage"><Text style={{ color: theme.danger, fontSize: 12 }}>Supprimer l’étage et ses {countOnFloor(active, curFloor)} objets ?</Text></Pressable>
              ) : (
                <Pressable onPress={() => setConfirmDel(true)} style={[styles.chip, { borderColor: theme.border }]} accessibilityLabel="Supprimer l’étage"><Text style={{ color: theme.textMuted, fontSize: 12 }}>🗑</Text></Pressable>
              ))}
            </>
          )}
        </ScrollView>
      ) : null}
      {active && tagChips.length > 0 && (
        <ScrollView horizontal style={styles.chipsBar2} contentContainerStyle={styles.chips2} showsHorizontalScrollIndicator={false}>
          {tagChips.map((c) => {
            const off = hidden.has(c.id);
            return (
              <Pressable key={c.id} onPress={() => setHidden((cur) => { const n = new Set(cur); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; })} accessibilityRole="button" accessibilityState={{ selected: !off }} style={[styles.chip, { borderColor: c.color, backgroundColor: off ? 'transparent' : c.color + '22', opacity: off ? 0.5 : 1 }]}>
                <Text style={{ fontSize: 12, color: off ? theme.textMuted : theme.text }}>{c.icon ? c.icon + ' ' : ''}#{c.name} · {c.count}</Text>
              </Pressable>
            );
          })}
          {hidden.size > 0 && (
            <Pressable onPress={() => setHidden(new Set())} style={[styles.chip, { borderColor: theme.border }]}><Text style={{ fontSize: 12, color: theme.accent }}>Tout afficher</Text></Pressable>
          )}
        </ScrollView>
      )}
      <View style={[styles.body, { flexDirection: wide ? 'row' : 'column' }]}>
        <View ref={mapAreaRef} style={styles.flex1} onLayout={(e) => { setMapBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height }); measureMapOffset(); }}>
          {!active ? (
            <View style={styles.empty}>
              <Text style={{ color: theme.textMuted, textAlign: 'center' }}>
                {loaded ? 'Aucune carte. « ＋ Nouvelle carte » : choisis une image de ton coffre (ou importe-en une), ou pars d’un plan vierge à dessiner toi-même.' : 'Chargement…'}
              </Text>
            </View>
          ) : !ready ? (
            shownImg && 'error' in shownImg ? (
              <View style={styles.empty}><Text style={{ color: theme.danger }}>{shownImg.error}</Text></View>
            ) : (
              <View style={styles.empty}><Text style={{ color: theme.textMuted }}>Chargement de l’image…</Text></View>
            )
          ) : (
            <MapCanvas ref={canvasApi} externalResizeHandles onResizeHandles={setRzHandles} theme={theme} plan={plan} uri={ready.uri} imgW={ready.w} imgH={ready.h} pins={visiblePins} addMode={addMode} onAddAt={onAddAtS} onPinPress={onPinPress} onPinMoved={onPinMovedS} zoomCmd={zoomCmd} onHoverPin={wide ? onHoverPin : undefined} focus={focus} highlightId={highlightId} shapes={floorShapes} selectedShape={selShape?.id ?? null} draft={draft} onDrawPoint={onDrawPointS} editShape={editVerts ? selShape : null} onVertexMove={onVertexMoveS} onVertexRemove={onVertexRemove} onShapePress={onShapePress} onRoomMoved={onRoomMoved} resizeRoomId={resizeRoomId} resizeOptions={resizeOptions} onRoomResized={onRoomResized} onRoomLink={onOpenWikilink} onPlanTap={plan ? onPlanTap : undefined} openings={openingDisplays} selectedOpening={selOpening} lasso={lassoMode} onLasso={onLasso} />
          )}
          {active && ready && (
            <MapLegend key={active.id} theme={theme} tags={tagChips} icons={legendIcons} colors={legendColors} hidden={hidden} onToggleTag={toggleTag} startOpen={wide} />
          )}
          {showResults && query.trim() !== '' && (
            <View style={[styles.results, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              {shapeMatches.slice(0, 4).map((x) => (
                <Pressable key={x.id} onPress={() => goToShape(x)} accessibilityLabel={'Aller à ' + x.name} style={styles.pinRow}>
                  <Text numberOfLines={1} style={{ color: theme.text, fontSize: 12 }}><Text style={{ color: x.color }}>{x.kind === 'zones' ? '⬠' : '〰'}</Text> {x.name}</Text>
                </Pressable>
              ))}
              {matches.length === 0 && shapeMatches.length === 0 && <Text style={{ color: theme.textMuted, fontSize: 12 }}>Aucune épingle ne correspond.</Text>}
              {matches.slice(0, 8).map((p) => (
                <Pressable key={p.id} onPress={() => goTo(p)} accessibilityLabel={'Aller à ' + (p.label || p.title)} style={styles.pinRow}>
                  <Text numberOfLines={1} style={{ color: theme.text, fontSize: 12 }}><Text style={{ color: p.color }}>{p.icon ?? '●'}</Text> {p.label || p.title}</Text>
                </Pressable>
              ))}
              {matches.length > 8 && <Text style={{ color: theme.textMuted, fontSize: 11 }}>… et {matches.length - 8} autres (Entrée : la première)</Text>}
            </View>
          )}
          {hover && !card && (
            <View pointerEvents="none" style={[styles.preview, { left: Math.max(4, Math.min(hover.x + 14, mapBox.w - 264)), top: hover.y + 130 > mapBox.h ? Math.max(4, hover.y - 124) : hover.y + 14, backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 }} numberOfLines={1}><Text style={{ color: hover.pin.color }}>{hover.pin.icon ?? '●'}</Text> {hover.pin.label || hover.pin.title}</Text>
              {hover.pin.tagId && specById.get(hover.pin.tagId) && <Text style={{ color: theme.textMuted, fontSize: 11 }}>{specById.get(hover.pin.tagId)?.icon ?? ''} #{specById.get(hover.pin.tagId)?.name}</Text>}
              <Text style={{ color: hover.pin.missing ? theme.danger : theme.text, fontSize: 12 }} numberOfLines={4}>{hover.pin.missing ? 'Note introuvable : ' + hover.pin.note : (hoverExcerpt ?? '…') || '(note vide)'}</Text>
              <Text style={{ color: theme.textMuted, fontSize: 10 }}>Clic : fiche</Text>
            </View>
          )}
          {wide && active && ready && (
            <Text pointerEvents="none" style={[styles.hint, { color: theme.textMuted, backgroundColor: theme.surface + 'cc' }]}>
              Molette / pincer : zoom · glisser : déplacer · appui long ou 📍 : épingle · glisser une épingle : la déplacer
            </Text>
          )}
        </View>
        {active && pinsPanelHidden && (
          <Pressable onPress={togglePinsPanel} accessibilityRole="button" accessibilityLabel="Afficher la barre des épingles" style={[styles.pinsReveal, wide ? styles.pinsRevealWide : styles.pinsRevealNarrow, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>{wide ? '‹' : '⌃'} 📍 {pins.length}</Text>
          </Pressable>
        )}
        {active && !pinsPanelHidden && (
          <ScrollView style={[wide ? styles.sideWide : styles.sideNarrow, { borderColor: theme.border }]} contentContainerStyle={{ padding: 8, gap: 4 }}>
            <View style={styles.pinsHeader}>
              <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13, flex: 1 }}>Épingles ({pins.length})</Text>
              <Pressable onPress={togglePinsPanel} accessibilityRole="button" accessibilityLabel="Cacher la barre des épingles" hitSlop={8} style={styles.pinsHide}>
                <Text style={{ color: theme.textMuted, fontSize: 13 }}>{wide ? '›' : '⌄'}</Text>
              </Pressable>
            </View>
            {pins.length === 0 && <Text style={{ color: theme.textMuted, fontSize: 12 }}>Aucune épingle sur cette carte.</Text>}
            {pins.map((p) => (
              <View key={p.id} style={styles.pinRow}>
                <Pressable style={styles.flex1} onPress={() => (p.missing ? setCardId(p.id) : onOpenNote(p.note))} accessibilityLabel={'Ouvrir ' + p.title}>
                  {isModelFile(p.note) ? <View style={{ width: 36, height: 36, borderRadius: 4, overflow: 'hidden' }}><ModelViewer relPath={p.note} thumbnail /></View> : null}<Text numberOfLines={1} style={{ color: p.missing ? theme.textMuted : theme.text, fontSize: 12 }}><Text style={{ color: p.color }}>{isModelFile(p.note) ? '🧊' : (p.icon ?? '●')}</Text> {p.missing ? '⚠ ' : ''}{p.title}</Text>
                </Pressable>
                <Pressable onPress={() => { setCardId(p.id); setStyling(true); }} accessibilityLabel={'Apparence de ' + p.title}>
                  <Text style={{ color: theme.textMuted, fontSize: 12 }}>🎨</Text>
                </Pressable>
                <Pressable onPress={() => run((f) => removePin(f, mapId, p.id, now()))} accessibilityLabel={'Supprimer l’épingle ' + p.title}>
                  <Text style={{ color: theme.textMuted, fontSize: 12 }}>🗑</Text>
                </Pressable>
              </View>
            ))}
            {unplaced.length > 0 && (
              <>
                <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13, marginTop: 8 }}>À placer ({unplaced.length})</Text>
                {unplaced.map((u) => (
                  <Pressable key={u.relPath} onPress={() => { setPlaceNote(u.relPath); setLassoMode(false); setOpenTool(null); setRoomMenuOpen(false); setAddMode(true); }} style={styles.pinRow} accessibilityLabel={'Placer ' + baseName(u.relPath)}>
                    <Text numberOfLines={1} style={{ color: placeNote === u.relPath ? theme.accent : theme.text, fontSize: 12 }}>
                      <Text style={{ color: u.spec.color }}>●</Text> {baseName(u.relPath)}
                    </Text>
                  </Pressable>
                ))}
              </>
            )}
          </ScrollView>
        )}
      </View>
      {card && (
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={{ color: theme.text, fontWeight: '700' }} numberOfLines={2}>{card.icon ?? '📍'} {card.title}</Text>
          {card.tagId && specById.get(card.tagId) && <Text style={{ color: theme.textMuted, fontSize: 12 }}>{specById.get(card.tagId)?.icon ?? ''} #{specById.get(card.tagId)?.name}</Text>}
          {isModelFile(card.note) ? (
            <View style={{ height: 160, borderRadius: 6, overflow: 'hidden' }}>
              <ModelViewer relPath={card.note} />
            </View>
          ) : card.missing ? <Text style={{ color: theme.danger, fontSize: 12 }}>Note introuvable : {card.note}</Text> : <Text style={{ color: theme.text, fontSize: 12 }} numberOfLines={styling ? 2 : 5}>{(cardExcerpt ?? '…') || '(note vide)'}</Text>}
          <View style={styles.cardRow}>
            {!card.missing && <Pressable onPress={() => { onOpenNote(card.note); setCardId(null); }} style={[styles.btn, { borderColor: theme.accent }]} accessibilityLabel={isModelFile(card.note) ? 'Ouvrir le modèle 3D' : 'Ouvrir la note'}><Text style={{ color: theme.accent, fontSize: 12 }}>{isModelFile(card.note) ? 'Ouvrir le modèle' : 'Ouvrir'}</Text></Pressable>}
            <Pressable onPress={() => setStyling((x) => !x)} style={[styles.btn, { borderColor: styling ? theme.accent : theme.border, backgroundColor: styling ? theme.accent + '22' : 'transparent' }]} accessibilityLabel="Modifier l’épingle"><Text style={{ color: theme.text, fontSize: 12 }}>✎ Modifier</Text></Pressable>
            <Pressable onPress={() => { run((f) => removePin(f, mapId, card.id, now())); setCardId(null); }} style={btn} accessibilityLabel="Supprimer l’épingle"><Text style={{ color: theme.danger, fontSize: 12 }}>Supprimer</Text></Pressable>
            <Pressable onPress={() => setCardId(null)} style={btn} accessibilityLabel="Fermer la fiche"><Text style={{ color: theme.textMuted, fontSize: 12 }}>Fermer</Text></Pressable>
          </View>
          {styling && (
            <View style={styles.cardRow}>
              <Pressable onPress={() => { setDialog({ kind: 'note', rx: card.x, ry: card.y, pinId: card.id }); setCardId(null); }} style={btn}><Text style={{ color: theme.text, fontSize: 12 }}>Changer de note</Text></Pressable>
            </View>
          )}
          {styling && <PinStyleEditor theme={theme} pin={card} autoColor={card.autoColor ?? PIN_COLOR} onChange={(patch: PinStylePatch) => run((f) => updatePin(f, mapId, card.id, patch, now()))} />}
        </View>
      )}
      {selected && selShape && !card && (
        <ShapeCard
          key={selShape.id}
          theme={theme}
          kind={selShape.kind}
          shape={selected.raw}
          color={selected.disp.color}
          noteTitle={selected.disp.note ? baseName(selected.disp.note).replace(/\.md$/i, '') : null}
          noteDescription={selShape.kind === 'rooms' ? selectedRoomDescription : null}
          editing={editVerts}
          onPatch={(patch) => { const { kind, id } = selShape; changeShape(kind, id, (f) => updateShape(f, mapId, kind, id, patch, now())); }}
          onLinkNote={() => setDialog({ kind: 'note', rx: 0, ry: 0, shape: selShape })}
          onOpenNote={() => { if (selected.disp.note) onOpenNote(selected.disp.note); }}
          onToggleEdit={() => setEditVerts((e) => !e)}
          onOpenLink={onOpenWikilink && selected.disp.label?.target ? () => { const t = selected.disp.label?.target; if (t) onOpenWikilink(t); } : undefined}
          onResize={selShape.kind === 'rooms' ? (dw, dh) => resizeRoom(selShape.id, dw, dh) : undefined}
          onDelete={() => { const { kind, id } = selShape; changeShape(kind, id, (f) => (kind === 'rooms' ? removeShapeWithOpenings(f, mapId, id, now()) : removeShape(f, mapId, kind, id, now()))); setSelShape(null); setEditVerts(false); }}
          onClose={() => { setSelShape(null); setEditVerts(false); }}
        />
      )}
      {openingSel && plan && !card && (
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <View style={styles.cardRow}>
            {OPENING_TYPES.map((o) => (
              <Pressable key={o.id} onPress={() => run((f) => updateOpening(f, mapId, openingSel.id, { type: o.id }, now()))} style={[styles.btn, { borderColor: openingSel.type === o.id ? theme.accent : theme.border, backgroundColor: openingSel.type === o.id ? theme.accent + '33' : 'transparent' }]} accessibilityLabel={'Type ' + o.label}><Text style={{ color: theme.text, fontSize: 12 }}>{o.icon} {o.label}</Text></Pressable>
            ))}
          </View>
          <View style={styles.cardRow}>
            <Text style={{ color: theme.textMuted, fontSize: 11 }}>Largeur {Math.round(openingSel.width)}</Text>
            <Pressable onPress={() => run((f) => updateOpening(f, mapId, openingSel.id, { width: Math.max(gridOf(plan), openingSel.width - gridOf(plan)) }, now()))} style={btn} accessibilityLabel="Plus étroite"><Text style={{ color: theme.text, fontSize: 12 }}>−</Text></Pressable>
            <Pressable onPress={() => run((f) => updateOpening(f, mapId, openingSel.id, { width: openingSel.width + gridOf(plan) }, now()))} style={btn} accessibilityLabel="Plus large"><Text style={{ color: theme.text, fontSize: 12 }}>＋</Text></Pressable>
            <Text style={{ color: theme.textMuted, fontSize: 11 }}>Position</Text>
            <Pressable onPress={() => run((f) => updateOpening(f, mapId, openingSel.id, { t: openingSel.t - 0.05 }, now()))} style={btn} accessibilityLabel="Glisser vers le début du mur"><Text style={{ color: theme.text, fontSize: 12 }}>◀</Text></Pressable>
            <Pressable onPress={() => run((f) => updateOpening(f, mapId, openingSel.id, { t: openingSel.t + 0.05 }, now()))} style={btn} accessibilityLabel="Glisser vers la fin du mur"><Text style={{ color: theme.text, fontSize: 12 }}>▶</Text></Pressable>
            {openingSel.type === 'door' && <Pressable onPress={() => run((f) => updateOpening(f, mapId, openingSel.id, { flip: openingSel.flip ? undefined : true }, now()))} style={btn} accessibilityLabel="Inverser le sens d’ouverture"><Text style={{ color: theme.text, fontSize: 12 }}>⇅ Sens</Text></Pressable>}
            {openingSel.type === 'door' && <Pressable onPress={() => run((f) => updateOpening(f, mapId, openingSel.id, { hinge: openingSel.hinge === 'right' ? undefined : 'right' }, now()))} style={btn} accessibilityLabel="Changer de charnière"><Text style={{ color: theme.text, fontSize: 12 }}>⇆ Charnière</Text></Pressable>}
          </View>
          <View style={styles.cardRow}>
            <Pressable onPress={() => { run((f) => removeOpening(f, mapId, openingSel.id, now())); setSelOpening(null); }} style={btn} accessibilityLabel="Supprimer l’ouverture"><Text style={{ color: theme.danger, fontSize: 12 }}>Supprimer</Text></Pressable>
            <Pressable onPress={() => setSelOpening(null)} style={btn} accessibilityLabel="Fermer la fiche de l’ouverture"><Text style={{ color: theme.textMuted, fontSize: 12 }}>Fermer</Text></Pressable>
          </View>
        </View>
      )}
      {rzHandles && rzHandles.length > 0 && (
        <View pointerEvents="box-none" style={[styles.rzClip, { left: mapOffset.x, top: mapOffset.y, width: mapBox.w, height: mapBox.h }]}>
          {rzHandles.map((hd) => {
            const r = hd.corner ? 7 : 6;
            return (
              <View
                key={'rzx' + hd.id}
                testID={'poignee-' + hd.id}
                onStartShouldSetResponder={() => true}
                onMoveShouldSetResponder={() => true}
                onResponderTerminationRequest={() => false}
                onResponderGrant={(e) => canvasApi.current?.beginResize(hd.id, e.nativeEvent.pageX, e.nativeEvent.pageY)}
                onResponderMove={(e) => canvasApi.current?.moveResize(e.nativeEvent.pageX, e.nativeEvent.pageY)}
                onResponderRelease={() => canvasApi.current?.endResize()}
                onResponderTerminate={() => canvasApi.current?.endResize()}
                style={[styles.rzHit, { left: hd.x - RZ_HIT / 2, top: hd.y - RZ_HIT / 2 }, Platform.OS === 'web' ? ({ cursor: resizeCursor(hd.id) } as object) : null]}
              >
                <View pointerEvents="none" style={[styles.rzDot, { width: r * 2, height: r * 2, borderRadius: hd.corner ? 3 : r, borderColor: theme.accent, backgroundColor: hd.corner ? '#ffffff' : theme.accent }]} />
              </View>
            );
          })}
        </View>
      )}
      {dialog?.kind === 'new' && <NewMapChooser theme={theme} onImage={() => setDialog({ kind: 'formats' })} onPlan={() => setDialog({ kind: 'plan' })} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'plan' && <PlanCreator theme={theme} onCreate={addPlan} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'formats' && (
        <MapImageFormatChooser
          theme={theme}
          onPick={(format) => {
            setDialog(null);
            void (async () => {
              try {
                const r = await window.vault?.importAttachment(format);
                if (!r) return;
                if (!isImageFile(r.relPath)) notify({ type: 'error', message: 'Ce fichier n’est pas une image.' });
                else if (format !== 'all' && !matchesMapImageFormat(r.relPath, format)) notify({ type: 'error', message: 'Ce fichier n’est pas au format choisi.' });
                else addMapFrom(r.relPath);
              } catch (e) {
                notify({ type: 'error', message: 'Import impossible : ' + (e instanceof Error ? e.message : String(e)) });
              }
            })();
          }}
          onVault={() => setDialog({ kind: 'map' })}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'map' && <ImagePicker theme={theme} tree={tree} taken={new Set(file.maps.map((m) => m.image))} onPick={addMapFrom} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'note' && <NotePicker theme={theme} notes={notes} onPick={(rel, create) => void chooseNote(rel, create)} onClose={() => setDialog(null)} />}
    </View>
  );
}

//////// Fenêtres : choix d'une image, choix d'une note ///////////////////////

function Picker({ theme, title, children, query, setQuery, placeholder, onClose }: { theme: Theme; title: string; children: React.ReactNode; query: string; setQuery: (q: string) => void; placeholder: string; onClose: () => void }) {
  return (
    <View style={styles.overlay}>
      <View style={[styles.dialog, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <View style={styles.cardRow}>
          <Text style={{ color: theme.text, fontWeight: '700', flex: 1 }}>{title}</Text>
          <Pressable onPress={onClose} accessibilityLabel="Fermer"><Text style={{ color: theme.textMuted }}>✕</Text></Pressable>
        </View>
        <TextInput value={query} onChangeText={setQuery} placeholder={placeholder} placeholderTextColor={theme.textMuted} autoFocus style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
        <ScrollView style={{ maxHeight: 320 }} keyboardShouldPersistTaps="handled">{children}</ScrollView>
      </View>
    </View>
  );
}

function ImagePicker({ theme, tree, taken, onPick, onClose, format, onImportInstead }: { theme: Theme; tree: readonly VaultTreeNode[]; taken: ReadonlySet<string>; onPick: (relPath: string) => void; onClose: () => void; format?: MapImageFormatId; onImportInstead?: () => void }) {
  const [query, setQuery] = useState('');
  const [listed, setListed] = useState<string[] | null>(null);
  useEffect(() => {
    // Une seule fois à l'ouverture : les pièces jointes (desktop, web) ne
    // sont pas dans l'arborescence ; Android : celles de l'arbre + import.
    const fromTree = new Set<string>();
    flattenNotes(tree, [], fromTree);
    const search = typeof window !== 'undefined' ? window.search : undefined;
    const p = search?.listFiles ? search.listFiles().catch(() => [] as SearchFileEntry[]) : Promise.resolve([] as SearchFileEntry[]);
    void p.then((files) => {
      for (const f of files) if (isImageFile(f.relPath) && (!format || format === 'all' || matchesMapImageFormat(f.relPath, format))) fromTree.add(f.relPath);
      setListed([...fromTree].sort((a, b) => a.localeCompare(b, 'fr')));
    });
  }, [tree, format]);
  const q = query.trim().toLowerCase();
  const shown = (listed ?? []).filter((r) => !q || r.toLowerCase().includes(q)).slice(0, 200);
  // Format choisi dans MapImageFormatChooser : sélecteur système déjà filtré.
  const importOne = async (pickedFormat?: MapImageFormatId) => {
    try {
      const r = await window.vault!.importAttachment(pickedFormat ?? format);
      if (r && isImageFile(r.relPath) && (() => { const f = pickedFormat ?? format; return !f || f === 'all' || matchesMapImageFormat(r.relPath, f); })()) onPick(r.relPath);
      else if (r && isImageFile(r.relPath)) notify({ type: 'error', message: 'Ce fichier n’est pas au format choisi.' });
      else if (r) notify({ type: 'error', message: 'Ce fichier n’est pas une image.' });
    } catch (e) {
      notify({ type: 'error', message: 'Import impossible : ' + (e instanceof Error ? e.message : String(e)) });
    }
  };
  return (
    <Picker theme={theme} title="Ajouter une carte" query={query} setQuery={setQuery} placeholder="Filtrer les images du coffre…" onClose={onClose}>
      <Pressable onPress={() => (onImportInstead ? onImportInstead() : void importOne(format))} style={styles.row}><Text style={{ color: theme.accent }}>⤓ Importer une image…</Text></Pressable>
      {listed === null && <Text style={{ color: theme.textMuted, padding: 6 }}>Recherche des images…</Text>}
      {listed !== null && shown.length === 0 && <Text style={{ color: theme.textMuted, padding: 6 }}>Aucune image trouvée dans le coffre.</Text>}
      {shown.map((r) => (
        <Pressable key={r} disabled={taken.has(r)} onPress={() => onPick(r)} style={styles.row}>
          <Text numberOfLines={1} style={{ color: taken.has(r) ? theme.textMuted : theme.text, fontSize: 13 }}>🖼️ {r}{taken.has(r) ? ' (déjà une carte)' : ''}</Text>
        </Pressable>
      ))}
    </Picker>
  );
}

// Outils de dessin : en ligne sur grand écran ; sur téléphone, une seule
// ligne qui défile horizontalement (la barre reste utilisable en 400 px).
function ToolRow({ wide, children }: { wide: boolean; children: React.ReactNode }) {
  if (wide) return <>{children}</>;
  return (
    <ScrollView horizontal style={styles.toolScroll} contentContainerStyle={styles.chips} showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );
}

// Format de l'image (31/12/2026) : le sélecteur du système s'ouvre déjà
// filtré sur le format choisi. TIFF n'est pas décodé par Chromium (PC, web) :
// masqué. SVG est affiché par Chromium.
function MapImageFormatChooser({ theme, onPick, onVault, onClose }: { theme: Theme; onPick: (format: MapImageFormatId) => void; onVault: () => void; onClose: () => void }) {
  const choices = visibleMapImageFormats({ svg: true, tiff: false });
  return (
    <View style={styles.overlay}>
      <View style={[styles.dialog, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <View style={styles.cardRow}>
          <Text style={{ color: theme.text, fontWeight: '700', flex: 1 }}>🖼️ À partir d’une image</Text>
          <Pressable onPress={onClose} accessibilityLabel="Fermer"><Text style={{ color: theme.textMuted }}>✕</Text></Pressable>
        </View>
        <Text style={{ color: theme.textMuted, fontSize: 12 }}>Choisis le format : la fenêtre de fichiers s’ouvrira déjà filtrée dessus.</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {choices.map((c) => (
            <Pressable
              key={c.id}
              onPress={() => onPick(c.id)}
              accessibilityRole="button"
              accessibilityLabel={`Importer une image ${c.label}`}
              style={[styles.choice, { borderColor: c.id === 'all' ? theme.accent : theme.border, paddingVertical: 8, paddingHorizontal: 12 }]}
            >
              <Text style={{ color: c.id === 'all' ? theme.accent : theme.text, fontWeight: '600' }}>{c.label}</Text>
            </Pressable>
          ))}
        </View>
        <Pressable onPress={onVault} accessibilityRole="button" style={styles.row}>
          <Text style={{ color: theme.accent }}>🗂️ Choisir une image déjà dans le coffre…</Text>
        </Pressable>
      </View>
    </View>
  );
}

// « ＋ Nouvelle carte » : à partir d'une image du coffre, ou plan vierge.
function NewMapChooser({ theme, onImage, onPlan, onClose }: { theme: Theme; onImage: () => void; onPlan: () => void; onClose: () => void }) {
  return (
    <View style={styles.overlay}>
      <View style={[styles.dialog, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <View style={styles.cardRow}>
          <Text style={{ color: theme.text, fontWeight: '700', flex: 1 }}>Nouvelle carte</Text>
          <Pressable onPress={onClose} accessibilityLabel="Fermer"><Text style={{ color: theme.textMuted }}>✕</Text></Pressable>
        </View>
        <Pressable onPress={onImage} style={[styles.choice, { borderColor: theme.border }]} accessibilityLabel="À partir d’une image">
          <Text style={{ color: theme.text, fontWeight: '700' }}>🖼️ À partir d’une image</Text>
          <Text style={{ color: theme.textMuted, fontSize: 12 }}>Un dessin, un scan ou un export de ton coffre.</Text>
        </Pressable>
        <Pressable onPress={onPlan} style={[styles.choice, { borderColor: theme.border }]} accessibilityLabel="Plan vierge">
          <Text style={{ color: theme.text, fontWeight: '700' }}>📐 Plan vierge</Text>
          <Text style={{ color: theme.textMuted, fontSize: 12 }}>Un fond neutre avec une grille, à dessiner toi-même.</Text>
        </Pressable>
      </View>
    </View>
  );
}

function PlanCreator({ theme, onCreate, onClose }: { theme: Theme; onCreate: (name: string, w: number, h: number) => void; onClose: () => void }) {
  const [name, setName] = useState('');
  const [size, setSize] = useState(PLAN_SIZES[0]);
  return (
    <View style={styles.overlay}>
      <View style={[styles.dialog, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <View style={styles.cardRow}>
          <Text style={{ color: theme.text, fontWeight: '700', flex: 1 }}>📐 Plan vierge</Text>
          <Pressable onPress={onClose} accessibilityLabel="Fermer"><Text style={{ color: theme.textMuted }}>✕</Text></Pressable>
        </View>
        <TextInput value={name} onChangeText={setName} placeholder="Nom du plan (ex. Manoir)" placeholderTextColor={theme.textMuted} autoFocus accessibilityLabel="Nom du plan" style={[styles.input, { color: theme.text, borderColor: theme.border }]} onSubmitEditing={() => onCreate(name || 'Plan', size.width, size.height)} />
        <Text style={{ color: theme.textMuted, fontSize: 12 }}>Taille (unités logiques, la grille fait 25 unités) :</Text>
        <View style={styles.cardRow}>
          {PLAN_SIZES.map((s) => (
            <Pressable key={s.id} onPress={() => setSize(s)} style={[styles.btn, { borderColor: s.id === size.id ? theme.accent : theme.border, backgroundColor: s.id === size.id ? theme.accent + '33' : 'transparent' }]} accessibilityState={{ selected: s.id === size.id }}>
              <Text style={{ color: theme.text, fontSize: 12 }}>{s.label}</Text>
            </Pressable>
          ))}
        </View>
        <Pressable onPress={() => onCreate(name || 'Plan', size.width, size.height)} style={[styles.btn, { borderColor: theme.accent }]} accessibilityLabel="Créer le plan">
          <Text style={{ color: theme.accent }}>Créer le plan</Text>
        </Pressable>
      </View>
    </View>
  );
}

function NotePicker({ theme, notes, onPick, onClose }: { theme: Theme; notes: { relPath: string; name: string }[]; onPick: (relPath: string | null, createName?: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  // Filtre sur les noms déjà en mémoire (aucun accès disque), 50 résultats.
  const shown = useMemo(() => {
    if (!q) return notes.slice(0, 50);
    const starts = notes.filter((n) => n.name.toLowerCase().startsWith(q));
    const inside = notes.filter((n) => !n.name.toLowerCase().startsWith(q) && n.relPath.toLowerCase().includes(q));
    return [...starts, ...inside].slice(0, 50);
  }, [notes, q]);
  const exact = notes.some((n) => n.name.toLowerCase() === q);
  return (
    <Picker theme={theme} title="Lier l’épingle à une note" query={query} setQuery={setQuery} placeholder="Nom de la note ou du modèle 3D…" onClose={onClose}>
      {q && !exact && (
        <Pressable onPress={() => onPick(null, query.trim())} style={styles.row}>
          <Text style={{ color: theme.accent }}>＋ Créer la note « {query.trim()} »</Text>
        </Pressable>
      )}
      {shown.map((n) => (
        <Pressable key={n.relPath} onPress={() => onPick(n.relPath)} style={styles.row}>
          <Text numberOfLines={1} style={{ color: theme.text, fontSize: 13 }}>{isModelFile(n.relPath) ? '🧊' : '📝'} {n.name} <Text style={{ color: theme.textMuted, fontSize: 11 }}>{n.relPath}</Text></Text>
        </Pressable>
      ))}
    </Picker>
  );
}

// Zone de saisie d'une poignée (diamètre), comme HANDLE_R × 2 dans MapView.
const RZ_HIT = 28;

const styles = StyleSheet.create({
  screen: { flex: 1 },
  rzClip: { position: 'absolute', overflow: 'hidden' },
  rzHit: { position: 'absolute', width: RZ_HIT, height: RZ_HIT, alignItems: 'center', justifyContent: 'center' },
  rzDot: { borderWidth: 2 },
  flex1: { flex: 1 },
  body: { flex: 1 },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 6, borderBottomWidth: 1 },
  title: { fontSize: 15, fontWeight: '700' },
  chipsBar: { flexGrow: 1 },
  chips: { gap: 6, alignItems: 'center' },
  chipsBar2: { flexGrow: 0 },
  chips2: { gap: 6, paddingHorizontal: 12, paddingVertical: 6 },
  chip: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 3 },
  btn: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 4, alignItems: 'center', justifyContent: 'center' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  hint: { position: 'absolute', left: 8, bottom: 8, fontSize: 11, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  sideWide: { width: 220, flexGrow: 0, borderLeftWidth: 1 },
  sideNarrow: { maxHeight: 130, flexGrow: 0, borderTopWidth: 1 },
  pinsHeader: { flexDirection: 'row', alignItems: 'center' },
  pinsHide: { paddingHorizontal: 6, paddingVertical: 2 },
  pinsReveal: { position: 'absolute', borderWidth: 1, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3, opacity: 0.9 },
  pinsRevealWide: { right: 6, top: 6 },
  pinsRevealNarrow: { right: 6, bottom: 6 },
  pinRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 3 },
  search: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, fontSize: 12, width: 150, minWidth: 90, flexShrink: 1 },
  results: { position: 'absolute', top: 4, left: 120, width: 240, borderWidth: 1, borderRadius: 8, padding: 6, gap: 2, elevation: 6 },
  preview: { position: 'absolute', width: 250, borderWidth: 1, borderRadius: 8, padding: 8, gap: 2, elevation: 4 },
  card: { position: 'absolute', left: 12, right: 12, bottom: 12, borderWidth: 1, borderRadius: 8, padding: 10, gap: 4, elevation: 4 },
  cardRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginTop: 4 },
  overlay: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: '#00000066', alignItems: 'center', justifyContent: 'center', padding: 16 },
  dialog: { width: '100%', maxWidth: 480, borderWidth: 1, borderRadius: 10, padding: 12, gap: 8 },
  input: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 6 },
  row: { paddingVertical: 7, paddingHorizontal: 6 },
  toolScroll: { flexGrow: 0, width: '100%' },
  roomShapeBar: { flexGrow: 0, borderBottomWidth: 1 },
  choice: { borderWidth: 1, borderRadius: 8, padding: 10, gap: 2 },
});
