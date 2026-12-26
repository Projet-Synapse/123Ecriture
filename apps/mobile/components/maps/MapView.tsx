import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Image, PanResponder, Platform, StyleSheet, Text, View, type GestureResponderEvent, type LayoutChangeEvent, type PanResponderGestureState } from 'react-native';

import { clampView, fitView, panView, scaleBounds, stepView, toRelative, toScreen, zoomViewAt, type MapView as View2D } from '../../lib/maps/mapViewport';
import { centerOn } from '../../lib/maps/mapSearch';
import { bboxOf, centroid, distToPolyline, midpointAlong, pointInPoly, type Pt, type ShapeKind } from '../../lib/maps/mapShapes';
import { ShapesLayer, type OpeningDisplay, type ShapeDisplay } from './ShapesLayer';
import { labelWidth, placeLabels, type LabelBox } from '../../lib/maps/mapLabels';
import type { MapPin } from '../../lib/maps/mapsFile';
import { inkOn, pinSizePx } from '../../lib/maps/mapStyle';
import type { Theme } from '../../theme';
import { roomFontSize, roomShapeFromCorners, visualCenter, type MapPlan, type RoomShape } from '../../lib/maps/mapPlan';
import { resizeCursor, resizeHandlesOf, resizeRoomPoints, type ResizeHandle, type ResizeHandleId, type ResizeOptions } from '../../lib/maps/mapResize';
import { PlanBackground, PLAN_CANVAS_BG } from './PlanBackground';

// ✒️ 123ECRITURE — components/maps/MapView.tsx — l'image de la carte, zoomable, avec ses épingles
//////////////////////////////////////////////////////////////////////////////
//
// Une seule <Image> transformée (translate + scale) : le zoom et le
// déplacement ne touchent que la transformation, jamais les pixels — une
// image de 8000 px reste fluide (composition GPU sur web/Electron).
// Android : l'image est décodée à 2048 px au plus (limite de texture,
// sinon « bitmap trop grand ») puis agrandie par la transformation.
//
// Invariants du fichier :
//   • La vue vit dans une ref ; React n'est re-rendu qu'une fois par image
//     (requestAnimationFrame), et seulement pendant un geste/une animation.
//   • UN seul gestionnaire de gestes (PanResponder) sur le conteneur : les
//     épingles sont testées par calcul (hitPin), pas par des Pressable
//     (qui voleraient le geste au déplacement de la carte).
//   • Web : molette = zoom autour du curseur (écouteur DOM non passif).
//
// SOMMAIRE :
//   1. Props et constantes
//   2. Vue animée
//   3. Gestes (glisser, pincer, appui long, molette)
//   4. Rendu
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Props et constantes ////////////////////////////////////////////////

// dim : estompée (filtre ou recherche) — visible mais discrète, sans étiquette.
export type PinDisplay = MapPin & { title: string; color: string; autoColor?: string; missing: boolean; tagId?: string | null; dim?: boolean };

type Props = {
  theme: Theme;
  uri: string;
  imgW: number;
  imgH: number;
  pins: PinDisplay[];
  addMode: boolean;
  // Position relative (0..1) choisie pour une nouvelle épingle.
  onAddAt: (rx: number, ry: number) => void;
  onPinPress: (pin: PinDisplay) => void;
  onPinMoved: (pin: PinDisplay, rx: number, ry: number) => void;
  zoomCmd: { n: number; kind: 'in' | 'out' | 'fit' };
  // Survol à la souris (web) : épingle sous le curseur, ou null.
  onHoverPin?: (pin: PinDisplay | null, x: number, y: number) => void;
  // Recherche : centrer (animé) sur un point ; épingle mise en évidence.
  focus?: { n: number; x: number; y: number } | null;
  highlightId?: string | null;
  // Zones et chemins : affichage, tracé en cours, édition des sommets.
  shapes?: ShapeDisplay[];
  selectedShape?: string | null;
  draft?: { kind: ShapeKind; points: Pt[]; rect?: boolean; roomShape?: RoomShape } | null;
  // Pièces : clic sur un nom « [[Note]] », déplacement de la pièce sélectionnée (delta relatif).
  onRoomLink?: (target: string) => void;
  onRoomMoved?: (id: string, drx: number, dry: number) => void;
  // Pièces : poignées de redimensionnement (angles et milieux des côtés de la
  // boîte englobante) de la pièce sélectionnée ; points de départ + poignée +
  // position visée → nouveaux points (aimantation faite par l'appelant).
  resizeRoomId?: string | null;
  resizeOptions?: ResizeOptions;
  onRoomResized?: (id: string, points: Pt[]) => void;
  // Plan : appui traité en premier (poser/choisir une porte) ; true = consommé.
  onPlanTap?: (rx: number, ry: number) => boolean;
  // Lasso : le geste dessine à main levée ; points relatifs bruts à la fin.
  lasso?: boolean;
  onLasso?: (pts: Pt[]) => void;
  // Poignées dessinées par le parent (au-dessus de la fiche) : positions à
  // l'écran signalées à chaque changement, poignées internes masquées.
  externalResizeHandles?: boolean;
  onResizeHandles?: (handles: ResizeHandleScreen[] | null) => void;
  openings?: OpeningDisplay[];
  selectedOpening?: string | null;
  onDrawPoint?: (rx: number, ry: number) => void;
  editShape?: { kind: ShapeKind; id: string } | null;
  onVertexMove?: (index: number, rx: number, ry: number, insert: boolean) => void;
  onShapePress?: (kind: ShapeKind, id: string) => void;
  onVertexRemove?: (index: number) => void;
  // Plan vierge : fond neutre et grille à la place de l'image (uri ignorée).
  plan?: MapPlan | null;
};

