import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, View, type GestureResponderEvent, type LayoutChangeEvent, type PanResponderGestureState } from 'react-native';
import Svg, { Line, Polygon, Rect, Text as SvgText } from 'react-native-svg';

import { useVaultLinkIndex } from '../../lib/linkIndex';
import { useSupertags } from '../../lib/supertags';
import { descendantIds } from '../../lib/supertags/supertags';
import { extractTimelineEventsAsync, type TimelineEvent } from '../../lib/timeline/timelineEvents';
import {
  AXIS_H,
  LANE_H,
  createModel,
  fitViewport,
  hitTest,
  labelWidth,
  lanesFor,
  panBy,
  stepViewport,
  ticksFor,
  visibleItems,
  zoomAt,
  zoomBucket,
  type DrawItem,
  type TimelineModel,
  type Viewport,
} from '../../lib/timeline/timelineLayout';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/timeline/TimelineScreen.tsx — la Frise chronologique
//////////////////////////////////////////////////////////////////////////////
//
// Section « ⏳ Frise » : toutes les notes portant un supertag au rôle
// Chronologique (lib/timeline). Événements ponctuels en losanges, périodes
// en barres, couleur du supertag, couloirs sans chevauchement, zoom du
// millénaire au jour, déplacement, survol = aperçu, clic = ouvrir la note.
//
// Invariants du fichier :
//   • FLUIDITÉ (exigence de l'utilisatrice) : la vue vit dans des refs, pas
//     dans l'état React ; une image n'est dessinée que lorsqu'il y a quelque
//     chose à animer (requestAnimationFrame), et ne parcourt que les
//     éléments visibles (visibleItems : dichotomie + couloirs en cache).
//   • Web / Electron : un seul <canvas> (aucun nœud DOM par événement).
//     Android : react-native-svg limité aux éléments visibles, re-rendu au
//     plus une fois par image ; pincement + défilement + appui = aperçu.
//   • Données : index des liens + supertags, calcul par tranches de 8 ms
//     (extractTimelineEventsAsync), annulé si l'index change entre-temps.
//     Rien n'est jamais écrit.
//
// SOMMAIRE :
//   1. Données (événements, filtres)
//   2. Vue animée (refs, boucle d'images)
//   3. Dessin canvas (web)
//   4. Gestes (souris, molette, pincement)
//   5. Rendu (barre d'outils, frise, aperçu)
//   6. Styles
//
//////////////////////////////////////////////////////////////////////////////

type Props = {
  theme: Theme;
  onOpenNote: (relPath: string) => void;
  // Ouverture depuis l'onglet Supertags : ce supertag (et ses descendants)
  // seulement.
  focusTagId?: string | null;
};

const ZOOM_STEP = 1.6;

function useCanvasRenderer(): boolean {
  if (Platform.OS !== 'web') return false;
  // ?frise=svg force le rendu Android dans le navigateur (tests).
  return !(typeof window !== 'undefined' && window.location?.search?.includes('frise=svg'));
}

