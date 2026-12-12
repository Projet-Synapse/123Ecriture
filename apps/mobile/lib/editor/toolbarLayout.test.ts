import { describe, expect, it } from 'vitest';

import {
  DEFAULT_NOTES_TOOLBAR_GROUPS,
  DEFAULT_PLACED_TOOLBAR_IDS,
  NOTES_TOOLBAR_ACTION_IDS,
  PINNABLE_ONLY_TOOLBAR_IDS,
  normalizeNotesToolbarGroups,
  type NotesToolbarGroup,
} from './notesToolbarActions';
import { buildNotesToolbarItems, notesToolbarReserve } from './toolbarItems';
import {
  addGroup,
  dropMarker,
  groupDisplayLabel,
  moveButton,
  moveGroup,
  removeGroup,
  renameGroup,
  resetGroups,
  resolveButtonDrop,
  resolveGroupDrop,
  setGroupCollapsible,
  shiftGroup,
  type ContainerLayout,
  type Rect,
} from './toolbarLayout';

const defaults = () => resetGroups();
const ids = (groups: NotesToolbarGroup[]) => groups.map((group) => group.id);
const buttonsOf = (groups: NotesToolbarGroup[], id: string) => groups.find((group) => group.id === id)?.buttons;
const placed = (groups: NotesToolbarGroup[]) => groups.flatMap((group) => group.buttons);
// Réserve SANS les boutons « Insérer… » épinglables (toujours hors barre par défaut).
const reserveOf = (groups: NotesToolbarGroup[]) => notesToolbarReserve(groups).filter((id) => !PINNABLE_ONLY_TOOLBAR_IDS.has(id));

describe('moveButton', () => {
  it('réordonne dans le même groupe (index après retrait)', () => {
    const next = moveButton(defaults(), 'bold', {
      groupId: 'mise-en-forme',
      index: 0,
    });
    expect(buttonsOf(next, 'mise-en-forme')?.slice(0, 3)).toEqual(['bold', 'undo', 'redo']);
    // vers la fin
    const last = moveButton(defaults(), 'undo', {
      groupId: 'mise-en-forme',
      index: 99,
    });
    expect(buttonsOf(last, 'mise-en-forme')?.at(-1)).toBe('undo');
    expect(buttonsOf(last, 'mise-en-forme')).toHaveLength(8);
  });

  it('déplace entre groupes sans dupliquer ni perdre', () => {
    const next = moveButton(defaults(), 'table', {
      groupId: 'listes-liens',
      index: 1,
    });
    expect(buttonsOf(next, 'listes-liens')).toEqual(['bullet', 'table', 'numbered', 'link']);
    expect(buttonsOf(next, 'divers')).toEqual(['slash', 'attach', 'template', 'lint']);
    expect(placed(next).sort()).toEqual([...DEFAULT_PLACED_TOOLBAR_IDS].sort());
  });

  it('masque un bouton (groupId null) : il apparaît dans la réserve, plus dans la barre', () => {
    const next = moveButton(defaults(), 'italic', { groupId: null, index: 0 });
    expect(placed(next)).not.toContain('italic');
    expect(reserveOf(next)).toEqual(['italic']);
    const leaves = buildNotesToolbarItems(next).flatMap((item) => item.cluster ?? item.subItems ?? []);
    expect(leaves.some((leaf) => leaf.id === 'italic')).toBe(false);
  });

  it('démasque : depuis la réserve vers un groupe, à la position voulue', () => {
    const hidden = moveButton(defaults(), 'italic', {
      groupId: null,
      index: 0,
    });
    const back = moveButton(hidden, 'italic', { groupId: 'divers', index: 0 });
    expect(buttonsOf(back, 'divers')?.[0]).toBe('italic');
    expect(reserveOf(back)).toEqual([]);
  });

  it('cible ou bouton inconnu : rien ne change (copie)', () => {
    const base = defaults();
    expect(moveButton(base, 'bold', { groupId: 'nope', index: 0 })).toEqual(base);
    expect(moveButton(base, 'fantome', { groupId: 'divers', index: 0 })).toEqual(base);
    expect(moveButton(base, 'bold', { groupId: 'divers', index: 0 })).not.toBe(base);
  });

  it('ne mute ni les groupes passés ni les défauts', () => {
    const before = JSON.stringify(DEFAULT_NOTES_TOOLBAR_GROUPS);
    const base = defaults();
    moveButton(base, 'bold', { groupId: 'divers', index: 0 });
    moveGroup(base, 'divers', 0);
    expect(JSON.stringify(DEFAULT_NOTES_TOOLBAR_GROUPS)).toBe(before);
    expect(JSON.stringify(base)).toBe(before);
  });
});