// Poignée de redimensionnement à l'écran (pixels du conteneur de la carte).
export type ResizeHandleScreen = { id: ResizeHandleId; x: number; y: number; corner: boolean };
// Commandes pour les poignées dessinées HORS de la carte (au-dessus de la fiche
// du bas, qui sinon les recouvre) : mêmes calculs que le geste interne.
export type MapCanvasApi = {
  beginResize: (id: ResizeHandleId, pageX: number, pageY: number) => void;
  moveResize: (pageX: number, pageY: number) => void;
  endResize: () => void;
};

const NO_SHAPES: ShapeDisplay[] = [];
const previewShapeCorners = (a: Pt, b: Pt, shape?: RoomShape): Pt[] => roomShapeFromCorners(a, b, shape && shape !== 'polygon' ? shape : 'rect');
const HANDLE_R = 14;

// Géométrie d'une épingle à l'écran : centre de la tête (cx, cy) par
// rapport au point, rayon de clic, bas du symbole (pour l'étiquette).
export function pinGeom(p: Pick<MapPin, 'shape' | 'size'>): { d: number; cy: number; bottom: number; hitR: number } {
  const d = pinSizePx(p.size);
  if ((p.shape ?? 'pin') === 'pin') return { d, cy: -(d / 2 + 6), bottom: 1, hitR: d / 2 + 8 };
  return { d, cy: 0, bottom: d / 2 + 1, hitR: d / 2 + 8 };
}

const LONG_PRESS_MS = 550;
const DECODE_CAP = Platform.OS === 'web' ? 32768 : 2048;

