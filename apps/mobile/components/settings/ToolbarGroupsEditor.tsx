import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle } from 'react-native';

import type { NotesToolbarGroup, ToolbarActionId } from '../../lib/editor/notesToolbarActions';
import { buildNotesToolbarItems, notesToolbarReserve, NOTES_TOOLBAR_CATALOG } from '../../lib/editor/toolbarItems';
import {
  addGroup,
  dropMarker,
  moveButton,
  moveGroup,
  removeGroup,
  renameGroup,
  resetGroups,
  resolveButtonDrop,
  resolveGroupDrop,
  setGroupCollapsible,
  shiftGroup,
  type ButtonDestination,
  type ContainerLayout,
  type Point,
  type Rect,
} from '../../lib/editor/toolbarLayout';
import type { Theme } from '../../theme';
import { EditorToolbar } from '../editors/EditorToolbar';
import { ToolbarButtonFace } from '../editors/ToolbarButtonFace';
import { ToolbarDragSource } from './ToolbarDragSource';

// ✒️ 123ECRITURE — components/settings/ToolbarGroupsEditor.tsx — Paramètres : la barre d'outils Notes en aperçu fidèle
//////////////////////////////////////////////////////////////////////////////
//
// Édition des GROUPES de la barre d'outils Notes. Ce qu'on voit ici est ce
// qu'on a dans l'éditeur : les boutons sont rendus par le MÊME composant
// (ToolbarButtonFace) avec les mêmes glyphes (G, I, </>, ❝, ↩…) ; un groupe
// « ouvert » montre ses boutons en ligne, un groupe « dépliant » montre son
// bouton de menu (Titres ▾) qu'on peut ouvrir. En tête, la VRAIE barre de
// l'éditeur (EditorToolbar) en aperçu direct des mêmes groupes.
//
// Invariants du fichier :
//   • La configuration (preferences.notesToolbarGroups) est la seule source
//     de vérité : chaque geste appelle onChange(nouveaux groupes), appliqué
//     tout de suite à l'éditeur (aucun état de config local ici).
//   • Toute la logique (déplacer, renommer, créer, supprimer, réinitialiser,
//     où tombe un dépôt) est dans lib/editor/toolbarLayout.ts, testée.
//   • Glisser-déposer : ToolbarDragSource (PanResponder) — souris sur PC,
//     appui long + glisser sur téléphone. Dépôts : bouton → position d'un
//     groupe, vers un autre groupe, vers/depuis « Boutons masqués » ; groupe
//     → nouvelle position (poignée ⠿).
//   • Repli accessible sans glisser : toucher un bouton le « saisit », puis
//     toucher un autre bouton (placé avant lui), « Déposer en fin de groupe »
//     ou « Masquer » ; ▲ ▼ déplacent un groupe d'un cran.
//   • L'état ouvert/replié des groupes dépliants dans CET écran n'est qu'un
//     confort d'édition (replié = on voit le bouton de menu seul) ; il n'est
//     pas enregistré. Par défaut tout est déployé pour pouvoir glisser.
//
// SOMMAIRE :
//   1. Props et état
//   2. Mesure des zones et gestes de glisser-déposer
//   3. Rendu (aperçu, groupes, masqués, actions)
//   4. Styles
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Props et état ///////////////////////////////////////////////////

type Props = {
  groups: NotesToolbarGroup[];
  // Nom lisible de chaque bouton (ex. « Gras »), pour l'accessibilité.
  descriptions: Record<string, string>;
  onChange: (groups: NotesToolbarGroup[]) => void;
  theme: Theme;
};

type Drag = { kind: 'button'; id: string } | { kind: 'group'; id: string };
type Hover = { kind: 'button'; destination: ButtonDestination } | { kind: 'group'; index: number } | null;
type Snapshot = {
  containers: ContainerLayout[];
  groupRects: { id: string; rect: Rect }[];
};