export function TimelineScreen({ theme, onOpenNote, focusTagId }: Props) {
  //////// 1. Données //////////////////////////////////////////////////////////
  const index = useVaultLinkIndex();
  const { file } = useSupertags();
  const supertags = file.supertags;
  const [events, setEvents] = useState<TimelineEvent[] | null>(null);
  const [buildMs, setBuildMs] = useState<number | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    const ctrl = new AbortController();
    // Petit délai : pendant l'indexation, l'index publie toutes les 250 ms.
    const timer = setTimeout(() => {
      const t0 = Date.now();
      extractTimelineEventsAsync(supertags, index.entries, ctrl.signal).then(
        (ev) => {
          if (ctrl.signal.aborted) return;
          setEvents(ev);
          setBuildMs(Date.now() - t0);
        },
        () => undefined,
      );
    }, 120);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [supertags, index.entries]);

  // Supertags présents dans la frise (pastilles de filtre).
  const tagChips = useMemo(() => {
    const m = new Map<string, { id: string; name: string; color: string; icon: string | null; count: number }>();
    for (const e of events ?? []) {
      const c = m.get(e.tagId);
      if (c) c.count += 1;
      else m.set(e.tagId, { id: e.tagId, name: e.tagName, color: e.color, icon: e.icon, count: 1 });
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }, [events]);

  // Focus demandé depuis l'onglet Supertags.
  // (ajustement pendant le rendu, une fois par focus : pas d'effet en cascade)
  const [focusSeen, setFocusSeen] = useState<string | null>(null);
  if (focusTagId && focusTagId !== focusSeen && supertags.length > 0) {
    setFocusSeen(focusTagId);
    const keep = new Set([focusTagId, ...descendantIds(supertags, focusTagId)]);
    setHidden(new Set(supertags.map((t) => t.id).filter((id) => !keep.has(id))));
  }

  const shown = useMemo(() => (events ?? []).filter((e) => !hidden.has(e.tagId)), [events, hidden]);
  const model = useMemo(() => createModel(shown), [shown]);

  //////// 2. Vue animée ///////////////////////////////////////////////////////
  const size = useRef({ w: 0, h: 0 });
  const [dims, setDims] = useState({ w: 0, h: 0 });
  const vp = useRef<Viewport>({ t0: 0, scale: 1, y: 0 });
  const target = useRef<Viewport>({ t0: 0, scale: 1, y: 0 });
  const anchor = useRef(0);
  const velocity = useRef(0);
  const raf = useRef<number | null>(null);
  const lastFrame = useRef(0);
  const fitted = useRef(false);
  const modelRef = useRef<TimelineModel>(model);
  const items = useRef<DrawItem[]>([]);
  const hover = useRef<DrawItem | null>(null);
  const [preview, setPreview] = useState<{ item: DrawItem; event: TimelineEvent } | null>(null);
  // Rendu SVG (Android) : copie de la vue et des éléments visibles de l'image.
  const [svgFrame, setSvgFrame] = useState<{ vp: Viewport; items: DrawItem[]; hover: DrawItem | null } | null>(null);
  const useCanvas = useCanvasRenderer();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fps = useRef({ frames: 0, since: 0, value: 0 });

  const maxY = () => {
    const m = modelRef.current;
    const lanes = m.events.length ? lanesFor(m, zoomBucket(vp.current.scale)).count : 0;
    return Math.max(0, lanes * LANE_H + 40 - (size.current.h - AXIS_H));
  };

  // Boucle d'images : la ref évite qu'une image référence une version périmée.
  const loop = useRef<(now: number) => void>(() => undefined);

  const draw = useCallback(() => {
    const { w, h } = size.current;
    visibleItems(modelRef.current, vp.current, w, h, items.current);
    if (useCanvas) paintCanvas(canvasRef.current, modelRef.current, vp.current, items.current, hover.current, w, h, theme);
    else setSvgFrame({ vp: vp.current, items: items.current.slice(), hover: hover.current });
  }, [useCanvas, theme]);

  const frame = useCallback(
    (now: number) => {
      raf.current = null;
      const dt = lastFrame.current ? Math.min(64, now - lastFrame.current) : 16;
      lastFrame.current = now;
      let busy = false;
      if (Math.abs(velocity.current) > 0.02) {
        // Inertie après un lancer.
        const dx = velocity.current * dt;
        vp.current = { ...vp.current, t0: vp.current.t0 - dx / vp.current.scale };
        target.current = { ...target.current, t0: target.current.t0 - dx / target.current.scale };
        velocity.current *= Math.exp(-dt / 260);
        busy = true;
      }
      const step = stepViewport(vp.current, target.current, anchor.current, dt);
      vp.current = step.vp;
      if (!step.done) busy = true;
      draw();
      const f = fps.current;
      f.frames += 1;
      if (now - f.since > 500) {
        f.value = (f.frames * 1000) / (now - f.since);
        f.frames = 0;
        f.since = now;
      }
      if (busy) raf.current = requestAnimationFrame((n) => loop.current(n));
      else lastFrame.current = 0;
    },
    [draw],
  );
  useEffect(() => {
    loop.current = frame;
  }, [frame]);

  const kick = useCallback(() => {
    if (raf.current === null) raf.current = requestAnimationFrame((n) => loop.current(n));
  }, []);

  useEffect(() => () => {
    if (raf.current !== null) cancelAnimationFrame(raf.current);
  }, []);

  const fitAll = useCallback(
    (animate: boolean) => {
      const m = modelRef.current;
      const { w } = size.current;
      if (!w) return;
      const next = m.events.length ? fitViewport(m.min, m.max, w) : fitViewport(1900, 2000, w);
      anchor.current = w / 2;
      target.current = next;
      if (!animate) vp.current = next;
      kick();
    },
    [kick],
  );

  // Nouvelles données : ajustement au premier affichage, sinon on garde la vue.
  useEffect(() => {
    modelRef.current = model;
    if (!size.current.w) return;
    if (!fitted.current && model.events.length > 0) {
      fitted.current = true;
      fitAll(false);
    }
    target.current = { ...target.current, y: Math.min(target.current.y, maxY()) };
    kick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, dims]);

  useEffect(() => {
    kick();
  }, [theme, kick]);

  const zoomBy = useCallback(
    (factor: number, px?: number) => {
      const at = px ?? size.current.w / 2;
      // Le zoom part de la cible courante : plusieurs crans s'additionnent.
      const base = { ...target.current, t0: vp.current.t0 + at / vp.current.scale - at / target.current.scale };
      anchor.current = at;
      velocity.current = 0;
      target.current = zoomAt(base, factor, at);
      kick();
    },
    [kick],
  );

  const panNow = useCallback(
    (dx: number, dy: number) => {
      const my = maxY();
      vp.current = panBy(vp.current, dx, dy, my);
      target.current = { ...target.current, t0: vp.current.t0 + anchor.current / vp.current.scale - anchor.current / target.current.scale, y: vp.current.y };
      kick();
    },
    [kick],
  );

  const showPreviewAt = useCallback((x: number, y: number) => {
    const it = hitTest(items.current, modelRef.current, x, y);
    if ((it?.index ?? -1) !== (hover.current?.index ?? -1)) {
      hover.current = it;
      setPreview(it ? { item: it, event: modelRef.current.events[it.index] } : null);
      return true;
    }
    return false;
  }, []);

  //////// 4. Gestes (web : canvas) //////////////////////////////////////////
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!useCanvas || !canvas) return;
    const pointers = new Map<number, { x: number; y: number }>();
    let drag: { x: number; y: number; moved: number; lastT: number; v: number } | null = null;
    let pinch: { dist: number } | null = null;
    const local = (e: { clientX: number; clientY: number }) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = local(e);
      if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        panNow(-e.deltaX, 0);
        return;
      }
      if (e.shiftKey) {
        panNow(0, -e.deltaY);
        return;
      }
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      zoomBy(Math.exp((-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0022))), p.x);
    };
    const onDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      const p = local(e);
      pointers.set(e.pointerId, p);
      velocity.current = 0;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) };
        drag = null;
      } else drag = { ...p, moved: 0, lastT: performance.now(), v: 0 };
    };
    const onMove = (e: PointerEvent) => {
      const p = local(e);
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (dist > 0 && pinch.dist > 0) {
          const at = (a.x + b.x) / 2;
          vp.current = zoomAt(vp.current, dist / pinch.dist, at);
          anchor.current = at;
          target.current = vp.current;
          kick();
        }
        pinch.dist = dist;
        return;
      }
      if (drag) {
        const dx = p.x - drag.x;
        const dy = p.y - drag.y;
        const now = performance.now();
        const dt = Math.max(1, now - drag.lastT);
        drag.v = 0.8 * (dx / dt) + 0.2 * drag.v;
        drag.lastT = now;
        drag.moved += Math.abs(dx) + Math.abs(dy);
        drag.x = p.x;
        drag.y = p.y;
        if (drag.moved > 3) {
          canvas.style.cursor = 'grabbing';
          panNow(dx, dy);
        }
        return;
      }
      if (showPreviewAt(p.x, p.y)) {
        canvas.style.cursor = hover.current ? 'pointer' : 'grab';
        kick();
      }
    };
    const onUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      const p = local(e);
      if (drag && drag.moved <= 3) {
        const it = hitTest(items.current, modelRef.current, p.x, p.y);
        if (it) onOpenNote(modelRef.current.events[it.index].relPath);
      } else if (drag && performance.now() - drag.lastT < 60 && Math.abs(drag.v) > 0.3) {
        velocity.current = drag.v;
        kick();
      }
      canvas.style.cursor = 'grab';
      drag = null;
      if (pointers.size < 2) pinch = null;
    };
    const onLeave = () => {
      if (hover.current) {
        hover.current = null;
        setPreview(null);
        kick();
      }
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.style.cursor = 'grab';
    canvas.style.touchAction = 'none';
    return () => {
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
    };
  }, [useCanvas, zoomBy, panNow, kick, onOpenNote, showPreviewAt, dims]);

  // Gestes Android (et ?frise=svg) : PanResponder. Les gestionnaires vivent
  // dans une ref mise à jour par effet ; le PanResponder est créé une fois.
  type Gesture = { x: number; y: number; dist: number; moved: number; t: number; lastDx: number; lastDy: number };
  const handlers = useRef<{
    grant: (e: GestureResponderEvent) => void;
    move: (e: GestureResponderEvent, g: PanResponderGestureState) => void;
    release: (g: PanResponderGestureState) => void;
  }>({ grant: () => undefined, move: () => undefined, release: () => undefined });
  useEffect(() => {
    let st: Gesture | null = null;
    handlers.current = {
      grant: (e) => {
        const t = e.nativeEvent.touches;
        velocity.current = 0;
        st = { x: e.nativeEvent.locationX, y: e.nativeEvent.locationY, dist: t && t.length >= 2 ? Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY) : 0, moved: 0, t: Date.now(), lastDx: 0, lastDy: 0 };
      },
      move: (e, g) => {
        if (!st) return;
        const t = e.nativeEvent.touches;
        if (t && t.length >= 2) {
          const dist = Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
          if (st.dist > 0 && dist > 0) {
            const at = (t[0].locationX + t[1].locationX) / 2;
            vp.current = zoomAt(vp.current, dist / st.dist, at);
            anchor.current = at;
            target.current = vp.current;
            kick();
          }
          st.dist = dist;
          st.moved += 10;
          return;
        }
        const ddx = g.dx - st.lastDx;
        const ddy = g.dy - st.lastDy;
        st.lastDx = g.dx;
        st.lastDy = g.dy;
        st.moved += Math.abs(ddx) + Math.abs(ddy);
        panNow(ddx, ddy);
      },
      release: (g) => {
        const cur = st;
        st = null;
        if (cur && cur.moved < 6 && Date.now() - cur.t < 400) {
          showPreviewAt(cur.x, cur.y);
          kick();
        } else if (Math.abs(g.vx) > 0.3) {
          velocity.current = g.vx;
          kick();
        }
      },
    };
  }, [kick, panNow, showPreviewAt]);
  // Créé une seule fois ; les refs ne sont lues que dans les gestionnaires
  // (au toucher), jamais pendant le rendu.
  // eslint-disable-next-line react-hooks/refs
  const [responder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => handlers.current.grant(e),
      onPanResponderMove: (e, g) => handlers.current.move(e, g),
      onPanResponderRelease: (_e, g) => handlers.current.release(g),
      onPanResponderTerminate: (_e, g) => handlers.current.release(g),
    }),
  );

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    size.current = { w: width, h: height };
    if (!fitted.current && modelRef.current.events.length > 0) {
      fitted.current = true;
      fitAll(false);
    }
    setDims({ w: width, h: height });
    kick();
  };

  const closePreview = useCallback(() => {
    hover.current = null;
    setPreview(null);
    kick();
  }, [kick]);

  //////// 5. Rendu ///////////////////////////////////////////////////////////
  const loading = events === null || (index.progress.running && (events?.length ?? 0) === 0);
  const toggle = (id: string) =>
    setHidden((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const { w, h } = dims;
  const panHandlers = useCanvas ? {} : responder.panHandlers;
  const dpr = typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1;

  return (
    <View style={[styles.screen, { backgroundColor: theme.background }]}>
      <View style={[styles.toolbar, { borderBottomColor: theme.border }]}>
        <Text style={[styles.title, { color: theme.text }]}>⏳ Frise</Text>
        <Text style={[styles.muted, { color: theme.textMuted }]}>
          {events === null ? 'Calcul…' : `${shown.length} événement${shown.length > 1 ? 's' : ''}`}
          {buildMs !== null && events !== null ? ` · ${buildMs} ms` : ''}
          {index.progress.running || index.fromCache ? ' · index en cours de mise à jour' : ''}
        </Text>
        <View style={styles.flex} />
        <Pressable onPress={() => zoomBy(1 / ZOOM_STEP)} style={[styles.btn, { borderColor: theme.border }]} accessibilityLabel="Dézoomer">
          <Text style={{ color: theme.text }}>−</Text>
        </Pressable>
        <Pressable onPress={() => zoomBy(ZOOM_STEP)} style={[styles.btn, { borderColor: theme.border }]} accessibilityLabel="Zoomer">
          <Text style={{ color: theme.text }}>＋</Text>
        </Pressable>
        <Pressable onPress={() => fitAll(true)} style={[styles.btn, { borderColor: theme.border }]} accessibilityLabel="Tout voir">
          <Text style={{ color: theme.text, fontSize: 12 }}>Tout voir</Text>
        </Pressable>
      </View>
      {tagChips.length > 0 && (
        <ScrollView horizontal style={styles.chipsBar} contentContainerStyle={styles.chips} showsHorizontalScrollIndicator={false}>
          {tagChips.map((c) => {
            const off = hidden.has(c.id);
            return (
              <Pressable
                key={c.id}
                onPress={() => toggle(c.id)}
                accessibilityRole="button"
                accessibilityState={{ selected: !off }}
                style={[styles.chip, { borderColor: c.color, backgroundColor: off ? 'transparent' : c.color + '22', opacity: off ? 0.5 : 1 }]}
              >
                <Text style={{ fontSize: 12, color: off ? theme.textMuted : theme.text }}>
                  {c.icon ? c.icon + ' ' : ''}#{c.name} · {c.count}
                </Text>
              </Pressable>
            );
          })}
          {hidden.size > 0 && (
            <Pressable onPress={() => setHidden(new Set())} style={[styles.chip, { borderColor: theme.border }]}>
              <Text style={{ fontSize: 12, color: theme.accent }}>Tout afficher</Text>
            </Pressable>
          )}
        </ScrollView>
      )}
      <View style={styles.flex} onLayout={onLayout} {...panHandlers}>
        {useCanvas
          ? <canvas ref={canvasRef} width={Math.max(1, Math.round(w * dpr))} height={Math.max(1, Math.round(h * dpr))} style={{ width: w, height: h, display: 'block' }} data-testid="frise-canvas" />
          : w > 0 && svgFrame && <SvgTimeline model={model} vp={svgFrame.vp} items={svgFrame.items} hover={svgFrame.hover} w={w} h={h} theme={theme} />}
        {!loading && shown.length === 0 && (
          <View style={styles.empty} pointerEvents="none">
            <Text style={[styles.muted, { color: theme.textMuted, textAlign: 'center' }]}>
              {(events?.length ?? 0) === 0
                ? 'Aucun événement daté. Dans l’onglet ＃ Supertags, coche le rôle « ⏳ Chronologique » d’un supertag, puis remplis la date de début de ses notes (1200, 1200-05-14, vers 1200, XIIe siècle…).'
                : 'Tous les supertags sont masqués par le filtre.'}
            </Text>
          </View>
        )}
        {loading && (
          <View style={styles.empty} pointerEvents="none">
            <Text style={[styles.muted, { color: theme.textMuted }]}>Construction de la frise…</Text>
          </View>
        )}
        {preview && <PreviewCard theme={theme} preview={preview} w={w} h={h} touch={!useCanvas} onOpen={(p) => onOpenNote(p)} onClose={closePreview} />}
      </View>
    </View>
  );
}

function PreviewCard({ theme, preview, w, h, touch, onOpen, onClose }: { theme: Theme; preview: { item: DrawItem; event: TimelineEvent }; w: number; h: number; touch: boolean; onOpen: (relPath: string) => void; onClose: () => void }) {
  const { item, event } = preview;
  const cardW = 260;
  const left = Math.max(6, Math.min(w - cardW - 6, item.x0));
  const below = item.y + LANE_H + 4;
  const top = below + 150 > h ? Math.max(AXIS_H, item.y - 150) : below;
  return (
    <View pointerEvents={touch ? 'auto' : 'none'} style={[styles.card, { left, top, width: cardW, backgroundColor: theme.surface, borderColor: event.color }]}>
      <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 }} numberOfLines={2}>{event.title}</Text>
      <Text style={{ color: event.color, fontSize: 11 }}>{event.icon ? event.icon + ' ' : ''}#{event.tagName}</Text>
      <Text style={{ color: theme.text, fontSize: 12 }}>{event.label}{event.startApprox || event.endApprox ? ' (approximatif)' : ''}</Text>
      {event.preview.map((p) => (
        <Text key={p.name} style={{ color: theme.textMuted, fontSize: 11 }} numberOfLines={1}>{p.name} : {p.value}</Text>
      ))}
      {touch ? (
        <View style={styles.cardRow}>
          <Pressable onPress={() => onOpen(event.relPath)} style={[styles.btn, { borderColor: theme.accent }]}>
            <Text style={{ color: theme.accent, fontSize: 12 }}>Ouvrir la note</Text>
          </Pressable>
          <Pressable onPress={onClose} style={[styles.btn, { borderColor: theme.border }]}>
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>Fermer</Text>
          </Pressable>
        </View>
      ) : (
        <Text style={{ color: theme.textMuted, fontSize: 10 }}>Clic : ouvrir la note</Text>
      )}
    </View>
  );
}