describe('groupes', () => {
  it('moveGroup / shiftGroup : l’ordre des groupes change, et la barre le suit', () => {
    const moved = moveGroup(defaults(), 'alignement', 0);
    expect(ids(moved)).toEqual(['alignement', 'titres', 'mise-en-forme', 'listes-liens', 'divers']);
    const bar = buildNotesToolbarItems(moved).filter((item) => !item.divider);
    expect(bar.map((item) => item.id)).toEqual(ids(moved).map((id) => `group-${id}`));
    expect(ids(shiftGroup(defaults(), 'titres', 1)).slice(0, 2)).toEqual(['mise-en-forme', 'titres']);
    expect(ids(shiftGroup(defaults(), 'titres', -1))).toEqual(ids(defaults())); // déjà premier
    expect(ids(shiftGroup(defaults(), 'alignement', 1))).toEqual(ids(defaults())); // déjà dernier
  });

  it('addGroup : id et nom uniques, vide, ouvert, à la fin', () => {
    let groups = addGroup(defaults());
    groups = addGroup(groups);
    expect(groups.at(-2)).toMatchObject({
      label: 'Groupe 6',
      collapsible: false,
      buttons: [],
    });
    expect(groups.at(-1)?.label).toBe('Groupe 7');
    expect(new Set(ids(groups)).size).toBe(groups.length);
    // collision avec un nom/id existant
    const withClash = addGroup([{ id: 'groupe-2', label: 'Groupe 2', collapsible: false, buttons: [] }]);
    expect(ids(withClash)).toEqual(['groupe-2', 'groupe-3']);
  });

  it('removeGroup : les boutons du groupe deviennent masqués, rien n’est perdu', () => {
    const next = removeGroup(defaults(), 'divers');
    expect(ids(next)).not.toContain('divers');
    expect(reserveOf(next)).toEqual(['table', 'attach', 'template', 'lint', 'slash']);
  });

  it('renameGroup / setGroupCollapsible ne touchent que le groupe visé', () => {
    const next = setGroupCollapsible(renameGroup(defaults(), 'divers', 'Outils'), 'divers', true);
    expect(next.find((group) => group.id === 'divers')).toMatchObject({
      label: 'Outils',
      collapsible: true,
    });
    expect(next.find((group) => group.id === 'titres')).toEqual(defaults()[0]);
  });

  it('un nom vide donne un libellé de repli, dans la barre aussi', () => {
    expect(groupDisplayLabel({ label: '   ' })).toBe('Groupe');
    const bar = buildNotesToolbarItems(setGroupCollapsible(renameGroup(defaults(), 'titres', ' '), 'titres', true));
    expect(bar[0].label).toBe('Groupe');
  });

  it('resetGroups : défauts, copie indépendante', () => {
    const reset = resetGroups();
    expect(reset).toEqual(DEFAULT_NOTES_TOOLBAR_GROUPS);
    reset[0].buttons.pop();
    expect(DEFAULT_NOTES_TOOLBAR_GROUPS[0].buttons).toHaveLength(6);
  });
});

describe('config → barre : une seule source de vérité', () => {
  // Suite de gestes quelconques : à chaque étape la barre rend exactement
  // l'ordre des groupes et des boutons de la config, les masqués en sont
  // absents, et la config survit à la normalisation du chargement.
  it('après n’importe quelle réorganisation, la barre = la config (ordre, mode, masqués)', () => {
    let groups = defaults();
    const steps: ((g: NotesToolbarGroup[]) => NotesToolbarGroup[])[] = [
      (g) => moveButton(g, 'bold', { groupId: 'divers', index: 1 }),
      (g) => moveGroup(g, 'alignement', 1),
      (g) => setGroupCollapsible(g, 'mise-en-forme', true),
      (g) => moveButton(g, 'h3', { groupId: null, index: 0 }),
      (g) => addGroup(g),
      (g) => moveButton(g, 'lint', { groupId: 'groupe-6', index: 0 }),
      (g) => removeGroup(g, 'listes-liens'),
      (g) => renameGroup(g, 'titres', 'Mes titres'),
    ];
    for (const step of steps) {
      groups = step(groups);
      const bar = buildNotesToolbarItems(groups);
      const nonEmpty = groups.filter((group) => group.buttons.length > 0);
      expect(bar.filter((item) => !item.divider).map((item) => item.id)).toEqual(nonEmpty.map((g) => `group-${g.id}`));
      bar
        .filter((item) => !item.divider)
        .forEach((item, i) => {
          const group = nonEmpty[i];
          const leaves = (item.subItems ?? item.cluster ?? []).map((leaf) => leaf.id);
          expect(leaves).toEqual(group.buttons);
          expect(Boolean(item.subItems)).toBe(group.collapsible);
          expect(item.label).toBe(groupDisplayLabel(group));
        });
      // la config enregistrée revient identique au rechargement
      expect(normalizeNotesToolbarGroups(groups, NOTES_TOOLBAR_ACTION_IDS)).toEqual(groups);
      // visibles ∪ masqués = tous les boutons, sans doublon
      expect([...placed(groups), ...notesToolbarReserve(groups)].sort()).toEqual([...NOTES_TOOLBAR_ACTION_IDS].sort());
    }
  });
});

