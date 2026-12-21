// ✒️ 123ECRITURE — components/vault/explorerDragPreview.ts — pilule DOM fluide 60 fps
//////////////////////////////////////////////////////////////////////////////
//
// Contrôleur DOM impératif (web/Electron uniquement) de l'aperçu visuel
// pendant le glisser-déposer de l'explorateur :
//   • Remplace l'image fantôme HTML5 native par un canvas transparent 1×1.
//   • Affiche une pilule flottante fixe (position: fixed, pointer-events: none,
//     will-change: transform) contenant l'icône dossier/note, le nom et le
//     dossier cible éventuel.
//   • Met à jour style.transform = translate3d(x, y, 0) via requestAnimationFrame
//     coalescé : ZÉRO re-rendu React de l'arbre pendant tout le glissement.
//
//////////////////////////////////////////////////////////////////////////////

import {
  computeDragPreviewPosition,
  formatDragPreviewLabel,
} from '../../lib/explorer/dragPreview';
import { buildExplorerColors, isDarkColor } from '../../lib/theme/explorerColors';
import type { Theme } from '../../theme';

const SVG_NS = 'http://www.w3.org/2000/svg';

function buildIconSvg(isFolder: boolean, accentColor: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', '15');
  svg.setAttribute('height', '15');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.style.flexShrink = '0';

  const path = document.createElementNS(SVG_NS, 'path');
  if (isFolder) {
    path.setAttribute(
      'd',
      'M1.5 3.5 H6 L7.5 5 H14.5 Q15 5 15 5.5 V12 Q15 13 14 13 H2 Q1 13 1 12 V4.5 Q1 3.5 1.5 3.5 Z',
    );
    path.setAttribute('stroke', '#e0a458');
    path.setAttribute('stroke-width', '1.25');
    path.setAttribute('fill', '#e0a45828');
  } else {
    path.setAttribute(
      'd',
      'M3 2 H10 L13 5 V13.5 Q13 14 12.5 14 H3.5 Q3 14 3 13.5 V2 Z',
    );
    path.setAttribute('stroke', accentColor);
    path.setAttribute('stroke-width', '1.25');
    path.setAttribute('fill', `${accentColor}22`);
  }
  svg.appendChild(path);
  return svg;
}

export type ExplorerDragPreviewController = {
  /** Image transparente 1×1 à passer à dataTransfer.setDragImage(..., 0, 0). */
  getEmptyDragImage: () => HTMLElement;
  show: (params: { node: VaultTreeNode; clientX: number; clientY: number; theme: Theme }) => void;
  move: (clientX: number, clientY: number) => void;
  setTarget: (targetLabel: string | null) => void;
  hide: () => void;
  destroy: () => void;
};

