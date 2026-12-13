import { memo, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { G, Path, Text as SvgText } from 'react-native-svg';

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
export type ShapeDisplay = { kind: ShapeKind; id: string; points: Pt[]; name: string; color: string; opacity: number; width: number; dash: 'solid' | 'dash' | 'dot'; dim: boolean; tagId?: string | null; note?: string; wallColor?: string; wallWidth?: number; label?: RoomLabel | null };

type Props = { shapes: ShapeDisplay[]; v: View2D; w: number; h: number; imgW: number; imgH: number; selected: string | null; draft: { kind: ShapeKind; points: Pt[]; rect?: boolean } | null; accent: string; textColor?: string };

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

export function ShapesLayer({ shapes, v, w, h, imgW, imgH, selected, draft, accent, textColor = '#222222' }: Props) {
  const draftD = draft ? toSvgPath(draft.points, imgW, imgH, false) + (draft.kind !== 'paths' && draft.points.length > 2 ? 'Z' : '') : '';
  if (!shapes.length && !draft) return null;
  return (
    <Svg width={w} height={h} style={styles.svg} pointerEvents="none">
      <G transform={'translate(' + v.tx + ',' + v.ty + ') scale(' + v.s + ')'}>
        <Paths shapes={shapes} imgW={imgW} imgH={imgH} selected={selected} accent={accent} textColor={textColor} />
        {draft && draft.points.length > 1 && <Path d={draftD} fill={draft.kind !== 'paths' ? accent : 'none'} fillOpacity={0.15} stroke={accent} strokeWidth={2} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />}
      </G>
    </Svg>
  );
}

const styles = StyleSheet.create({ svg: { position: 'absolute', left: 0, top: 0 } });