const rect = (x: number, y: number, width: number, height: number): Rect => ({
  x,
  y,
  width,
  height,
});

describe('resolveButtonDrop', () => {
  // Groupe « g » : trois boutons de 40×40 sur une rangée (x 0, 44, 88), y 100.
  const row = (id: string, x: number, y: number) => ({
    id,
    rect: rect(x, y, 40, 40),
  });
  const containers: ContainerLayout[] = [
    {
      groupId: 'g',
      rect: rect(0, 90, 300, 60),
      buttons: [row('a', 0, 100), row('b', 44, 100), row('c', 88, 100)],
    },
    {
      groupId: 'h',
      rect: rect(0, 200, 300, 60),
      buttons: [row('d', 0, 210), row('e', 44, 210)],
    },
    { groupId: null, rect: rect(0, 300, 300, 60), buttons: [] },
  ];

  it('moitié gauche d’un bouton = avant lui ; moitié droite = après', () => {
    expect(resolveButtonDrop({ x: 50, y: 120 }, containers, 'zz')).toEqual({
      groupId: 'g',
      index: 1,
    });
    expect(resolveButtonDrop({ x: 70, y: 120 }, containers, 'zz')).toEqual({
      groupId: 'g',
      index: 2,
    });
    expect(resolveButtonDrop({ x: 200, y: 120 }, containers, 'zz')).toEqual({
      groupId: 'g',
      index: 3,
    });
    expect(resolveButtonDrop({ x: 2, y: 120 }, containers, 'zz')).toEqual({
      groupId: 'g',
      index: 0,
    });
  });

  it('ignore le bouton déplacé (index après retrait)', () => {
    // on tient « a » et on le lâche juste après « b » : b devient premier, a index 1
    expect(resolveButtonDrop({ x: 70, y: 120 }, containers, 'a')).toEqual({
      groupId: 'g',
      index: 1,
    });
    // lâché sur lui-même : il garde sa place (index 0)
    expect(resolveButtonDrop({ x: 10, y: 120 }, containers, 'a')).toEqual({
      groupId: 'g',
      index: 0,
    });
  });

  it('autre groupe, zone masquée, marge de tolérance, vide = annulé', () => {
    expect(resolveButtonDrop({ x: 80, y: 230 }, containers, 'a')).toEqual({
      groupId: 'h',
      index: 2,
    });
    expect(resolveButtonDrop({ x: 150, y: 330 }, containers, 'a')).toEqual({
      groupId: null,
      index: 0,
    });
    // juste sous le groupe g, dans la marge (plus près de g que de h) → g
    expect(resolveButtonDrop({ x: 10, y: 150 + 10 }, containers, 'zz')?.groupId).toBe('g');
    // trop loin de tout conteneur : dépôt annulé
    expect(resolveButtonDrop({ x: 900, y: 900 }, containers, 'a')).toBeNull();
    expect(resolveButtonDrop({ x: 0, y: 0 }, [], 'a')).toBeNull();
  });

  it('boutons sur plusieurs rangées : la rangée du dessous compte comme « après »', () => {
    const wrapped: ContainerLayout[] = [
      {
        groupId: 'w',
        rect: rect(0, 0, 100, 100),
        buttons: [row('a', 0, 0), row('b', 44, 0), row('c', 0, 44), row('d', 44, 44)],
      },
    ];
    expect(resolveButtonDrop({ x: 90, y: 20 }, wrapped, 'zz')).toEqual({
      groupId: 'w',
      index: 2,
    }); // fin de rangée 1
    expect(resolveButtonDrop({ x: 10, y: 60 }, wrapped, 'zz')).toEqual({
      groupId: 'w',
      index: 2,
    });
    expect(resolveButtonDrop({ x: 90, y: 60 }, wrapped, 'zz')).toEqual({
      groupId: 'w',
      index: 4,
    });
  });

  it('un groupe vide accepte un dépôt à l’index 0', () => {
    const empty: ContainerLayout[] = [{ groupId: 'v', rect: rect(0, 0, 200, 50), buttons: [] }];
    expect(resolveButtonDrop({ x: 100, y: 25 }, empty, 'a')).toEqual({
      groupId: 'v',
      index: 0,
    });
  });

  it('résultat appliqué par moveButton : le bouton atterrit où l’indicateur le montrait', () => {
    const groups = defaults();
    const target = resolveButtonDrop(
      { x: 70, y: 120 },
      [
        {
          groupId: 'mise-en-forme',
          rect: rect(0, 90, 300, 60),
          buttons: groups[1].buttons.map((id, i) => ({
            id,
            rect: rect(i * 44, 100, 40, 40),
          })),
        },
      ],
      'bold',
    );
    expect(target).not.toBeNull();
    const next = moveButton(groups, 'bold', target!);
    expect(buttonsOf(next, 'mise-en-forme')?.indexOf('bold')).toBe(target!.index);
  });
});