export function createExplorerDragPreview(): ExplorerDragPreviewController {
  let emptyDragImage: HTMLElement | null = null;
  let pillEl: HTMLDivElement | null = null;
  let iconHostEl: HTMLSpanElement | null = null;
  let nameEl: HTMLSpanElement | null = null;
  let extEl: HTMLSpanElement | null = null;
  let targetEl: HTMLSpanElement | null = null;

  let visible = false;
  let lastTarget: string | null = null;
  let pendingX = 0;
  let pendingY = 0;
  let rafId: number | null = null;
  let cachedWidth = 180;
  let cachedHeight = 32;

  const getEmptyDragImage = (): HTMLElement => {
    if (!emptyDragImage) {
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      emptyDragImage = canvas;
    }
    return emptyDragImage;
  };

  const ensurePill = (): HTMLDivElement => {
    if (pillEl) return pillEl;
    const el = document.createElement('div');
    el.setAttribute('data-explorer-drag-preview', '1');
    el.setAttribute('aria-hidden', 'true');
    Object.assign(el.style, {
      position: 'fixed',
      top: '0px',
      left: '0px',
      pointerEvents: 'none',
      zIndex: '9999',
      willChange: 'transform',
      display: 'none',
      alignItems: 'center',
      gap: '6px',
      maxWidth: '300px',
      padding: '5px 10px',
      borderRadius: '8px',
      borderWidth: '1px',
      borderStyle: 'solid',
      fontSize: '13px',
      fontWeight: '500',
      lineHeight: '18px',
      fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      whiteSpace: 'nowrap',
      userSelect: 'none',
    });

    const iconHost = document.createElement('span');
    Object.assign(iconHost.style, {
      display: 'inline-flex',
      alignItems: 'center',
      flexShrink: '0',
    });

    const titleWrap = document.createElement('span');
    Object.assign(titleWrap.style, {
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      minWidth: '0',
    });

    const name = document.createElement('span');
    const ext = document.createElement('span');
    ext.style.fontSize = '11px';
    titleWrap.appendChild(name);
    titleWrap.appendChild(ext);

    const target = document.createElement('span');
    Object.assign(target.style, {
      display: 'none',
      marginLeft: '4px',
      paddingLeft: '6px',
      borderLeft: '1px solid currentColor',
      fontSize: '11px',
      opacity: '0.85',
      maxWidth: '110px',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      flexShrink: '0',
    });

    el.appendChild(iconHost);
    el.appendChild(titleWrap);
    el.appendChild(target);
    document.body.appendChild(el);

    pillEl = el;
    iconHostEl = iconHost;
    nameEl = name;
    extEl = ext;
    targetEl = target;
    return el;
  };

  const applyTransform = (clientX: number, clientY: number) => {
    if (!pillEl || !visible) return;
    const { x, y } = computeDragPreviewPosition({
      clientX,
      clientY,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      previewWidth: cachedWidth,
      previewHeight: cachedHeight,
    });
    pillEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  };

  const cancelPendingFrame = () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  const show = ({
    node,
    clientX,
    clientY,
    theme,
  }: {
    node: VaultTreeNode;
    clientX: number;
    clientY: number;
    theme: Theme;
  }) => {
    if (typeof document === 'undefined' || !document.body) return;
    const el = ensurePill();
    const ex = theme.explorer ?? buildExplorerColors(theme);
    const dark = isDarkColor(ex.background);
    const label = formatDragPreviewLabel(node);

    el.style.backgroundColor = ex.background;
    el.style.color = ex.text;
    el.style.borderColor = theme.accent;
    el.style.boxShadow = dark
      ? '0 8px 24px rgba(0, 0, 0, 0.45), 0 2px 6px rgba(0, 0, 0, 0.3)'
      : '0 8px 20px rgba(15, 23, 42, 0.16), 0 2px 6px rgba(15, 23, 42, 0.08)';

    if (iconHostEl) {
      iconHostEl.replaceChildren(buildIconSvg(label.isFolder, theme.accent));
    }
    if (nameEl) nameEl.textContent = label.name;
    if (extEl) {
      extEl.textContent = label.extension;
      extEl.style.color = ex.textMuted;
    }
    lastTarget = null;
    if (targetEl) {
      targetEl.style.display = 'none';
      targetEl.textContent = '';
      targetEl.style.color = theme.accent;
      targetEl.style.borderLeftColor = ex.guide;
    }

    visible = true;
    el.style.display = 'inline-flex';
    const rect = el.getBoundingClientRect();
    if (rect.width > 0) cachedWidth = rect.width;
    if (rect.height > 0) cachedHeight = rect.height;
    if (clientX !== 0 || clientY !== 0) {
      applyTransform(clientX, clientY);
    }
  };

  const move = (clientX: number, clientY: number) => {
    if (!visible) return;
    if (clientX === 0 && clientY === 0) return;
    pendingX = clientX;
    pendingY = clientY;
    if (rafId !== null) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      applyTransform(pendingX, pendingY);
    });
  };

  const setTarget = (targetLabel: string | null) => {
    if (!visible || !targetEl || targetLabel === lastTarget) return;
    lastTarget = targetLabel;
    if (!targetLabel) {
      targetEl.style.display = 'none';
      targetEl.textContent = '';
    } else {
      targetEl.textContent = `→ ${targetLabel}`;
      targetEl.style.display = 'inline';
    }
    if (pillEl) {
      const rect = pillEl.getBoundingClientRect();
      if (rect.width > 0) cachedWidth = rect.width;
    }
  };

  const hide = () => {
    cancelPendingFrame();
    visible = false;
    lastTarget = null;
    if (pillEl) {
      pillEl.style.display = 'none';
    }
  };

  const destroy = () => {
    hide();
    if (pillEl && pillEl.parentNode) {
      pillEl.parentNode.removeChild(pillEl);
    }
    pillEl = null;
    iconHostEl = null;
    nameEl = null;
    extEl = null;
    targetEl = null;
    emptyDragImage = null;
  };

  return { getEmptyDragImage, show, move, setTarget, hide, destroy };
}