export const MapCanvas = forwardRef<MapCanvasApi, Props>(function MapCanvasView({ theme, uri, imgW, imgH, pins, addMode, onAddAt, onPinPress, onPinMoved, zoomCmd, onHoverPin, focus, highlightId, shapes = NO_SHAPES, selectedShape = null, draft = null, onDrawPoint, editShape = null, onVertexMove, onShapePress, onVertexRemove, plan = null, onRoomLink, onRoomMoved, onPlanTap, openings, selectedOpening = null, lasso = false, onLasso, resizeRoomId = null, resizeOptions, onRoomResized, externalResizeHandles = false, onResizeHandles }: Props, ref) {
  //////// 2. Vue animée ///////////////////////////////////////////////////////
  const size = useRef({ w: 0, h: 0 });
  const view = useRef<View2D>({ tx: 0, ty: 0, s: 1 });
  const target = useRef<View2D | null>(null);
  const raf = useRef<number | null>(null);
  const last = useRef(0);
  const [frame, setFrame] = useState<{ v: View2D; w: number; h: number }>({ v: { tx: 0, ty: 0, s: 1 }, w: 0, h: 0 });
  const [drag, setDrag] = useState<{ id: string; rx: number; ry: number } | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [vDrag, setVDrag] = useState<{ i: number; insert: boolean; rx: number; ry: number } | null>(null);
  const [rectLive, setRectLive] = useState<{ a: Pt; b: Pt } | null>(null);
  const [lassoLive, setLassoLive] = useState<Pt[] | null>(null);
  const lassoRef = useRef(lasso);
  useEffect(() => {
    lassoRef.current = lasso;
  }, [lasso]);
  const [roomDrag, setRoomDrag] = useState<{ id: string; dx: number; dy: number } | null>(null);
  const [resizeLive, setResizeLive] = useState<{ id: string; points: Pt[] } | null>(null);

  const bounds = useCallback(() => scaleBounds(imgW, imgH, size.current.w, size.current.h), [imgW, imgH]);
  const publish = useCallback(() => setFrame({ v: view.current, w: size.current.w, h: size.current.h }), []);
  const loop = useRef<(t: number) => void>(() => undefined);
  useEffect(() => {
    loop.current = (t: number) => {
      raf.current = null;
      const dt = last.current ? Math.min(64, t - last.current) : 16;
      last.current = t;
      if (target.current) {
        const st = stepView(view.current, target.current, dt);
        view.current = st.view;
        if (st.done) target.current = null;
      }
      publish();
      if (target.current) raf.current = requestAnimationFrame((n) => loop.current(n));
      else last.current = 0;
    };
  }, [publish]);
  const kick = useCallback(() => {
    if (raf.current === null) raf.current = requestAnimationFrame((n) => loop.current(n));
  }, []);
  useEffect(() => () => {
    if (raf.current !== null) cancelAnimationFrame(raf.current);
  }, []);

  const setNow = useCallback(
    (v: View2D) => {
      view.current = clampView(v, imgW, imgH, size.current.w, size.current.h);
      target.current = null;
      kick();
    },
    [imgW, imgH, kick],
  );
  const animateTo = useCallback(
    (v: View2D) => {
      target.current = clampView(v, imgW, imgH, size.current.w, size.current.h);
      kick();
    },
    [imgW, imgH, kick],
  );

  // Nouvelle image : « tout voir ».
  const fittedFor = useRef('');
  const fitIfNeeded = useCallback(() => {
    const key = uri.length + ':' + imgW + 'x' + imgH;
    if (!size.current.w || fittedFor.current === key) return;
    fittedFor.current = key;
    setNow(fitView(imgW, imgH, size.current.w, size.current.h));
  }, [uri, imgW, imgH, setNow]);
  useEffect(() => fitIfNeeded(), [fitIfNeeded]);

  // Boutons −, ＋, Tout voir (compteur : chaque appui compte).
  const seenCmd = useRef(zoomCmd.n);
  useEffect(() => {
    if (zoomCmd.n === seenCmd.current) return;
    seenCmd.current = zoomCmd.n;
    const { w, h } = size.current;
    const base = target.current ?? view.current;
    if (zoomCmd.kind === 'fit') animateTo(fitView(imgW, imgH, w, h));
    else animateTo(zoomViewAt(base, zoomCmd.kind === 'in' ? 1.6 : 1 / 1.6, w / 2, h / 2, bounds()));
  }, [zoomCmd, animateTo, bounds, imgW, imgH]);

  const seenFocus = useRef(focus?.n ?? 0);
  useEffect(() => {
    if (!focus || focus.n === seenFocus.current) return;
    seenFocus.current = focus.n;
    const { w, h } = size.current;
    const fit = fitView(imgW, imgH, w, h).s;
    animateTo(centerOn(target.current ?? view.current, imgW, imgH, w, h, focus.x, focus.y, Math.min(bounds().max, fit * 3)));
  }, [focus, animateTo, bounds, imgW, imgH]);

  const pinsRef = useRef(pins);
  useEffect(() => {
    pinsRef.current = pins;
  }, [pins]);
  const hitPin = useCallback(
    (x: number, y: number): PinDisplay | null => {
      let best: PinDisplay | null = null;
      let bestD = Infinity;
      for (const p of pinsRef.current) {
        if (p.dim) continue;
        const s = toScreen(view.current, imgW, imgH, p.x, p.y);
        // Forme « épingle » : la tête est dessinée au-dessus du point.
        const g = pinGeom(p);
        const d = (s.x - x) ** 2 + (s.y + g.cy - y) ** 2;
        if (d < g.hitR ** 2 && d < bestD) {
          bestD = d;
          best = p;
        }
      }
      return best;
    },
    [imgW, imgH],
  );

  // Zones et chemins : sommets du tracé édité, poignées, test de clic.
  const editPts = useMemo(() => (editShape ? (shapes.find((x) => x.id === editShape.id)?.points ?? null) : null), [shapes, editShape]);
  const geo = useRef({ shapes, editPts, editKind: editShape?.kind ?? null, draft, selectedShape, resizeRoomId, resizeOptions });
  useEffect(() => {
    geo.current = { shapes, editPts, editKind: editShape?.kind ?? null, draft, selectedShape, resizeRoomId, resizeOptions };
  }, [shapes, editPts, editShape, draft, selectedShape, resizeRoomId, resizeOptions]);
  // Poignées de redimensionnement : pièce sélectionnée, hors édition des sommets et hors tracé.
  const resizeRoom = useMemo(() => (resizeRoomId && !editShape && !draft && !lasso ? (shapes.find((x) => x.id === resizeRoomId && x.kind === 'rooms' && !x.dim) ?? null) : null), [resizeRoomId, editShape, draft, lasso, shapes]);
  const hitResize = useCallback(
    (x: number, y: number): (ResizeHandle & { id_: string; pts: Pt[] }) | null => {
      const g = geo.current;
      if (!g.resizeRoomId || g.editPts || g.draft || lassoRef.current) return null;
      const room = g.shapes.find((sh) => sh.id === g.resizeRoomId && sh.kind === 'rooms' && !sh.dim);
      if (!room) return null;
      let best: (ResizeHandle & { id_: string; pts: Pt[] }) | null = null;
      let bestD = HANDLE_R ** 2;
      for (const hd of resizeHandlesOf(room.points)) {
        const sc = toScreen(view.current, imgW, imgH, hd.x, hd.y);
        const d = (sc.x - x) ** 2 + (sc.y - y) ** 2;
        if (d <= bestD) {
          bestD = d;
          best = { ...hd, id_: room.id, pts: room.points };
        }
      }
      return best;
    },
    [imgW, imgH],
  );
  const handlesOf = useCallback((pts: Pt[], kind: ShapeKind | null) => {
    const out: { i: number; insert: boolean; x: number; y: number }[] = [];
    pts.forEach((p, i) => out.push({ i, insert: false, x: p[0], y: p[1] }));
    const n = pts.length;
    for (let i = 0; i < n - (kind === 'paths' ? 1 : 0); i++) {
      const q = pts[(i + 1) % n];
      out.push({ i: i + 1, insert: true, x: (pts[i][0] + q[0]) / 2, y: (pts[i][1] + q[1]) / 2 });
    }
    return out;
  }, []);
  const hitHandle = useCallback(
    (x: number, y: number) => {
      const { editPts: pts, editKind } = geo.current;
      if (!pts) return null;
      for (const hd of handlesOf(pts, editKind)) {
        const s = toScreen(view.current, imgW, imgH, hd.x, hd.y);
        if ((s.x - x) ** 2 + (s.y - y) ** 2 <= HANDLE_R ** 2) return hd;
      }
      return null;
    },
    [imgW, imgH, handlesOf],
  );
  const hitShape = useCallback(
    (x: number, y: number): ShapeDisplay | null => {
      const r = toRelative(view.current, imgW, imgH, x, y);
      const list = geo.current.shapes;
      const pxPerRel = view.current.s * Math.max(imgW, imgH);
      // Chemins d'abord (dessus), puis zones ; le dernier dessiné gagne.
      for (let i = list.length - 1; i >= 0; i--) {
        const sh = list[i];
        if (sh.kind !== 'paths' || sh.dim) continue;
        const tol = (Math.max(8, sh.width / 2 + 5)) / pxPerRel;
        const b = bboxOf(sh.points);
        if (r.rx < b.x0 - tol || r.rx > b.x1 + tol || r.ry < b.y0 - tol || r.ry > b.y1 + tol) continue;
        const pts = sh.points.map(([px, py]) => { const s = toScreen(view.current, imgW, imgH, px, py); return [s.x, s.y] as Pt; });
        if (distToPolyline(x, y, pts) <= Math.max(8, sh.width / 2 + 5)) return sh;
      }
      for (let i = list.length - 1; i >= 0; i--) {
        const sh = list[i];
        if (sh.kind === 'zones' && !sh.dim && pointInPoly(r.rx, r.ry, sh.points)) return sh;
      }
      // Pièces en dessous de tout.
      for (let i = list.length - 1; i >= 0; i--) {
        const sh = list[i];
        if (sh.kind === 'rooms' && !sh.dim && pointInPoly(r.rx, r.ry, sh.points)) return sh;
      }
      return null;
    },
    [imgW, imgH],
  );

  //////// 3. Gestes ///////////////////////////////////////////////////////////
  type G = { x: number; y: number; t: number; moved: number; dist: number; lastDx: number; lastDy: number; pin: PinDisplay | null; handle: { i: number; insert: boolean; x: number; y: number } | null; resize: { id: string; hd: ResizeHandle; pts: Pt[]; srx: number; sry: number } | null; timer: ReturnType<typeof setTimeout> | null; long: boolean; rect: Pt | null; room: string | null; lasso: Pt[] | null };
  const handlers = useRef<{ grant: (e: GestureResponderEvent) => void; move: (e: GestureResponderEvent, g: PanResponderGestureState) => void; release: () => void }>({ grant: () => undefined, move: () => undefined, release: () => undefined });
  useEffect(() => {
    let st: G | null = null;
    const touchDist = (e: GestureResponderEvent) => {
      const t = e.nativeEvent.touches;
      return t && t.length >= 2 ? Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY) : 0;
    };
    handlers.current = {
      grant: (e) => {
        const x = e.nativeEvent.locationX;
        const y = e.nativeEvent.locationY;
        target.current = null;
        const rz = hitResize(x, y);
        const handle = rz ? null : hitHandle(x, y);
        const cur: G = { x, y, t: Date.now(), moved: 0, dist: touchDist(e), lastDx: 0, lastDy: 0, pin: handle || rz || geo.current.draft ? null : hitPin(x, y), handle, resize: null, timer: null, long: false, rect: null, room: null, lasso: null };
        if (rz) {
          const rs = toRelative(view.current, imgW, imgH, x, y);
          cur.resize = { id: rz.id_, hd: rz, pts: rz.pts, srx: rs.rx, sry: rs.ry };
        }
        const r0 = toRelative(view.current, imgW, imgH, x, y);
        if (lassoRef.current && cur.dist === 0) {
          cur.pin = null;
          cur.lasso = [[r0.rx, r0.ry]];
        }
        // Chemin : le glisser trace le chemin à main levée (au lieu de déplacer la carte).
        if (geo.current.draft?.kind === 'paths' && !lassoRef.current && cur.dist === 0) {
          cur.pin = null;
          cur.lasso = [[r0.rx, r0.ry]];
        }
        // Rectangle de pièce : glisser d'un coin à l'autre (ou deux appuis).
        if (geo.current.draft?.rect && geo.current.draft.points.length === 0) cur.rect = [r0.rx, r0.ry];
        // Pièce sélectionnée : la glisser la déplace.
        const selRoom = !handle && !cur.pin && !geo.current.draft && !geo.current.editPts ? geo.current.shapes.find((s) => s.id === geo.current.selectedShape && s.kind === 'rooms') : undefined;
        if (selRoom && pointInPoly(r0.rx, r0.ry, selRoom.points)) cur.room = selRoom.id;
        // Appui long sur le fond : nouvelle épingle à cet endroit.
        if (!cur.pin && !cur.handle && !cur.resize && !geo.current.draft && !cur.room && !cur.lasso)
          cur.timer = setTimeout(() => {
            if (st === cur && cur.moved < 8 && cur.dist === 0) {
              cur.long = true;
              const r = toRelative(view.current, imgW, imgH, cur.x, cur.y);
              if (r.inside) onAddAt(r.rx, r.ry);
            }
          }, LONG_PRESS_MS);
        st = cur;
      },
      move: (e, g) => {
        if (!st || st.long) return;
        const d = touchDist(e);
        if (d > 0) {
          const t = e.nativeEvent.touches;
          if (st.dist > 0) {
            const at = { x: (t[0].locationX + t[1].locationX) / 2, y: (t[0].locationY + t[1].locationY) / 2 };
            setNow(zoomViewAt(view.current, d / st.dist, at.x, at.y, bounds()));
          }
          st.dist = d;
          st.moved += 10;
          return;
        }
        const ddx = g.dx - st.lastDx;
        const ddy = g.dy - st.lastDy;
        st.lastDx = g.dx;
        st.lastDy = g.dy;
        st.moved += Math.abs(ddx) + Math.abs(ddy);
        if (st.resize && st.moved > 4) {
          const r = toRelative(view.current, imgW, imgH, st.x + g.dx, st.y + g.dy);
          // La poignée suit le doigt en gardant l'écart de saisie.
          const px = st.resize.hd.x + (r.rx - st.resize.srx);
          const py = st.resize.hd.y + (r.ry - st.resize.sry);
          setResizeLive({ id: st.resize.id, points: resizeRoomPoints(st.resize.pts, st.resize.hd.id, px, py, geo.current.resizeOptions) });
          return;
        }
        if (st.resize) return;
        if (st.handle && st.moved > 4) {
          const s = toScreen(view.current, imgW, imgH, st.handle.x, st.handle.y);
          const r = toRelative(view.current, imgW, imgH, s.x + g.dx, s.y + g.dy);
          setVDrag({ i: st.handle.i, insert: st.handle.insert, rx: Math.min(1, Math.max(0, r.rx)), ry: Math.min(1, Math.max(0, r.ry)) });
          return;
        }
        if (st.handle) return;
        if (st.lasso) {
          const r = toRelative(view.current, imgW, imgH, st.x + g.dx, st.y + g.dy);
          const prevPt = st.lasso[st.lasso.length - 1];
          // Un point tous les 2 px d'écran environ.
          if (Math.hypot((r.rx - prevPt[0]) * imgW * view.current.s, (r.ry - prevPt[1]) * imgH * view.current.s) >= 2) {
            st.lasso.push([Math.min(1, Math.max(0, r.rx)), Math.min(1, Math.max(0, r.ry))]);
            setLassoLive(st.lasso.slice());
          }
          return;
        }
        if (st.rect && st.moved > 4) {
          const r = toRelative(view.current, imgW, imgH, st.x + g.dx, st.y + g.dy);
          setRectLive({ a: st.rect, b: [r.rx, r.ry] });
          return;
        }
        if (st.room && st.moved > 4) {
          setRoomDrag({ id: st.room, dx: g.dx / (imgW * view.current.s), dy: g.dy / (imgH * view.current.s) });
          return;
        }
        if (st.pin && st.moved > 4) {
          const s = toScreen(view.current, imgW, imgH, st.pin.x, st.pin.y);
          const r = toRelative(view.current, imgW, imgH, s.x + g.dx, s.y + g.dy);
          setDrag({ id: st.pin.id, rx: Math.min(1, Math.max(0, r.rx)), ry: Math.min(1, Math.max(0, r.ry)) });
          return;
        }
        if (!st.pin && !st.rect && !st.room && !st.lasso) setNow(panView(view.current, ddx, ddy));
      },
      release: () => {
        const cur = st;
        st = null;
        if (!cur) return;
        if (cur.timer) clearTimeout(cur.timer);
        if (cur.long) return;
        const tap = cur.moved <= 4 && Date.now() - cur.t < LONG_PRESS_MS;
        if (cur.pin) {
          if (tap) onPinPress(cur.pin);
          else
            setDrag((dr) => {
              if (dr && dr.id === cur.pin?.id) onPinMoved(cur.pin, dr.rx, dr.ry);
              return null;
            });
          return;
        }
        if (cur.resize) {
          if (!tap) {
            setResizeLive((rl) => {
              if (rl && rl.id === cur.resize?.id) onRoomResized?.(rl.id, rl.points);
              return null;
            });
            return;
          }
          // Simple appui sur une poignée : traité comme un appui ordinaire.
          setResizeLive(null);
        }
        if (cur.handle) {
          if (tap && !cur.handle.insert) {
            onVertexRemove?.(cur.handle.i);
            return;
          }
          setVDrag((vd) => {
            if (vd) onVertexMove?.(vd.i, vd.rx, vd.ry, vd.insert);
            return null;
          });
          return;
        }
        if (cur.lasso && geo.current.draft?.kind === 'paths' && !lassoRef.current) {
          const pts = cur.lasso;
          setLassoLive(null);
          if (tap || pts.length < 2) {
            const [px, py] = pts[0];
            if (px >= 0 && px <= 1 && py >= 0 && py <= 1) onDrawPoint?.(px, py);
          } else {
            for (const q of pts) onDrawPoint?.(q[0], q[1]);
          }
          return;
        }
        if (cur.lasso) {
          const pts = cur.lasso;
          setLassoLive(null);
          if (pts.length >= 3) onLasso?.(pts);
          return;
        }
        if (cur.rect && !tap) {
          const a = cur.rect;
          setRectLive((rl) => {
            if (rl) {
              onDrawPoint?.(a[0], a[1]);
              onDrawPoint?.(rl.b[0], rl.b[1]);
            }
            return null;
          });
          return;
        }
        if (cur.room && !tap) {
          setRoomDrag((rd) => {
            if (rd) onRoomMoved?.(rd.id, rd.dx, rd.dy);
            return null;
          });
          return;
        }
        if (!tap) return;
        const r = toRelative(view.current, imgW, imgH, cur.x, cur.y);
        if (geo.current.draft) {
          if (r.inside) onDrawPoint?.(r.rx, r.ry);
          return;
        }
        if (!addMode && onPlanTap?.(r.rx, r.ry)) return;
        if (addMode) {
          if (r.inside) onAddAt(r.rx, r.ry);
          return;
        }
        // Nom de pièce « [[Note]] » : un appui sur le nom ouvre (ou crée) la note.
        const ux = r.rx * imgW;
        const uy = r.ry * imgH;
        for (const s of geo.current.shapes) {
          const lb = s.kind === 'rooms' && !s.dim ? s.label : null;
          if (!lb || !lb.target) continue;
          const halfW = Math.max(lb.size * lb.text.length * 0.3, 12 / view.current.s);
          const halfH = Math.max(lb.size * 0.7, 12 / view.current.s);
          if (Math.abs(ux - lb.x) <= halfW && Math.abs(uy - lb.y) <= halfH) {
            onRoomLink?.(lb.target);
            return;
          }
        }
        const sh = hitShape(cur.x, cur.y);
        if (sh) onShapePress?.(sh.kind, sh.id);
      },
    };
  }, [hitPin, hitHandle, hitShape, setNow, bounds, imgW, imgH, onAddAt, onPinPress, onPinMoved, addMode, onDrawPoint, onVertexMove, onShapePress, onVertexRemove, onRoomLink, onRoomMoved, onPlanTap, onLasso, hitResize, onRoomResized]);
  // Créé une fois ; les refs ne sont lues que dans les gestionnaires.
  // eslint-disable-next-line react-hooks/refs
  const [responder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => handlers.current.grant(e),
      onPanResponderMove: (e, g) => handlers.current.move(e, g),
      onPanResponderRelease: () => handlers.current.release(),
      onPanResponderTerminate: () => handlers.current.release(),
    }),
  );

  const hoverCb = useRef(onHoverPin);
  useEffect(() => {
    hoverCb.current = onHoverPin;
  }, [onHoverPin]);
  // Molette (web) : zoom autour du curseur, animé ; Maj/horizontal = déplacement.
  const hostRef = useRef<View>(null);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const el = hostRef.current as unknown as HTMLElement | null;
    if (!el || typeof el.addEventListener !== 'function') return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      if (!e.ctrlKey && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))) {
        setNow(panView(view.current, -(e.deltaX || e.deltaY), e.shiftKey ? 0 : 0));
        return;
      }
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const base = target.current ?? view.current;
      animateTo(zoomViewAt(base, Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0025)), x, y, bounds()));
    };
    // Survol : épingle sous le curseur (étiquettes « au survol », fiche).
    let lastHover: string | null = null;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      const p = e.buttons ? null : hitPin(x, y);
      // Survol d'une poignée de redimensionnement : curseur selon sa direction.
      const rz = e.buttons ? null : hitResize(x, y);
      el.style.cursor = rz ? resizeCursor(rz.id) : p ? 'pointer' : addMode ? 'crosshair' : 'grab';
      if ((p?.id ?? null) === lastHover) return;
      lastHover = p?.id ?? null;
      setHoverId(lastHover);
      hoverCb.current?.(p, x, y);
    };
    const onLeave = () => {
      if (lastHover === null) return;
      lastHover = null;
      setHoverId(null);
      hoverCb.current?.(null, 0, 0);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerleave', onLeave);
    el.style.cursor = addMode ? 'crosshair' : 'grab';
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerleave', onLeave);
    };
  }, [setNow, animateTo, bounds, addMode, hitPin, hitResize]);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    size.current = { w: width, h: height };
    fitIfNeeded();
    view.current = clampView(view.current, imgW, imgH, width, height);
    publish();
  };

  //////// 4. Rendu ////////////////////////////////////////////////////////////
  // Taille de décodage (≤ DECODE_CAP sur le grand côté) ; la transformation
  // fait le reste. RN transforme autour du CENTRE : décalage compensé.
  const k0 = Math.min(1, DECODE_CAP / Math.max(imgW, imgH));
  const bw = imgW * k0;
  const bh = imgH * k0;
  const { v, w, h } = frame;
  const k = v.s / k0;
  const imageStyle = useMemo(
    () => ({ position: 'absolute' as const, left: 0, top: 0, width: bw, height: bh, transform: [{ translateX: v.tx + ((k - 1) * bw) / 2 }, { translateY: v.ty + ((k - 1) * bh) / 2 }, { scale: k }] }),
    [bw, bh, v.tx, v.ty, k],
  );
  // Sommets en cours de déplacement : aperçu immédiat (sans écrire).
  const livePts = useMemo(() => {
    if (!editPts) return null;
    if (!vDrag) return editPts;
    const pts = editPts.slice();
    if (vDrag.insert) pts.splice(vDrag.i, 0, [vDrag.rx, vDrag.ry]);
    else pts[vDrag.i] = [vDrag.rx, vDrag.ry];
    return pts;
  }, [editPts, vDrag]);
  const shownShapes = useMemo(() => {
    if (editShape && livePts && vDrag) return shapes.map((x) => (x.id === editShape.id ? { ...x, points: livePts } : x));
    if (resizeLive) {
      return shapes.map((x) => {
        if (x.id !== resizeLive.id) return x;
        if (!x.label) return { ...x, points: resizeLive.points };
        const units = resizeLive.points.map(([px, py]) => [px * imgW, py * imgH] as Pt);
        const vc = visualCenter(units);
        let x0 = Infinity, x1 = -Infinity;
        for (const q of units) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); }
        return { ...x, points: resizeLive.points, label: { ...x.label, x: vc.x, y: vc.y, size: roomFontSize(x.label.text, vc.r, x1 - x0) } };
      });
    }
    if (roomDrag) return shapes.map((x) => (x.id === roomDrag.id ? { ...x, points: x.points.map(([px, py]) => [px + roomDrag.dx, py + roomDrag.dy] as Pt), label: x.label ? { ...x.label, x: x.label.x + roomDrag.dx * imgW, y: x.label.y + roomDrag.dy * imgH } : x.label } : x));
    return shapes;
  }, [shapes, editShape, livePts, vDrag, roomDrag, resizeLive, imgW, imgH]);
  // Points portant les poignées : ceux de l'aperçu en cours (redimensionnement,
  // ou déplacement de la pièce — sinon les poignées restent en arrière).
  const resizeHandlePts = useMemo(() => {
    if (!resizeRoom) return null;
    if (resizeLive && resizeLive.id === resizeRoom.id) return resizeLive.points;
    const dragged = shownShapes.find((x) => x.id === resizeRoom.id);
    return dragged && roomDrag && roomDrag.id === resizeRoom.id ? dragged.points : resizeRoom.points;
  }, [resizeRoom, resizeLive, roomDrag, shownShapes]);
  const resizeHandlesScreen = useMemo<ResizeHandleScreen[] | null>(() => {
    if (!resizeHandlePts || w <= 0) return null;
    return resizeHandlesOf(resizeHandlePts).map((hd) => {
      const sc = toScreen(v, imgW, imgH, hd.x, hd.y);
      return { id: hd.id, x: sc.x, y: sc.y, corner: hd.id.length === 2 };
    });
  }, [resizeHandlePts, w, v, imgW, imgH]);
  const handlesCb = useRef(onResizeHandles);
  useEffect(() => {
    handlesCb.current = onResizeHandles;
  }, [onResizeHandles]);
  useEffect(() => {
    if (externalResizeHandles) handlesCb.current?.(resizeHandlesScreen);
  }, [externalResizeHandles, resizeHandlesScreen]);
  useEffect(() => () => handlesCb.current?.(null), []);

  // Poignées externes : même geste que le geste interne (écart de saisie gardé,
  // seuil de 4 px, enregistrement au relâchement).
  const extResize = useRef<{ id: string; hd: ResizeHandle; pts: Pt[]; px: number; py: number; moved: number; lx: number; ly: number } | null>(null);
  useImperativeHandle(
    ref,
    () => ({
      beginResize: (id, pageX, pageY) => {
        const g = geo.current;
        if (!g.resizeRoomId || g.editPts || g.draft || lassoRef.current) return;
        const room = g.shapes.find((sh) => sh.id === g.resizeRoomId && sh.kind === 'rooms' && !sh.dim);
        const hd = room ? resizeHandlesOf(room.points).find((q) => q.id === id) : undefined;
        if (!room || !hd) return;
        extResize.current = { id: room.id, hd, pts: room.points, px: pageX, py: pageY, moved: 0, lx: pageX, ly: pageY };
      },
      moveResize: (pageX, pageY) => {
        const st = extResize.current;
        if (!st) return;
        st.moved += Math.abs(pageX - st.lx) + Math.abs(pageY - st.ly);
        st.lx = pageX;
        st.ly = pageY;
        if (st.moved <= 4) return;
        const sc = view.current.s;
        const px = st.hd.x + (pageX - st.px) / (imgW * sc);
        const py = st.hd.y + (pageY - st.py) / (imgH * sc);
        setResizeLive({ id: st.id, points: resizeRoomPoints(st.pts, st.hd.id, px, py, geo.current.resizeOptions) });
      },
      endResize: () => {
        const st = extResize.current;
        extResize.current = null;
        if (!st) return;
        setResizeLive((rl) => {
          if (st.moved > 4 && rl && rl.id === st.id) onRoomResized?.(rl.id, rl.points);
          return null;
        });
      },
    }),
    [imgW, imgH, onRoomResized],
  );
  const shownDraft = useMemo(() => (lassoLive ? { kind: 'zones' as const, points: lassoLive } : rectLive && draft ? { ...draft, points: previewShapeCorners(rectLive.a, rectLive.b, draft.roomShape) } : draft), [lassoLive, rectLive, draft]);
  const shapeLabels = useMemo(
    () => shapes.filter((x) => x.name && !x.dim && x.kind !== 'rooms').map((x) => { const c = x.kind === 'zones' ? centroid(x.points) : midpointAlong(x.points); return { id: x.id, rx: c[0], ry: c[1], text: x.name, color: x.color }; }),
    [shapes],
  );
  return (
    <View ref={hostRef} style={styles.host} onLayout={onLayout} {...responder.panHandlers} testID="carte-vue">
      {plan ? <PlanBackground plan={plan} v={v} w={w} h={h} /> : <Image source={{ uri }} style={imageStyle} resizeMode="stretch" resizeMethod="resize" />}
      {w > 0 && <ShapesLayer shapes={shownShapes} v={v} w={w} h={h} imgW={imgW} imgH={imgH} selected={selectedShape} draft={shownDraft} accent={theme.accent} textColor="#2b2a27" openings={openings} background={plan ? PLAN_CANVAS_BG : undefined} selectedOpening={selectedOpening} />}
      {w > 0 && draft && draft.points.map((p, i) => { const s = toScreen(v, imgW, imgH, p[0], p[1]); return <View key={'d' + i} pointerEvents="none" style={[styles.abs, styles.handle, { left: s.x - 5, top: s.y - 5, width: 10, height: 10, borderColor: theme.accent, backgroundColor: i === 0 ? theme.accent : '#ffffff' }]} />; })}
      {w > 0 && !externalResizeHandles && resizeHandlesScreen && resizeHandlesScreen.map((hd) => { const sc = hd; const corner = hd.corner; const r = corner ? 7 : 6; return <View key={'rz' + hd.id} pointerEvents="none" style={[styles.abs, styles.handle, { left: sc.x - r, top: sc.y - r, width: r * 2, height: r * 2, borderRadius: corner ? 3 : r, borderColor: theme.accent, backgroundColor: corner ? '#ffffff' : theme.accent }]} />; })}
      {w > 0 && livePts && handlesOf(livePts, editShape?.kind ?? null).map((hd) => { const s = toScreen(v, imgW, imgH, hd.x, hd.y); const r = hd.insert ? 5 : 8; return <View key={(hd.insert ? 'm' : 'v') + hd.i} pointerEvents="none" style={[styles.abs, styles.handle, { left: s.x - r, top: s.y - r, width: r * 2, height: r * 2, borderColor: theme.accent, backgroundColor: hd.insert ? theme.accent + '88' : '#ffffff' }]} />; })}
      {w > 0 && <PinsLayer shapeLabels={shapeLabels} theme={theme} pins={pins} v={v} w={w} h={h} imgW={imgW} imgH={imgH} drag={drag} hoverId={hoverId} highlightId={highlightId ?? null} />}
    </View>
  );
});