const isWeb = Platform.OS === 'web';
// `cursor` / `userSelect` n'existent que sur le web (react-native-web).
const webOnly = (style: Record<string, string>): StyleProp<ViewStyle> => (isWeb ? (style as ViewStyle) : undefined);

const GLYPH_BY_ID = Object.fromEntries(NOTES_TOOLBAR_CATALOG.map((entry) => [entry.id, entry.glyph])) as Record<
  string,
  string
>;

function measureRect(node: View | null | undefined): Promise<Rect | null> {
  return new Promise((resolve) => {
    if (!node || typeof node.measure !== 'function') {
      resolve(null);
      return;
    }
    node.measure((_x, _y, width, height, pageX, pageY) => resolve({ x: pageX, y: pageY, width, height }));
  });
}

export function ToolbarGroupsEditor({ groups, descriptions, onChange, theme }: Props) {
  const compact = !isWeb;
  const [drag, setDrag] = useState<Drag | null>(null);
  const [hover, setHover] = useState<Hover>(null);
  const [picked, setPicked] = useState<string | null>(null); // repli sans glisser
  const [folded, setFolded] = useState<Record<string, boolean>>({}); // groupes dépliants repliés (confort)
  const [confirmReset, setConfirmReset] = useState(false);

  // Les gestes (callbacks du PanResponder) lisent toujours les groupes à jour.
  const groupsRef = useRef(groups);
  useEffect(() => {
    groupsRef.current = groups;
  });
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  // Vues mesurées au début d'un glissé. Objet stable (useState) rempli par
  // des refs-callbacks : jamais lu pendant le rendu.
  const [views] = useState(() => ({
    groups: new Map<string, View>(),
    bodies: new Map<string, View>(),
    buttons: new Map<string, View>(),
    hidden: new Map<string, View>(),
  }));
  const snapshot = useRef<Snapshot | null>(null);
  const lastHover = useRef('');

  const name = (id: string) => descriptions[id] ?? id;
  const glyph = (id: string) => GLYPH_BY_ID[id] ?? id;
  const hidden = notesToolbarReserve(groups);

  const register = (map: Map<string, View>, key: string) => (node: View | null) => {
    if (node) map.set(key, node);
    else map.delete(key);
  };

  //////// 2. Mesure des zones et gestes de glisser-déposer ///////////////////

  const takeSnapshot = useCallback(async () => {
    snapshot.current = null;
    const current = groupsRef.current;
    const containers: ContainerLayout[] = [];
    const groupRects: { id: string; rect: Rect }[] = [];
    const buttonRect = async (id: string) => {
      const rect = await measureRect(views.buttons.get(id));
      return rect ? { id, rect } : null;
    };
    for (const group of current) {
      const [groupRect, bodyRect] = await Promise.all([
        measureRect(views.groups.get(group.id)),
        measureRect(views.bodies.get(group.id)),
      ]);
      if (groupRect) groupRects.push({ id: group.id, rect: groupRect });
      if (!bodyRect) continue;
      const appendOnly = group.collapsible && folded[group.id] === true;
      const measured = (await Promise.all(group.buttons.map(buttonRect))).filter(
        (entry): entry is { id: string; rect: Rect } => entry !== null,
      );
      containers.push({
        groupId: group.id,
        rect: bodyRect,
        // Groupe replié : ses boutons ne sont pas affichés (donc pas
        // mesurés) ; on déclare quand même les ids pour que « fin de
        // groupe » compte tous les boutons.
        buttons: appendOnly ? group.buttons.map((id) => ({ id, rect: bodyRect })) : measured,
        appendOnly,
      });
    }
    const hiddenRect = await measureRect(views.hidden.get('masques'));
    if (hiddenRect) containers.push({ groupId: null, rect: hiddenRect, buttons: [] });
    snapshot.current = { containers, groupRects };
  }, [folded, views]);

  const updateHover = useCallback((current: Drag, point: Point) => {
    const shot = snapshot.current;
    if (!shot) return null;
    const next: Hover =
      current.kind === 'button'
        ? (() => {
            const destination = resolveButtonDrop(point, shot.containers, current.id);
            return destination ? { kind: 'button', destination } : null;
          })()
        : {
            kind: 'group',
            index: resolveGroupDrop(point, shot.groupRects, current.id),
          };
    const key = JSON.stringify(next);
    if (key !== lastHover.current) {
      lastHover.current = key;
      setHover(next);
    }
    return next;
  }, []);

  const startDrag = useCallback(
    (next: Drag) => (point: Point) => {
      setPicked(null);
      setDrag(next);
      lastHover.current = '';
      setHover(null);
      void takeSnapshot().then(() => updateHover(next, point));
    },
    [takeSnapshot, updateHover],
  );

  const moveDrag = useCallback(
    (current: Drag) => (point: Point) => {
      updateHover(current, point);
    },
    [updateHover],
  );

  const endDrag = useCallback(
    (current: Drag) => (point: Point, cancelled: boolean) => {
      const target = cancelled ? null : updateHover(current, point);
      setDrag(null);
      setHover(null);
      lastHover.current = '';
      snapshot.current = null;
      if (!target) return;
      const latest = groupsRef.current;
      if (target.kind === 'button') onChangeRef.current(moveButton(latest, current.id, target.destination));
      else onChangeRef.current(moveGroup(latest, current.id, target.index));
    },
    [updateHover],
  );

  // Repli sans glisser : toucher un bouton le saisit ; toucher un AUTRE
  // bouton le place juste avant lui.
  const tapButton = (id: string) => {
    if (picked === null) {
      setPicked(id);
      return;
    }
    if (picked === id) {
      setPicked(null);
      return;
    }
    const target = groups.find((group) => group.buttons.includes(id as ToolbarActionId));
    if (target) {
      const others = target.buttons.filter((button) => button !== picked);
      onChange(
        moveButton(groups, picked, {
          groupId: target.id,
          index: others.indexOf(id as ToolbarActionId),
        }),
      );
    } else {
      onChange(moveButton(groups, picked, { groupId: null, index: 0 })); // sur un bouton masqué : masquer
    }
    setPicked(null);
  };

  const placePicked = (destination: ButtonDestination) => {
    if (picked === null) return;
    onChange(moveButton(groups, picked, destination));
    setPicked(null);
  };

  //////// 3. Rendu (aperçu, groupes, masqués, actions) ////////////////////////

  const dropHover = drag?.kind === 'button' && hover?.kind === 'button' ? hover.destination : null;
  const marker = drag?.kind === 'button' ? dropMarker(groups, drag.id, dropHover) : null;
  const groupDropIndex = drag?.kind === 'group' && hover?.kind === 'group' ? hover.index : null;

  const renderFace = (id: string) => {
    const isDragged = drag?.kind === 'button' && drag.id === id;
    const isPicked = picked === id;
    return (
      <View
        key={id}
        ref={register(views.buttons, id)}
        style={[styles.faceWrap, isDragged && styles.dragged, webOnly({ cursor: 'grab', userSelect: 'none' })]}
      >
        <ToolbarDragSource
          mode="item"
          onStart={startDrag({ kind: 'button', id })}
          onMove={moveDrag({ kind: 'button', id })}
          onEnd={endDrag({ kind: 'button', id })}
          onTap={() => tapButton(id)}
        >
          {(arm) => (
            <ToolbarButtonFace
              label={glyph(id)}
              theme={theme}
              compact={compact}
              accessibilityLabel={`${name(id)}${isPicked ? ' (saisi)' : ''}`}
              style={
                isPicked
                  ? {
                      borderWidth: 1,
                      borderColor: theme.accent,
                      backgroundColor: `${theme.accent}33`,
                    }
                  : undefined
              }
              onPress={() => tapButton(id)}
              delayLongPress={350}
              onLongPress={arm.onLongPress}
              onPressOut={arm.onPressOut}
            />
          )}
        </ToolbarDragSource>
        {marker?.buttonId === id && (
          <View
            pointerEvents="none"
            style={[
              styles.marker,
              marker.side === 'before' ? styles.markerBefore : styles.markerAfter,
              { backgroundColor: theme.accent },
            ]}
          />
        )}
      </View>
    );
  };

  const isFolded = (group: NotesToolbarGroup) => group.collapsible && folded[group.id] === true;

  const renderGroup = (group: NotesToolbarGroup, index: number) => {
    const isGroupDragged = drag?.kind === 'group' && drag.id === group.id;
    const isDropTarget = dropHover?.groupId === group.id;
    const groupDragId: Drag = { kind: 'group', id: group.id };
    const showTopBar =
      groupDropIndex !== null && !isGroupDragged && groupBarBefore(groups, drag, groupDropIndex) === group.id;
    return (
      <View
        key={group.id}
        ref={register(views.groups, group.id)}
        style={[
          styles.groupCard,
          {
            borderColor: isDropTarget ? theme.accent : theme.border,
            backgroundColor: theme.background,
          },
          isGroupDragged && styles.dragged,
        ]}
      >
        {showTopBar && (
          <View pointerEvents="none" style={[styles.groupBar, styles.groupBarTop, { backgroundColor: theme.accent }]} />
        )}
        <View style={styles.groupHeader}>
          <ToolbarDragSource
            mode="handle"
            onStart={startDrag(groupDragId)}
            onMove={moveDrag(groupDragId)}
            onEnd={endDrag(groupDragId)}
          >
            {() => (
              <View
                accessibilityLabel={`Déplacer le groupe ${group.label} (glisser)`}
                style={[styles.grip, webOnly({ cursor: 'grab', userSelect: 'none' })]}
              >
                <Text style={{ color: theme.textMuted, fontSize: 18 }}>⠿</Text>
              </View>
            )}
          </ToolbarDragSource>
          <TextInput
            value={group.label}
            onChangeText={(text) => onChange(renameGroup(groups, group.id, text))}
            accessibilityLabel="Nom du groupe"
            placeholder="Nom du groupe"
            placeholderTextColor={theme.textMuted}
            style={[styles.groupName, { color: theme.text, borderColor: theme.border }]}
          />
          <Pressable
            accessibilityRole="button"
            onPress={() => onChange(setGroupCollapsible(groups, group.id, !group.collapsible))}
            style={[
              styles.groupToggle,
              { borderColor: theme.border },
              group.collapsible && { backgroundColor: theme.accent },
            ]}
            accessibilityLabel={
              group.collapsible
                ? 'Groupe dépliant (appuyer pour l’ouvrir en ligne)'
                : 'Groupe ouvert (appuyer pour le rendre dépliant)'
            }
          >
            <Text
              style={{
                color: group.collapsible ? '#fff' : theme.text,
                fontSize: 11,
              }}
            >
              {group.collapsible ? 'dépliant ▾' : 'ouvert'}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => onChange(shiftGroup(groups, group.id, -1))}
            disabled={index === 0}
            accessibilityLabel="Monter le groupe"
            style={[styles.iconButton, index === 0 && styles.disabled]}
          >
            <Text style={{ color: theme.text }}>▲</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => onChange(shiftGroup(groups, group.id, 1))}
            disabled={index === groups.length - 1}
            accessibilityLabel="Descendre le groupe"
            style={[styles.iconButton, index === groups.length - 1 && styles.disabled]}
          >
            <Text style={{ color: theme.text }}>▼</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => onChange(removeGroup(groups, group.id))}
            accessibilityLabel="Supprimer le groupe (ses boutons passent dans les masqués)"
            style={styles.iconButton}
          >
            <Text style={{ color: theme.danger }}>✕</Text>
          </Pressable>
        </View>

        {/* Aperçu du groupe tel qu'il est dans la barre de l'éditeur. */}
        <View style={styles.groupPreview}>
          {group.collapsible && (
            <ToolbarButtonFace
              label={group.label.trim() || 'Groupe'}
              theme={theme}
              compact={compact}
              caret={isFolded(group) ? 'closed' : 'open'}
              active={!isFolded(group)}
              onPress={() =>
                setFolded((current) => ({
                  ...current,
                  [group.id]: !isFolded(group),
                }))
              }
              accessibilityLabel={`${group.label} : ${isFolded(group) ? 'déplier' : 'replier'} l’aperçu`}
            />
          )}
          <View
            ref={register(views.bodies, group.id)}
            style={[
              styles.groupBody,
              group.collapsible && {
                borderLeftWidth: 2,
                borderLeftColor: theme.border,
                paddingLeft: 8,
              },
              isFolded(group) && styles.foldedBody,
            ]}
          >
            {!isFolded(group) && group.buttons.map(renderFace)}
            {!isFolded(group) && group.buttons.length === 0 && (
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>Groupe vide — glisse des boutons ici.</Text>
            )}
          </View>
        </View>

        {picked !== null && !group.buttons.includes(picked as ToolbarActionId) && (
          <Pressable
            onPress={() => placePicked({ groupId: group.id, index: group.buttons.length })}
            accessibilityLabel={`Déposer ${name(picked)} en fin de ${group.label}`}
          >
            <Text style={{ color: theme.accent, fontSize: 12 }}>
              ⤓ Déposer « {name(picked)} » dans {group.label}
            </Text>
          </Pressable>
        )}
        {picked !== null && group.buttons.includes(picked as ToolbarActionId) && group.buttons.at(-1) !== picked && (
          <Pressable
            onPress={() => placePicked({ groupId: group.id, index: group.buttons.length })}
            accessibilityLabel={`Mettre ${name(picked)} en fin de ${group.label}`}
          >
            <Text style={{ color: theme.accent, fontSize: 12 }}>⤓ Mettre « {name(picked)} » en fin de groupe</Text>
          </Pressable>
        )}
      </View>
    );
  };

  const previewItems = buildNotesToolbarItems(groups);
  const hiddenHover = dropHover !== null && dropHover.groupId === null;
  const groupEndBar = groupDropIndex !== null && groupBarBefore(groups, drag, groupDropIndex) === null;

  return (
    <View style={styles.root}>
      <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>Aperçu : la barre de l’éditeur</Text>
      <View style={[styles.previewBox, { borderColor: theme.border, backgroundColor: theme.background }]}>
        {previewItems.length > 0 ? (
          <EditorToolbar items={previewItems} theme={theme} />
        ) : (
          <Text style={{ color: theme.textMuted, fontSize: 12, padding: 10 }}>Aucun bouton dans la barre.</Text>
        )}
      </View>

      <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>Groupes (ordre = ordre dans la barre)</Text>
      {groups.map(renderGroup)}
      {groupEndBar && <View pointerEvents="none" style={[styles.groupBar, { backgroundColor: theme.accent }]} />}

      <View style={styles.actions}>
        <Pressable
          onPress={() => onChange(addGroup(groups))}
          style={[styles.actionButton, { borderColor: theme.border }]}
        >
          <Text style={{ color: theme.accent, fontWeight: '600' }}>+ Nouveau groupe</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            if (!confirmReset) {
              setConfirmReset(true);
              return;
            }
            setConfirmReset(false);
            setPicked(null);
            onChange(resetGroups());
          }}
          onBlur={() => setConfirmReset(false)}
          style={[styles.actionButton, { borderColor: confirmReset ? theme.danger : theme.border }]}
          accessibilityLabel="Réinitialiser la barre d’outils par défaut"
        >
          <Text
            style={{
              color: confirmReset ? theme.danger : theme.textMuted,
              fontWeight: '600',
            }}
          >
            {confirmReset ? 'Confirmer la réinitialisation ?' : 'Réinitialiser par défaut'}
          </Text>
        </Pressable>
      </View>

      <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>Boutons masqués (absents de la barre)</Text>
      <View
        ref={register(views.hidden, 'masques')}
        style={[
          styles.hiddenZone,
          {
            borderColor: hiddenHover ? theme.accent : theme.border,
            backgroundColor: hiddenHover ? `${theme.accent}11` : theme.background,
          },
        ]}
      >
        {hidden.map(renderFace)}
        {hidden.length === 0 && (
          <Text style={{ color: theme.textMuted, fontSize: 12 }}>
            Aucun bouton masqué. Glisse un bouton ici pour le retirer de la barre.
          </Text>
        )}
      </View>
      {picked !== null && !hidden.includes(picked as ToolbarActionId) && (
        <Pressable
          onPress={() => placePicked({ groupId: null, index: 0 })}
          accessibilityLabel={`Masquer ${name(picked)}`}
        >
          <Text style={{ color: theme.accent, fontSize: 12 }}>⤓ Masquer « {name(picked)} »</Text>
        </Pressable>
      )}

      <Text style={{ color: theme.textMuted, fontSize: 12 }}>
        {drag
          ? 'Lâche pour déposer.'
          : picked !== null
            ? `« ${name(picked)} » saisi — touche un autre bouton pour le placer avant lui, ou un lien « Déposer » ; retouche-le pour annuler.`
            : isWeb
              ? 'Glisse un bouton ou la poignée ⠿ d’un groupe pour réorganiser. Un clic saisit un bouton (repli sans glisser).'
              : 'Appui long puis glisse un bouton, ou glisse la poignée ⠿ d’un groupe. Un appui bref saisit un bouton (repli sans glisser).'}
      </Text>
    </View>
  );
}

