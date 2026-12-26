import { StyleSheet } from 'react-native';
import Svg, { Rect } from 'react-native-svg';

import type { MapPlan } from '../../lib/maps/mapPlan';
import type { MapView as View2D } from '../../lib/maps/mapViewport';

// ✒️ 123ECRITURE — components/maps/PlanBackground.tsx — fond d'un plan vierge
//////////////////////////////////////////////////////////////////////////////
//
// Depuis le 26/12/2026 : fond entièrement blanc, FIXE, qui remplit toute la
// vue. Plus de rectangle de plan posé sur le fond de l'app, plus de bordure
// ni de grille dessinée : déplacer ou zoomer ne fait plus apparaître de
// cadre. L'aimantation à la grille, elle, reste active (invisible).
//
//////////////////////////////////////////////////////////////////////////////

export const PLAN_CANVAS_BG = '#ffffff';

export function PlanBackground(_props: { plan: MapPlan; v: View2D; w: number; h: number }) {
  return (
    <Svg width="100%" height="100%" style={styles.svg} pointerEvents="none">
      <Rect x={0} y={0} width="100%" height="100%" fill={PLAN_CANVAS_BG} />
    </Svg>
  );
}

const styles = StyleSheet.create({ svg: { position: 'absolute', left: 0, top: 0 } });