//////// 3. Dessin canvas (web) ////////////////////////////////////////////////

const BAR_H = 16;

function truncate(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (max < 14) return '';
  if (ctx.measureText(text).width <= max) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(text.slice(0, mid) + '…').width <= max) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? text.slice(0, lo) + '…' : '';
}

function paintCanvas(canvas: HTMLCanvasElement | null, model: TimelineModel, vp: Viewport, items: readonly DrawItem[], hover: DrawItem | null, w: number, h: number, theme: Theme) {
  if (!canvas || !w || !h) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = canvas.width / w;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  // Graduations.
  const ticks = ticksFor(vp, w);
  ctx.font = '11px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  for (const t of ticks) {
    ctx.strokeStyle = theme.border;
    ctx.globalAlpha = t.major ? 0.9 : 0.5;
    ctx.beginPath();
    ctx.moveTo(Math.round(t.x) + 0.5, AXIS_H - 6);
    ctx.lineTo(Math.round(t.x) + 0.5, h);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = t.major ? theme.text : theme.textMuted;
    ctx.fillText(t.label, t.x + 4, AXIS_H / 2);
  }
  ctx.strokeStyle = theme.border;
  ctx.beginPath();
  ctx.moveTo(0, AXIS_H - 0.5);
  ctx.lineTo(w, AXIS_H - 0.5);
  ctx.stroke();
  // Événements (clip sous l'axe).
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, AXIS_H, w, h - AXIS_H);
  ctx.clip();
  ctx.font = '12px system-ui, sans-serif';
  for (const it of items) {
    const e = model.events[it.index];
    const cy = it.y + BAR_H / 2;
    const isHover = hover !== null && hover.index === it.index;
    let textX: number;
    if (e.point) {
      // Étendue de la précision (toute l'année pour « 1200 ») si visible.
      if (it.ex1 - it.x0 > 6) {
        ctx.globalAlpha = 0.16;
        ctx.fillStyle = e.color;
        ctx.fillRect(it.x0, it.y + 3, it.ex1 - it.x0, BAR_H - 6);
        ctx.globalAlpha = 1;
      }
      const r = 6;
      ctx.beginPath();
      ctx.moveTo(it.x0, cy - r);
      ctx.lineTo(it.x0 + r, cy);
      ctx.lineTo(it.x0, cy + r);
      ctx.lineTo(it.x0 - r, cy);
      ctx.closePath();
      if (e.startApprox) {
        ctx.fillStyle = theme.background;
        ctx.fill();
        ctx.setLineDash([2, 2]);
        ctx.strokeStyle = e.color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.fillStyle = e.color;
        ctx.fill();
      }
      if (isHover) {
        ctx.strokeStyle = theme.text;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      textX = it.x0 + 10;
    } else {
      const x0 = it.x0;
      const bw = Math.max(3, it.x1 - it.x0);
      const fade = Math.min(40, bw / 3);
      if (e.startApprox || e.endApprox) {
        // Dégradé aux bornes approximatives.
        const g = ctx.createLinearGradient(x0, 0, x0 + bw, 0);
        const span = fade / bw;
        g.addColorStop(0, e.startApprox ? e.color + '00' : e.color + 'cc');
        g.addColorStop(Math.min(0.5, span), e.color + 'cc');
        g.addColorStop(Math.max(0.5, 1 - span), e.color + 'cc');
        g.addColorStop(1, e.endApprox ? e.color + '00' : e.color + 'cc');
        ctx.fillStyle = g;
      } else ctx.fillStyle = e.color + 'cc';
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') ctx.roundRect(x0, it.y, bw, BAR_H, 4);
      else ctx.rect(x0, it.y, bw, BAR_H);
      ctx.fill();
      if (isHover) {
        ctx.strokeStyle = theme.text;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      textX = Math.max(x0, 0) + 6;
      if (bw - (textX - x0) < 60) textX = x0 + bw + 6;
    }
    const inside = !e.point && textX < it.x1;
    const room = inside ? it.x1 - textX - 4 : labelWidth(e) - 10;
    const label = truncate(ctx, e.title, room);
    if (label) {
      ctx.fillStyle = inside ? '#ffffff' : theme.text;
      ctx.fillText(label, textX, cy + 0.5);
    }
  }
  ctx.restore();
}

//////// Android : rendu SVG des éléments visibles ////////////////////////////

function SvgTimeline({ model, vp, items, hover, w, h, theme }: { model: TimelineModel; vp: Viewport; items: readonly DrawItem[]; hover: DrawItem | null; w: number; h: number; theme: Theme }) {
  const ticks = ticksFor(vp, w);
  return (
    <Svg width={w} height={h}>
      {ticks.map((t) => (
        <Line key={'l' + t.t} x1={t.x} x2={t.x} y1={AXIS_H - 6} y2={h} stroke={theme.border} strokeOpacity={t.major ? 0.9 : 0.5} />
      ))}
      {ticks.map((t) => (
        <SvgText key={'t' + t.t} x={t.x + 4} y={AXIS_H / 2 + 4} fontSize={11} fill={t.major ? theme.text : theme.textMuted}>{t.label}</SvgText>
      ))}
      <Line x1={0} x2={w} y1={AXIS_H} y2={AXIS_H} stroke={theme.border} />
      {items.map((it) => {
        if (it.y < AXIS_H - 4) return null;
        const e = model.events[it.index];
        const cy = it.y + BAR_H / 2;
        const isHover = hover !== null && hover.index === it.index;
        if (e.point) {
          const pts = (it.x0) + ',' + (cy - 6) + ' ' + (it.x0 + 6) + ',' + cy + ' ' + it.x0 + ',' + (cy + 6) + ' ' + (it.x0 - 6) + ',' + cy;
          return [
            it.ex1 - it.x0 > 6 ? <Rect key={e.key + 'x'} x={it.x0} y={it.y + 3} width={it.ex1 - it.x0} height={BAR_H - 6} fill={e.color} fillOpacity={0.16} /> : null,
            <Polygon key={e.key + 'p'} points={pts} fill={e.startApprox ? theme.background : e.color} stroke={isHover ? theme.text : e.color} strokeWidth={1.5} strokeDasharray={e.startApprox ? '2,2' : undefined} />,
            <SvgText key={e.key + 't'} x={it.x0 + 10} y={cy + 4} fontSize={12} fill={theme.text}>{e.title.length > 32 ? e.title.slice(0, 31) + '…' : e.title}</SvgText>,
          ];
        }
        const bw = Math.max(3, it.x1 - it.x0);
        const approx = e.startApprox || e.endApprox;
        return [
          <Rect key={e.key + 'r'} x={it.x0} y={it.y} width={bw} height={BAR_H} rx={4} fill={e.color} fillOpacity={approx ? 0.5 : 0.8} stroke={isHover ? theme.text : approx ? e.color : 'none'} strokeDasharray={approx ? '4,3' : undefined} />,
          <SvgText key={e.key + 't'} x={bw > 80 ? Math.max(it.x0, 0) + 6 : it.x0 + bw + 6} y={cy + 4} fontSize={12} fill={bw > 80 ? '#ffffff' : theme.text}>{e.title.length > 32 ? e.title.slice(0, 31) + '…' : e.title}</SvgText>,
        ];
      })}
    </Svg>
  );
}

//////// 6. Styles //////////////////////////////////////////////////////////////

const styles = StyleSheet.create({
  screen: { flex: 1 },
  flex: { flex: 1, overflow: 'hidden' },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, flexWrap: 'wrap' },
  title: { fontSize: 15, fontWeight: '700' },
  muted: { fontSize: 12 },
  btn: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 4, alignItems: 'center', justifyContent: 'center' },
  chipsBar: { flexGrow: 0 },
  chips: { gap: 6, paddingHorizontal: 12, paddingVertical: 6 },
  chip: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 3 },
  empty: { position: 'absolute', left: 24, right: 24, top: 80, alignItems: 'center' },
  card: { position: 'absolute', borderWidth: 1, borderRadius: 8, padding: 8, gap: 2, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 6, elevation: 4 },
  cardRow: { flexDirection: 'row', gap: 6, marginTop: 4 },
});
