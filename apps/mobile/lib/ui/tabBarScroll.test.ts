import { describe, expect, it } from 'vitest';

import { scrollTargetForTab, tabBarOverflowHints } from './tabBarScroll';

// Largeurs approximatives des 7 onglets actuels (icône + libellé
// 11 px + paddingHorizontal 8, voir AppShell.tsx `navItemNarrow`) :
// Notes, Graphique, Tables, Tâches, Calendrier, Assistant, Paramètres.
const TAB_WIDTHS = [52, 74, 54, 56, 84, 44, 88];

function layoutTabs(widths: number[]) {
  let x = 0;
  return widths.map((width) => {
    const tab = { x, width };
    x += width;
    return tab;
  });
}

describe('scrollTargetForTab', () => {
  it('retourne null quand le viewport est inconnu (avant le premier layout)', () => {
    expect(scrollTargetForTab({ x: 360, width: 88 }, 0, 0)).toBeNull();
  });

  it('retourne null quand l’onglet est déjà entièrement visible', () => {
    expect(scrollTargetForTab({ x: 0, width: 52 }, 0, 360)).toBeNull();
    expect(scrollTargetForTab({ x: 200, width: 80 }, 0, 360)).toBeNull();
  });

  it('sur 360 dp, Paramètres (dernier onglet) dépasse et le scroll le rend visible', () => {
    const tabs = layoutTabs(TAB_WIDTHS);
    const contentWidth = tabs[tabs.length - 1].x + tabs[tabs.length - 1].width;
    expect(contentWidth).toBeGreaterThan(360);
    const settings = tabs[tabs.length - 1];
    const target = scrollTargetForTab(settings, 0, 360);
    expect(target).not.toBeNull();
    expect(settings.x).toBeGreaterThanOrEqual(target!);
    expect(settings.x + settings.width).toBeLessThanOrEqual(target! + 360);
  });

  it('sur 320 dp (plus étroit), Paramètres et Assistant restent atteignables', () => {
    const tabs = layoutTabs(TAB_WIDTHS);
    const settings = tabs[tabs.length - 1];
    const assistant = tabs[tabs.length - 2];
    const settingsTarget = scrollTargetForTab(settings, 0, 320);
    const aiTarget = scrollTargetForTab(assistant, 0, 320);
    expect(settingsTarget).not.toBeNull();
    expect(aiTarget).not.toBeNull();
    expect(settings.x + settings.width).toBeLessThanOrEqual(settingsTarget! + 320);
    expect(assistant.x + assistant.width).toBeLessThanOrEqual(aiTarget! + 320);
  });

  it('remonte vers la gauche quand l’onglet est à gauche du viewport', () => {
    expect(scrollTargetForTab({ x: 0, width: 52 }, 200, 360)).toBe(0);
  });

  it('aligne le début de l’onglet s’il est plus large que le viewport', () => {
    expect(scrollTargetForTab({ x: 40, width: 400 }, 0, 320)).toBe(40);
    expect(scrollTargetForTab({ x: 40, width: 400 }, 40, 320)).toBeNull();
  });
});

describe('tabBarOverflowHints', () => {
  const contentWidth = TAB_WIDTHS.reduce((sum, w) => sum + w, 0);

  it('à l’origine, seul le dégradé droit signale qu’il reste des onglets', () => {
    expect(tabBarOverflowHints(contentWidth, 360, 0)).toEqual({ left: false, right: true });
  });

  it('au milieu, les deux dégradés sont visibles', () => {
    expect(tabBarOverflowHints(contentWidth, 360, 40)).toEqual({ left: true, right: true });
  });

  it('au bout, seul le dégradé gauche reste', () => {
    const maxScroll = contentWidth - 360;
    expect(tabBarOverflowHints(contentWidth, 360, maxScroll)).toEqual({ left: true, right: false });
  });

  it('quand tout tient dans le viewport, aucun dégradé', () => {
    expect(tabBarOverflowHints(200, 360, 0)).toEqual({ left: false, right: false });
  });

  it('un écart inférieur à l’epsilon ne laisse pas un dégradé fantôme', () => {
    const maxScroll = contentWidth - 360;
    expect(tabBarOverflowHints(contentWidth, 360, maxScroll - 0.4)).toEqual({ left: true, right: false });
  });
});
