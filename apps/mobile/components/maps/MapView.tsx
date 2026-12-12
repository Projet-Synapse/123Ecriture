import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, PanResponder, Platform, StyleSheet, Text, View, type GestureResponderEvent, type LayoutChangeEvent, type PanResponderGestureState } from 'react-native';

import { clampView, fitView, panView, scaleBounds, stepView, toRelative, toScreen, zoomViewAt, type MapView as View2D } from '../../lib/maps/mapViewport';
import { centerOn } from '../../lib/maps/mapSearch';
import { labelWidth, placeLabels, type LabelBox } from '../../lib/maps/mapLabels';
import type { MapPin } from '../../lib/maps/mapsFile';
import { inkOn, pinSizePx } from '../../lib/maps/mapStyle';
import type { Theme } from '../../theme';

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
};

// Géométrie d'une épingle à l'écran : centre de la tête (cx, cy) par
// rapport au point, rayon de clic, bas du symbole (pour l'étiquette).
export function pinGeom(p: Pick<MapPin, 'shape' | 'size'>): { d: number; cy: number; bottom: number; hitR: number } {
  const d = pinSizePx(p.size);
  if ((p.shape ?? 'pin') === 'pin') return { d, cy: -(d / 2 + 6), bottom: 1, hitR: d / 2 + 8 };
  return { d, cy: 0, bottom: d / 2 + 1, hitR: d / 2 + 8 };
}

const LONG_PRESS_MS = 550;
const DECODE_CAP = Platform.OS === 'web' ? 32768 : 2048;

export function MapCanvas({ theme, uri, imgW, imgH, pins, addMode, onAddAt, onPinPress, onPinMoved, zoomCmd, onHoverPin, focus, highlightId }: Props) {
  //////// 2. Vue animée ///////////////////////////////////////////////////////
  const size = useRef({ w: 0, h: 0 });
  const view = useRef<View2D>({ tx: 0, ty: 0, s: 1 });
  const target = useRef<View2D | null>(null);
  const raf = useRef<number | null>(null);
  const last = useRef(0);
  const [frame, setFrame] = useState<{ v: View2D; w: number; h: number }>({ v: { tx: 0, ty: 0, s: 1 }, w: 0, h: 0 });
  const [drag, setDrag] = useState<{ id: string; rx: number; ry: number } | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);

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

  //////// 3. Gestes ///////////////////////////////////////////////////////////
  type G = { x: number; y: number; t: number; moved: number; dist: number; lastDx: number; lastDy: number; pin: PinDisplay | null; timer: ReturnType<typeof setTimeout> | null; long: boolean };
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
        const cur: G = { x, y, t: Date.now(), moved: 0, dist: touchDist(e), lastDx: 0, lastDy: 0, pin: hitPin(x, y), timer: null, long: false };
        // Appui long sur le fond : nouvelle épingle à cet endroit.
        if (!cur.pin)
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
        if (st.pin && st.moved > 4) {
          const s = toScreen(view.current, imgW, imgH, st.pin.x, st.pin.y);
          const r = toRelative(view.current, imgW, imgH, s.x + g.dx, s.y + g.dy);
          setDrag({ id: st.pin.id, rx: Math.min(1, Math.max(0, r.rx)), ry: Math.min(1, Math.max(0, r.ry)) });
          return;
        }
        if (!st.pin) setNow(panView(view.current, ddx, ddy));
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
        if (tap && addMode) {
          const r = toRelative(view.current, imgW, imgH, cur.x, cur.y);
          if (r.inside) onAddAt(r.rx, r.ry);
        }
      },
    };
  }, [hitPin, setNow, bounds, imgW, imgH, onAddAt, onPinPress, onPinMoved, addMode]);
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
      el.style.cursor = p ? 'pointer' : addMode ? 'crosshair' : 'grab';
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
  }, [setNow, animateTo, bounds, addMode, hitPin]);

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
  return (
    <View ref={hostRef} style={styles.host} onLayout={onLayout} {...responder.panHandlers} testID="carte-vue">
      <Image source={{ uri }} style={imageStyle} resizeMode="stretch" resizeMethod="resize" />
      {w > 0 && <PinsLayer theme={theme} pins={pins} v={v} w={w} h={h} imgW={imgW} imgH={imgH} drag={drag} hoverId={hoverId} highlightId={highlightId ?? null} />}
    </View>
  );
}

//////// 5. Épingles et étiquettes /////////////////////////////////////////////
// Seules les épingles visibles à l'écran sont dessinées ; les étiquettes
// gardent une taille constante (coordonnées écran) et celles qui se
// chevaucheraient sont masquées (placeLabels, grille O(n)).
type LayerProps = { theme: Theme; pins: PinDisplay[]; v: View2D; w: number; h: number; imgW: number; imgH: number; drag: { id: string; rx: number; ry: number } | null; hoverId: string | null; highlightId: string | null };
function PinsLayer({ theme, pins, v, w, h, imgW, imgH, drag, hoverId, highlightId }: LayerProps) {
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
  host: { flex: 1, overflow: 'hidden', position: 'relative' },
  abs: { position: 'absolute' },
  center: { alignItems: 'center', justifyContent: 'center' },
  icon: { textAlign: 'center' },
  pinTail: { width: 0, height: 0, borderLeftWidth: 5, borderRightWidth: 5, borderTopWidth: 7, borderLeftColor: 'transparent', borderRightColor: 'transparent', marginTop: -1 },
  pinLabel: { fontSize: 11, lineHeight: 15, paddingHorizontal: 4, borderRadius: 4, textAlign: 'center', overflow: 'hidden' },
});