//////// 5. Épingles et étiquettes /////////////////////////////////////////////
// Seules les épingles visibles à l'écran sont dessinées ; les étiquettes
// gardent une taille constante (coordonnées écran) et celles qui se
// chevaucheraient sont masquées (placeLabels, grille O(n)).
type ShapeLabel = { id: string; rx: number; ry: number; text: string; color: string };
type LayerProps = { shapeLabels: ShapeLabel[]; theme: Theme; pins: PinDisplay[]; v: View2D; w: number; h: number; imgW: number; imgH: number; drag: { id: string; rx: number; ry: number } | null; hoverId: string | null; highlightId: string | null };
function PinsLayer({ shapeLabels, theme, pins, v, w, h, imgW, imgH, drag, hoverId, highlightId }: LayerProps) {
  const items: { p: PinDisplay; x: number; y: number; g: ReturnType<typeof pinGeom>; text: string }[] = [];
  const boxes: LabelBox[] = [];
  for (const p of pins) {
    const pos = drag && drag.id === p.id ? { x: drag.rx, y: drag.ry } : p;
    const s = toScreen(v, imgW, imgH, pos.x, pos.y);
    if (s.x < -40 || s.y < -50 || s.x > w + 40 || s.y > h + 60) continue;
    const g = pinGeom(p);
    const text = (p.missing ? '⚠ ' : '') + (p.label || p.title);
    items.push({ p, x: s.x, y: s.y, g, text });
    const mode = p.labelMode ?? 'always';
    const hot = p.id === hoverId || p.id === drag?.id || p.id === highlightId;
    if (p.dim && !hot) continue;
    if (mode === 'never' && !hot) continue;
    if (mode === 'hover' && !hot) continue;
    const lw = labelWidth(text);
    boxes.push({ id: p.id, x: s.x - lw / 2, y: s.y + g.bottom + 1, w: lw, h: 15, priority: hot ? 100 : g.d });
  }
  // Noms des zones et chemins : moins prioritaires que les épingles.
  const zoneText = new Map<string, ShapeLabel & { x: number; y: number }>();
  for (const l of shapeLabels) {
    const s = toScreen(v, imgW, imgH, l.rx, l.ry);
    if (s.x < -80 || s.y < -20 || s.x > w + 80 || s.y > h + 20) continue;
    const lw = labelWidth(l.text, 12);
    zoneText.set(l.id, { ...l, x: s.x - lw / 2, y: s.y - 8 });
    boxes.push({ id: l.id, x: s.x - lw / 2, y: s.y - 8, w: lw, h: 16, priority: 1 });
  }
  const shown = placeLabels(boxes);
  const boxById = new Map(boxes.map((b) => [b.id, b]));
  return (
    <>
      {items.map(({ p, x, y, g }) =>
        p.id === highlightId ? <View key={'h' + p.id} pointerEvents="none" style={[styles.abs, { left: x - g.d / 2 - 9, top: y + g.cy - g.d / 2 - 9, width: g.d + 18, height: g.d + 18, borderRadius: g.d, borderWidth: 3, borderColor: theme.accent }]} /> : null,
      )}
      {items.map(({ p, x, y, g }) => {
        const color = p.missing ? theme.textMuted : p.color;
        const shape = p.shape ?? 'pin';
        const d = g.d;
        const icon = p.icon ? <Text style={[styles.icon, { fontSize: Math.max(8, Math.round(d * 0.62)), lineHeight: d, width: d, color: inkOn(color) }]}>{p.icon}</Text> : null;
        if (shape === 'pin')
          return (
            <View key={p.id} pointerEvents="none" style={[styles.abs, styles.center, { left: x - d / 2, top: y - d - 6, width: d, opacity: p.dim ? 0.22 : 1 }]}>
              <View style={[styles.center, { width: d, height: d, borderRadius: d / 2, borderWidth: 2, backgroundColor: color, borderColor: theme.background }]}>{icon}</View>
              <View style={[styles.pinTail, { borderTopColor: color }]} />
            </View>
          );
        const side = shape === 'diamond' ? Math.round(d * 0.8) : d;
        return (
          <View key={p.id} pointerEvents="none" style={[styles.abs, styles.center, { left: x - d / 2, top: y - d / 2, width: d, height: d, opacity: p.dim ? 0.22 : 1 }]}>
            <View style={[styles.abs, { width: side, height: side, left: (d - side) / 2, top: (d - side) / 2, borderWidth: 2, borderColor: theme.background, backgroundColor: color, borderRadius: shape === 'dot' ? d / 2 : 3, transform: shape === 'diamond' ? [{ rotate: '45deg' }] : [] }]} />
            {icon}
          </View>
        );
      })}
      {[...zoneText.values()].map((l) =>
        shown.has(l.id) ? (
          <Text key={'z' + l.id} pointerEvents="none" numberOfLines={1} style={[styles.abs, styles.zoneLabel, { left: l.x, top: l.y, width: labelWidth(l.text, 12), color: theme.text, textShadowColor: theme.background }]}>
            {l.text}
          </Text>
        ) : null,
      )}
      {items.map(({ p, text }) => {
                const b = shown.has(p.id) ? boxById.get(p.id) : undefined;
        if (!b) return null;
        return (
          <Text key={'l' + p.id} pointerEvents="none" numberOfLines={1} style={[styles.abs, styles.pinLabel, { left: b.x, top: b.y, width: b.w, color: theme.text, backgroundColor: theme.surface + 'dd' }]}>
            {text}
          </Text>
        );
      })}
    </>
  );
}

const styles = StyleSheet.create({
  host: { flex: 1, overflow: 'hidden', position: 'relative', backgroundColor: '#ffffff' },
  abs: { position: 'absolute' },
  center: { alignItems: 'center', justifyContent: 'center' },
  icon: { textAlign: 'center' },
  handle: { borderRadius: 10, borderWidth: 2 },
  zoneLabel: { fontSize: 12, lineHeight: 16, fontWeight: '700', fontStyle: 'italic', textAlign: 'center', textShadowRadius: 3, textShadowOffset: { width: 0, height: 0 } },
  pinTail: { width: 0, height: 0, borderLeftWidth: 5, borderRightWidth: 5, borderTopWidth: 7, borderLeftColor: 'transparent', borderRightColor: 'transparent', marginTop: -1 },
  pinLabel: { fontSize: 11, lineHeight: 15, paddingHorizontal: 4, borderRadius: 4, textAlign: 'center', overflow: 'hidden' },
});