// Id du groupe DEVANT lequel s'affiche la barre d'insertion d'un groupe
// tenu (null = tout à la fin). `index` est après retrait du groupe tenu.
function groupBarBefore(groups: NotesToolbarGroup[], drag: Drag | null, index: number): string | null {
  const others = groups.filter((group) => !(drag?.kind === 'group' && drag.id === group.id));
  return index < others.length ? others[index].id : null;
}

//////// 4. Styles ///////////////////////////////////////////////////////////

const styles = StyleSheet.create({
  root: { gap: 10 },
  sectionLabel: { fontSize: 12, fontWeight: '600', marginTop: 4 },
  previewBox: {
    borderWidth: 1,
    borderRadius: 10,
    paddingTop: 8,
    overflow: 'hidden',
  },
  groupCard: { borderWidth: 1, borderRadius: 10, padding: 10, gap: 8 },
  groupHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  grip: { paddingHorizontal: 6, paddingVertical: 4 },
  groupName: {
    flex: 1,
    minWidth: 80,
    borderWidth: 1,
    borderRadius: 6,
    paddingVertical: 4,
    paddingHorizontal: 8,
    fontSize: 13,
  },
  groupToggle: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  iconButton: { paddingHorizontal: 6, paddingVertical: 4 },
  disabled: { opacity: 0.3 },
  groupPreview: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    gap: 8,
  },
  groupBody: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    minHeight: 36,
  },
  foldedBody: { minHeight: 0 },
  faceWrap: { position: 'relative' },
  dragged: { opacity: 0.35 },
  marker: {
    position: 'absolute',
    top: 2,
    bottom: 2,
    width: 3,
    borderRadius: 2,
  },
  markerBefore: { left: -4 },
  markerAfter: { right: -4 },
  groupBar: { height: 3, borderRadius: 2 },
  groupBarTop: { position: 'absolute', top: -6, left: 0, right: 0 },
  hiddenZone: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: 10,
    padding: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    minHeight: 56,
    alignItems: 'center',
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  actionButton: {
    flexGrow: 1,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
});
