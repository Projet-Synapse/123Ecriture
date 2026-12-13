import { memo } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { G, Path, Rect } from 'react-native-svg';

import { DEFAULT_PLAN_BG, gridLines, gridShown, type MapPlan } from '../../lib/maps/mapPlan';
import type { MapView as View2D } from '../../lib/maps/mapViewport';

// ✒️ 123ECRITURE — components/maps/PlanBackground.tsx — fond neutre et grille d'un plan vierge
//////////////////////////////////////////////////////////////////////////////
//
// Remplace l'image d'une carte « Plan vierge ». Fond et grille sont tracés
// en unités du plan dans un groupe transformé (comme ShapesLayer) : le zoom
// ne change que la transformation. Deux tracés seulement (grille fine,
// grille majeure), la grille fine disparaissant quand elle devient trop
// serrée à l'écran (gridLines).
//
//////////////////////////////////////////////////////////////////////////////

function linesPath(w: number, h: number, step: number, skip?: number): string {
  let d = '';
  for (let x = step; x < w; x += step) if (!skip || Math.round(x / step) % skip) d += 'M' + x + ' 0V' + h;
  for (let y = step; y < h; y += step) if (!skip || Math.round(y / step) % skip) d += 'M0 ' + y + 'H' + w;
  return d;
}

const Grid = memo(function GridInner({ w, h, step }: { w: number; h: number; step: number }) {
  return (
    <>
      <Path d={linesPath(w, h, step, 4)} stroke="#8a8270" strokeOpacity={0.18} strokeWidth={1} vectorEffect="non-scaling-stroke" />
      <Path d={linesPath(w, h, step * 4)} stroke="#8a8270" strokeOpacity={0.4} strokeWidth={1} vectorEffect="non-scaling-stroke" />
    </>
  );
});

export function PlanBackground({ plan, v, w, h }: { plan: MapPlan; v: View2D; w: number; h: number }) {
  const lines = gridShown(plan) ? gridLines(plan, v.s) : null;
  return (
    <Svg width={w} height={h} style={styles.svg} pointerEvents="none">
      <G transform={'translate(' + v.tx + ',' + v.ty + ') scale(' + v.s + ')'}>
        <Rect x={0} y={0} width={plan.width} height={plan.height} fill={plan.background ?? DEFAULT_PLAN_BG} stroke="#8a8270" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        {lines && <Grid w={plan.width} h={plan.height} step={lines.step} />}
      </G>
    </Svg>
  );
}

const styles = StyleSheet.create({ svg: { position: 'absolute', left: 0, top: 0 } });
