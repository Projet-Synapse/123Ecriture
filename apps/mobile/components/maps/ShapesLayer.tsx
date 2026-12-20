import { memo, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { G, Path, Text as SvgText } from 'react-native-svg';

import type { RoomShape } from '../../lib/maps/mapPlan';
import { toSvgPath, type Pt, type ShapeKind } from '../../lib/maps/mapShapes';
import type { MapView as View2D } from '../../lib/maps/mapViewport';

// ✒️ 123ECRITURE — components/maps/ShapesLayer.tsx — zones et chemins (react-native-svg)
//////////////////////////////////////////////////////////////////////////////
//
// Les tracés sont calculés UNE fois en pixels d'image (mémoïsés) ; le zoom
// et le déplacement ne changent que la transformation du groupe <G>.
// Traits : vectorEffect « non-scaling-stroke » → épaisseur constante à
// l'écran sans recalculer les tracés à chaque image. Aucune dépendance
// native nouvelle (react-native-svg, déjà utilisé par l'app).
//
//////////////////////////////////////////////////////////////////////////////

// Pièces : murs (wallColor, wallWidth en unités du plan) et nom au centre
// visuel (label, en unités : grandit et rétrécit avec le zoom, comme la pièce).
export type RoomLabel = { text: string; x: number; y: number; size: number; target: string | null; resolved: boolean };
export type ShapeDisplay = { kind: ShapeKind; id: string; points: Pt[]; name: string; color: string; opacity: number; width: number; dash: 'solid' | 'dash' | 'dot'; dim: boolean; tagId?: string | null; note?: string; wallColor?: string; wallWidth?: number; label?: RoomLabel | null; floor?: string | null };

// Ouvertures en unités du plan (déjà placées sur leur mur, openingGeom).
export type OpeningDisplay = { id: string; a: Pt; b: Pt; swing: string | null; type: 'door' | 'opening' | 'window'; wallWidth: number; n: Pt };
type Props = { openings?: OpeningDisplay[]; background?: string; selectedOpening?: string | null; shapes: ShapeDisplay[]; v: View2D; w: number; h: number; imgW: number; imgH: number; selected: string | null; draft: { kind: ShapeKind; points: Pt[]; rect?: boolean; roomShape?: RoomShape } | null; accent: string; textColor?: string };

const dashArray = (d: ShapeDisplay['dash'], wd: number) => (d === 'dash' ? [wd * 3, wd * 2].join(' ') : d === 'dot' ? [Math.max(1, wd * 0.2), wd * 1.8].join(' ') : undefined);

const Paths = memo(function PathsInner({ shapes, imgW, imgH, selected, accent, textColor }: { shapes: ShapeDisplay[]; imgW: number; imgH: number; selected: string | null; accent: string; textColor: string }) {
  const ds = useMemo(() => shapes.map((s) => toSvgPath(s.points, imgW, imgH, s.kind !== 'paths')), [shapes, imgW, imgH]);
  return (
    <>
      {shapes.map((s, i) => {
        const sel = s.id === selected;
        const op = s.dim ? 0.25 : 1;
        if (s.kind === 'rooms') {
          const lb = s.label;
          return (
            <G key={s.id} opacity={op}>
              <Path d={ds[i]} fill={s.color} stroke={s.wallColor} strokeWidth={s.wallWidth} strokeLinejoin="miter" />
              {sel && <Path d={ds[i]} fill="none" stroke={accent} strokeWidth={2.5} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />}
              {lb && lb.text ? (
                <SvgText x={lb.x} y={lb.y + lb.size * 0.35} fontSize={lb.size} fontWeight="700" textAnchor="middle" fill={lb.target ? accent : textColor} fillOpacity={lb.target && !lb.resolved ? 0.55 : 1} textDecoration={lb.target ? 'underline' : undefined}>
                  {lb.text}
                </SvgText>
              ) : null}
            </G>
          );
        }
        if (s.kind === 'zones')
          return <Path key={s.id} d={ds[i]} fill={s.color} fillOpacity={s.opacity * op} stroke={sel ? '#ffffff' : s.color} strokeOpacity={0.9 * op} strokeWidth={sel ? 3 : 1.5} strokeDasharray={sel ? '6 4' : undefined} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />;
        return (
          <G key={s.id} opacity={op}>
            {sel && <Path d={ds[i]} fill="none" stroke="#ffffff" strokeOpacity={0.85} strokeWidth={s.width + 5} vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />}
            <Path d={ds[i]} fill="none" stroke={s.color} strokeWidth={s.width} strokeDasharray={dashArray(s.dash, s.width)} vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />
          </G>
        );
      })}
    </>
  );
});

const f1 = (n: number) => n.toFixed(1);
const seg = (a: Pt, b: Pt) => 'M' + f1(a[0]) + ' ' + f1(a[1]) + 'L' + f1(b[0]) + ' ' + f1(b[1]);
// Porte : trou dans le mur + vantail et arc ; ouverture : trou bordé de
// deux traits ; fenêtre : trou traversé de deux traits fins (vitrage).
const Openings = memo(function OpeningsInner({ openings, background, ink, accent, selected }: { openings: OpeningDisplay[]; background: string; ink: string; accent: string; selected: string | null }) {
  return (
    <>
      {openings.map((o) => {
        const hw = o.wallWidth / 2;
        const off = (p: Pt, k: number): Pt => [p[0] + o.n[0] * k, p[1] + o.n[1] * k];
        const col = o.id === selected ? accent : ink;
        return (
          <G key={o.id}>
            <Path d={seg(o.a, o.b)} stroke={background} strokeWidth={o.wallWidth + 1.5} />
            {o.type === 'door' && o.swing && <Path d={o.swing} fill="none" stroke={col} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />}
            {o.type === 'window' && <Path d={seg(off(o.a, -hw * 0.45), off(o.b, -hw * 0.45)) + seg(off(o.a, hw * 0.45), off(o.b, hw * 0.45))} stroke="#4a90c2" strokeWidth={1.4} vectorEffect="non-scaling-stroke" />}
            <Path d={seg(off(o.a, -hw), off(o.a, hw)) + seg(off(o.b, -hw), off(o.b, hw))} stroke={col} strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
          </G>
        );
      })}
    </>
  );
});

export function ShapesLayer({ shapes, v, w, h, imgW, imgH, selected, draft, accent, textColor = '#222222', openings, background = '#f4f1ea', selectedOpening = null }: Props) {
  const draftD = draft ? toSvgPath(draft.points, imgW, imgH, false) + (draft.kind !== 'paths' && draft.points.length > 2 ? 'Z' : '') : '';
  if (!shapes.length && !draft && !openings?.length) return null;
  return (
    <Svg width={w} height={h} style={styles.svg} pointerEvents="none">
      <G transform={'translate(' + v.tx + ',' + v.ty + ') scale(' + v.s + ')'}>
        <Paths shapes={shapes} imgW={imgW} imgH={imgH} selected={selected} accent={accent} textColor={textColor} />
        {openings && openings.length > 0 && <Openings openings={openings} background={background} ink={textColor} accent={accent} selected={selectedOpening} />}
        {draft && draft.points.length > 1 && <Path d={draftD} fill={draft.kind !== 'paths' ? accent : 'none'} fillOpacity={0.15} stroke={accent} strokeWidth={2} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />}
      </G>
    </Svg>
  );
}

const styles = StyleSheet.create({ svg: { position: 'absolute', left: 0, top: 0 } });
