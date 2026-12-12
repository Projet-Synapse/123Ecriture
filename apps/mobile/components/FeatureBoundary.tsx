import { Component, type ReactNode } from 'react';

// ✒️ 123ECRITURE — components/FeatureBoundary.tsx — barrière d'erreur d'une fonctionnalité SECONDAIRE
//////////////////////////////////////////////////////////////////////////////
//
// Une erreur de rendu dans un complément (relations inverses, cohérence,
// rangement suggéré, carte de fiche, requête…) ne doit jamais faire tomber
// l'écran qui l'accueille (ni remonter à RootErrorBoundary, qui remplace
// TOUTE l'appli par un écran d'erreur). La fonctionnalité disparaît
// simplement (ou affiche « fallback »), l'erreur est journalisée UNE fois,
// et la barrière se réarme quand « resetKey » change (autre note…).
//
//////////////////////////////////////////////////////////////////////////////

type Props = { name: string; children?: ReactNode; fallback?: ReactNode; resetKey?: unknown };
type State = { failed: boolean; resetKey: unknown };

export class FeatureBoundary extends Component<Props, State> {
  state: State = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (props.resetKey !== state.resetKey) return { failed: false, resetKey: props.resetKey };
    return null;
  }

  componentDidCatch(error: unknown): void {
    console.error('[' + this.props.name + '] fonctionnalité désactivée après une erreur :', error);
  }

  render(): ReactNode {
    if (this.state.failed) return this.props.fallback ?? null;
    return this.props.children ?? null;
  }
}