describe('resolveGroupDrop', () => {
  const groups = [
    { id: 'a', rect: rect(0, 0, 300, 100) },
    { id: 'b', rect: rect(0, 110, 300, 100) },
    { id: 'c', rect: rect(0, 220, 300, 100) },
  ];
  it('compte les autres groupes dont le centre est au-dessus', () => {
    expect(resolveGroupDrop({ x: 10, y: 10 }, groups, 'c')).toBe(0);
    expect(resolveGroupDrop({ x: 10, y: 100 }, groups, 'c')).toBe(1);
    expect(resolveGroupDrop({ x: 10, y: 500 }, groups, 'a')).toBe(2);
  });
  it('le groupe tenu ne se compte pas lui-même', () => {
    expect(resolveGroupDrop({ x: 10, y: 400 }, groups, 'b')).toBe(2);
    expect(ids(moveGroup(defaults(), 'titres', resolveGroupDrop({ x: 0, y: 9999 }, [], 'titres')))).toEqual([
      'titres',
      'mise-en-forme',
      'listes-liens',
      'divers',
      'alignement',
    ]);
  });
});

describe('appendOnly et dropMarker', () => {
  it('groupe replié (appendOnly) : tout dépôt va en fin de groupe', () => {
    const folded: ContainerLayout[] = [
      {
        groupId: 'titres',
        rect: rect(0, 0, 100, 40),
        buttons: [{ id: 'h1', rect: rect(0, 0, 40, 40) }],
        appendOnly: true,
      },
    ];
    expect(resolveButtonDrop({ x: 5, y: 5 }, folded, 'bold')).toEqual({
      groupId: 'titres',
      index: 1,
    });
    expect(resolveButtonDrop({ x: 5, y: 5 }, folded, 'h1')).toEqual({
      groupId: 'titres',
      index: 0,
    });
  });

  it('dropMarker : avant le bouton visé, après le dernier, rien pour vide/masqués', () => {
    const groups = defaults();
    expect(dropMarker(groups, 'table', { groupId: 'listes-liens', index: 1 })).toEqual({
      buttonId: 'numbered',
      side: 'before',
    });
    expect(dropMarker(groups, 'table', { groupId: 'listes-liens', index: 3 })).toEqual({
      buttonId: 'link',
      side: 'after',
    });
    // le bouton tenu est ignoré : bold tenu, index 0 → avant undo
    expect(dropMarker(groups, 'bold', { groupId: 'mise-en-forme', index: 2 })).toEqual({
      buttonId: 'italic',
      side: 'before',
    });
    expect(dropMarker(groups, 'bold', { groupId: null, index: 0 })).toBeNull();
    expect(dropMarker(addGroup(groups), 'bold', { groupId: 'groupe-6', index: 0 })).toBeNull();
    expect(dropMarker(groups, 'bold', null)).toBeNull();
  });
});
