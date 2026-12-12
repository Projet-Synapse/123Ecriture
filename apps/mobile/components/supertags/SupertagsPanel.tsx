import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { useVaultLinkIndex } from '../../lib/linkIndex';
import { errorMessage } from '../../lib/errorMessage';
import { newSupertagId, supertagsStore, useSupertags } from '../../lib/supertags';
import {
  addField,
  createSupertag,
  descendantIds,
  FIELD_TYPE_ICONS,
  FIELD_TYPE_LABELS,
  FIELD_TYPES,
  findSupertag,
  foldTag,
  isInCycle,
  moveField,
  removeField,
  removeSupertag,
  resolveFields,
  chronoFields,
  DATE_LIKE_FIELD_TYPES,
  resolveRole,
  ROLE_LABELS,
  setSupertagRole,
  SUPERTAG_COLORS,
  updateField,
  updateSupertag,
  wouldCreateCycle,
  type Supertag,
  type SupertagField,
  type SupertagFieldType,
  type SupertagsFile,
} from '../../lib/supertags/supertags';
import type { Theme } from '../../theme';
import { DraftTextField } from '../editors/DraftTextField';
import { CoherenceList } from './CoherenceList';
import { FicheMigration } from './FicheMigration';
import { SupertagTable } from './SupertagTable';
import { TemplatesEditor } from './TemplatesEditor';

// ✒️ 123ECRITURE — components/supertags/SupertagsPanel.tsx — onglet « Supertags » de la barre latérale
//////////////////////////////////////////////////////////////////////////////
//
// Liste des supertags du coffre (avec leur nombre de notes, lu dans l'index
// des liens), création, et pour le supertag choisi : nom, icône, couleur,
// parent (héritage, cycles refusés), champs typés (ajout, type, options,
// valeur par défaut, formule, ordre, suppression) et accès au tableau des
// notes (SupertagTable).
//
// Invariants du fichier :
//   • Toute modification passe par supertagsStore.update (relit le disque,
//     écrit seulement si le texte change) ; une erreur (nom pris, cycle…)
//     s'affiche en clair, rien n'est écrit.
//   • Modifier le modèle ne réécrit JAMAIS les notes : renommer un champ
//     ne renomme pas les clés déjà écrites (dit dans l'interface).
//
// SOMMAIRE :
//   1. SupertagsPanel (liste + création)
//   2. SupertagEditor (un supertag)
//   3. FieldEditor (un champ)
//   4. Styles
//
//////////////////////////////////////////////////////////////////////////////

type Props = {
  theme: Theme;
  onOpenNote: (relPath: string) => void;
  // Ouvre la Frise filtrée sur un supertag chronologique (facultatif).
  onOpenTimeline?: (supertagId?: string) => void;
};

const now = () => new Date().toISOString();

//////// 1. SupertagsPanel (liste + création) ////////////////////////////////////

export function SupertagsPanel({ theme, onOpenNote, onOpenTimeline }: Props) {
  const { file, vaultKey } = useSupertags();
  const index = useVaultLinkIndex();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tableId, setTableId] = useState<string | null>(null);
  const supertags = file.supertags;
  const selected = findSupertag(supertags, selectedId ?? undefined);

  // Nombre de notes par supertag (descendants compris), depuis l'index.
  const counts = useMemo(() => {
    const byTag = new Map<string, number>();
    for (const entry of index.entries.values()) for (const t of entry.tags) byTag.set(t, (byTag.get(t) ?? 0) + 1);
    const out = new Map<string, number>();
    for (const t of supertags) {
      let n = 0;
      for (const id of [t.id, ...descendantIds(supertags, t.id)]) {
        const s = findSupertag(supertags, id);
        if (s) n += byTag.get(foldTag(s.name)) ?? 0;
      }
      out.set(t.id, n);
    }
    return out;
  }, [index.entries, supertags]);

  const run = async (change: (f: SupertagsFile) => SupertagsFile): Promise<boolean> => {
    setError(null);
    try {
      await supertagsStore.update(change);
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    }
  };

  if (!vaultKey) {
    return (
      <View style={styles.container}>
        <Text style={[styles.muted, { color: theme.textMuted }]}>Ouvre un coffre pour gérer ses supertags.</Text>
      </View>
    );
  }

  const create = async () => {
    const id = newSupertagId();
    if (await run((f) => createSupertag(f, draft, id, now()))) {
      setDraft('');
      setSelectedId(id);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={[styles.sectionTitle, { color: theme.text }]}>Supertags</Text>
      <Text style={[styles.muted, { color: theme.textMuted }]}>
        Un supertag est un tag qui porte des champs. Toute note avec ce tag (propriété tags ou #tag dans le texte) affiche ses champs dans Propriétés.
      </Text>
      <View style={styles.row}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          onSubmitEditing={() => void create()}
          placeholder="#nouveau-supertag"
          placeholderTextColor={theme.textMuted}
          autoCapitalize="none"
          style={[styles.input, styles.grow, { color: theme.text, borderColor: theme.border }]}
        />
        <Pressable onPress={() => void create()} accessibilityRole="button" style={[styles.button, { borderColor: theme.accent }]}>
          <Text style={{ color: theme.accent, fontSize: 12 }}>Créer</Text>
        </Pressable>
      </View>
      {error && <Text style={[styles.error, { color: theme.danger }]}>{error}</Text>}
      <FicheMigration theme={theme} supertags={supertags} />
      <CoherenceList theme={theme} supertags={supertags} onOpenNote={onOpenNote} />

      {supertags.length === 0 && <Text style={[styles.muted, { color: theme.textMuted }]}>Aucun supertag pour l’instant.</Text>}
      {supertags.map((t) => {
        const depth = Math.max(0, resolveDepth(supertags, t));
        const active = t.id === selectedId;
        return (
          <View key={t.id}>
            <Pressable
              onPress={() => setSelectedId(active ? null : t.id)}
              style={[styles.listRow, { paddingLeft: 6 + depth * 12, backgroundColor: active ? theme.surface : 'transparent' }]}
            >
              <Text style={[styles.flex, { color: t.color ?? theme.text, fontSize: 13, fontWeight: active ? '700' : '500' }]} numberOfLines={1}>
                {t.icon ? `${t.icon} ` : ''}#{t.name}
                {isInCycle(supertags, t.id) ? ' ⚠️' : ''}
              </Text>
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>{counts.get(t.id) ?? 0}</Text>
              <Text
                onPress={() => setTableId(t.id)}
                accessibilityRole="button"
                accessibilityLabel={`Tableau des notes #${t.name}`}
                style={[styles.tableLink, { color: theme.accent }]}
              >
                ▦
              </Text>
            </Pressable>
            {active && selected && (
              <SupertagEditor theme={theme} supertags={supertags} tag={selected} run={run} onOpenTable={() => setTableId(t.id)} onOpenTimeline={onOpenTimeline ? () => onOpenTimeline(t.id) : undefined} onDeleted={() => setSelectedId(null)} onOpenNote={onOpenNote} />
            )}
          </View>
        );
      })}
      <SupertagTable theme={theme} supertags={supertags} supertagId={tableId} onClose={() => setTableId(null)} onOpenNote={onOpenNote} />
    </ScrollView>
  );
}

function resolveDepth(supertags: readonly Supertag[], tag: Supertag): number {
  let depth = 0;
  const seen = new Set<string>([tag.id]);
  let parent = findSupertag(supertags, tag.extends);
  while (parent && !seen.has(parent.id) && depth < 6) {
    seen.add(parent.id);
    depth += 1;
    parent = findSupertag(supertags, parent.extends);
  }
  return depth;
}

//////// 2. SupertagEditor (un supertag) ////////////////////////////////////////

type Run = (change: (f: SupertagsFile) => SupertagsFile) => Promise<boolean>;

function SupertagEditor({
  theme,
  supertags,
  tag,
  run,
  onOpenTable,
  onOpenTimeline,
  onDeleted,
  onOpenNote,
}: {
  theme: Theme;
  supertags: readonly Supertag[];
  tag: Supertag;
  run: Run;
  onOpenTable: () => void;
  onOpenTimeline?: () => void;
  onDeleted: () => void;
  onOpenNote?: (relPath: string) => void;
}) {
  const [parentOpen, setParentOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [fieldName, setFieldName] = useState('');
  const inherited = resolveFields(supertags, tag.id).filter((f) => f.fromId !== tag.id);
  const parent = findSupertag(supertags, tag.extends);
  const parentChoices = supertags.filter((t) => t.id !== tag.id && !wouldCreateCycle(supertags, tag.id, t.id));

  const addNewField = async () => {
    const name = fieldName;
    if (await run((f) => addField(f, tag.id, { name, type: 'text' }, newSupertagId(), now()))) setFieldName('');
  };

  return (
    <View style={[styles.editor, { borderColor: theme.border }]}>
      <View style={styles.row}>
        <Text style={[styles.label, { color: theme.textMuted }]}>Nom</Text>
        <DraftTextField
          initialValue={tag.name}
          onCommit={(v) => {
            if (v.trim() && v.trim() !== tag.name) void run((f) => updateSupertag(f, tag.id, { name: v }, now()));
          }}
          theme={theme}
          style={[styles.input, styles.grow, { color: theme.text, borderColor: theme.border }]}
        />
      </View>
      <Text style={[styles.hint, { color: theme.textMuted }]}>Renommer le supertag ne modifie pas les tags déjà écrits dans les notes.</Text>
      <View style={styles.row}>
        <Text style={[styles.label, { color: theme.textMuted }]}>Icône</Text>
        <DraftTextField
          initialValue={tag.icon ?? ''}
          placeholder="ex. 🧙"
          onCommit={(v) => void run((f) => updateSupertag(f, tag.id, { icon: v }, now()))}
          theme={theme}
          style={[styles.input, { width: 60, color: theme.text, borderColor: theme.border }]}
        />
      </View>
      <View style={styles.row}>
        <Text style={[styles.label, { color: theme.textMuted }]}>Dossier</Text>
        <DraftTextField
          initialValue={tag.folder ?? ''}
          placeholder="Dossier conseillé (ex. Monde/Personnages), facultatif"
          onCommit={(v) => void run((f) => updateSupertag(f, tag.id, { folder: v }, now()))}
          theme={theme}
          style={[styles.input, styles.grow, { color: theme.text, borderColor: theme.border }]}
        />
      </View>
      <Text style={[styles.hint, { color: theme.textMuted }]}>Les notes hors de ce dossier reçoivent une suggestion de rangement dans leurs Propriétés ; rien n’est déplacé sans clic.</Text>
      <Text style={[styles.label, { color: theme.textMuted }]}>Guide pour l’Assistant</Text>
      <DraftTextField
        initialValue={tag.guide ?? ''}
        multiline
        placeholder="Consignes pour l’Assistant sur les notes de ce supertag (ex. respecter l’âge et la faction de la fiche)"
        onCommit={(v) => void run((f) => updateSupertag(f, tag.id, { guide: v }, now()))}
        theme={theme}
        style={[styles.input, { minHeight: 54, color: theme.text, borderColor: theme.border }]}
      />
      <Text style={[styles.hint, { color: theme.textMuted }]}>Joint au prompt de l’Assistant avec la note courante (consignes des supertags parents comprises) ; jamais si la note est verrouillée 🔒.</Text>
      <View style={styles.row}>
        <Text style={[styles.label, { color: theme.textMuted }]}>Couleur</Text>
        <View style={styles.swatches}>
          <Pressable onPress={() => void run((f) => updateSupertag(f, tag.id, { color: undefined }, now()))} style={[styles.swatch, { borderColor: theme.border }]}>
            <Text style={{ fontSize: 10, color: theme.textMuted }}>∅</Text>
          </Pressable>
          {SUPERTAG_COLORS.map((c) => (
            <Pressable
              key={c}
              accessibilityLabel={`Couleur ${c}`}
              onPress={() => void run((f) => updateSupertag(f, tag.id, { color: c }, now()))}
              style={[styles.swatch, { backgroundColor: c, borderColor: tag.color === c ? theme.text : 'transparent' }]}
            />
          ))}
        </View>
      </View>
      <View style={styles.row}>
        <Text style={[styles.label, { color: theme.textMuted }]}>Hérite de</Text>
        <Pressable onPress={() => setParentOpen((v) => !v)} style={[styles.input, styles.grow, { borderColor: theme.border }]}>
          <Text style={{ color: parent ? theme.text : theme.textMuted, fontSize: 12 }}>{parent ? `#${parent.name}` : 'Aucun'}</Text>
        </Pressable>
      </View>
      {parentOpen && (
        <View style={[styles.picker, { borderColor: theme.border }]}>
          <Pressable onPress={() => { setParentOpen(false); void run((f) => updateSupertag(f, tag.id, { extends: undefined }, now())); }} style={styles.pickerRow}>
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>✕ Aucun</Text>
          </Pressable>
          {parentChoices.map((t) => (
            <Pressable key={t.id} onPress={() => { setParentOpen(false); void run((f) => updateSupertag(f, tag.id, { extends: t.id }, now())); }} style={styles.pickerRow}>
              <Text style={{ color: t.color ?? theme.text, fontSize: 12 }}>#{t.name}</Text>
            </Pressable>
          ))}
          {parentChoices.length < supertags.length - 1 && (
            <Text style={[styles.hint, { color: theme.textMuted }]}>Les supertags qui héritent déjà de #{tag.name} ne sont pas proposés (boucle).</Text>
          )}
        </View>
      )}

      <Text style={[styles.subTitle, { color: theme.text }]}>Champs</Text>
      {inherited.map((f) => (
        <Text key={`h-${f.id}`} style={[styles.inherited, { color: theme.textMuted }]}>
          {FIELD_TYPE_ICONS[f.type]} {f.name} · {FIELD_TYPE_LABELS[f.type]} (hérité de #{f.fromName})
        </Text>
      ))}
      {tag.fields.map((field, i) => (
        <FieldEditor key={field.id} theme={theme} tag={tag} field={field} first={i === 0} last={i === tag.fields.length - 1} run={run} />
      ))}
      <View style={styles.row}>
        <TextInput
          value={fieldName}
          onChangeText={setFieldName}
          onSubmitEditing={() => void addNewField()}
          placeholder="Nouveau champ (ex. Âge)"
          placeholderTextColor={theme.textMuted}
          style={[styles.input, styles.grow, { color: theme.text, borderColor: theme.border }]}
        />
        <Pressable onPress={() => void addNewField()} accessibilityRole="button" style={[styles.button, { borderColor: theme.accent }]}>
          <Text style={{ color: theme.accent, fontSize: 12 }}>+ Champ</Text>
        </Pressable>
      </View>
      <Text style={[styles.hint, { color: theme.textMuted }]}>Renommer un champ ne renomme pas les valeurs déjà écrites dans les notes.</Text>

      <RolesEditor theme={theme} supertags={supertags} tag={tag} run={run} onOpenTimeline={onOpenTimeline} />

      <TemplatesEditor theme={theme} supertags={supertags} tag={tag} run={run} onOpenNote={onOpenNote} />
      <View style={[styles.row, styles.footer]}>
        <Pressable onPress={onOpenTable} accessibilityRole="button" style={[styles.button, { borderColor: theme.accent }]}>
          <Text style={{ color: theme.accent, fontSize: 12 }}>▦ Tableau des notes</Text>
        </Pressable>
        <Pressable
          onPress={() => {
            if (!confirmDelete) {
              setConfirmDelete(true);
              return;
            }
            void run((f) => removeSupertag(f, tag.id, now())).then((ok) => ok && onDeleted());
          }}
          accessibilityRole="button"
          style={[styles.button, { borderColor: theme.danger }]}
        >
          <Text style={{ color: theme.danger, fontSize: 12 }}>{confirmDelete ? 'Confirmer la suppression' : 'Supprimer'}</Text>
        </Pressable>
      </View>
      {confirmDelete && (
        <Text style={[styles.hint, { color: theme.textMuted }]}>Les notes ne sont pas modifiées : leurs tags et valeurs restent en place.</Text>
      )}
    </View>
  );
}

//////// 2 bis. RolesEditor (rôles cumulables) ////////////////////////////////

// Rôles du supertag : « ⏳ Chronologique » (Frise) et « 🗺️ Cartographique »
// (bientôt). Activer Chronologique ASSOCIE des champs date existants (hérités
// compris) ; s'il n'y en a aucun, crée « Début » et « Fin » (Date souple).
// Un rôle hérité d'un parent s'affiche, réglable sur le parent.
function RolesEditor({ theme, supertags, tag, run, onOpenTimeline }: { theme: Theme; supertags: readonly Supertag[]; tag: Supertag; run: Run; onOpenTimeline?: () => void }) {
  const [picking, setPicking] = useState<'start' | 'end' | null>(null);
  const own = tag.roles?.chronological;
  const effective = resolveRole(supertags, tag.id, 'chronological');
  const inheritedFrom = !own && effective ? effective.from : null;
  const cf = chronoFields(supertags, tag.id);
  const dateFields = resolveFields(supertags, tag.id).filter((f) => DATE_LIKE_FIELD_TYPES.includes(f.type));

  const enableChrono = () =>
    void run((f) => {
      let next = f;
      const fields = resolveFields(next.supertags, tag.id).filter((x) => DATE_LIKE_FIELD_TYPES.includes(x.type));
      const pref = (names: string[]) => fields.find((x) => names.includes(x.name.trim().toLowerCase()));
      let start = pref(['début', 'debut', 'date', 'date de début', 'naissance']) ?? fields.find((x) => x.type === 'flexdate' || x.type === 'date');
      let end = pref(['fin', 'date de fin', 'mort', 'décès']);
      if (!start) {
        const sid = newSupertagId();
        next = addField(next, tag.id, { name: 'Début', type: 'flexdate' }, sid, now());
        start = { id: sid, name: 'Début', type: 'flexdate', fromId: tag.id, fromName: tag.name };
        if (!end && !resolveFields(next.supertags, tag.id).some((x) => x.name.toLowerCase() === 'fin')) {
          const eid = newSupertagId();
          next = addField(next, tag.id, { name: 'Fin', type: 'flexdate' }, eid, now());
          end = { id: eid, name: 'Fin', type: 'flexdate', fromId: tag.id, fromName: tag.name };
        }
      }
      return setSupertagRole(next, tag.id, 'chronological', { start: start.id, end: end?.id }, now());
    });

  const setMapping = (key: 'start' | 'end', fieldId: string | undefined) => {
    setPicking(null);
    void run((f) => setSupertagRole(f, tag.id, 'chronological', { ...(own ?? {}), [key]: fieldId }, now()));
  };

  return (
    <View style={styles.roles}>
      <Text style={[styles.subTitle, { color: theme.text }]}>Rôles</Text>
      <Pressable
        onPress={() => (own ? void run((f) => setSupertagRole(f, tag.id, 'chronological', null, now())) : inheritedFrom ? undefined : enableChrono())}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: Boolean(effective), disabled: Boolean(inheritedFrom) }}
        style={styles.row}
      >
        <Text style={{ color: effective ? theme.accent : theme.textMuted, fontSize: 14 }}>{effective ? '☑' : '☐'}</Text>
        <Text style={{ color: theme.text, fontSize: 12 }}>
          {ROLE_LABELS.chronological.icon} {ROLE_LABELS.chronological.label}
          {inheritedFrom ? ` (hérité de #${inheritedFrom.name})` : ''}
        </Text>
      </Pressable>
      {effective && (
        <View style={styles.roleBody}>
          {(['start', 'end'] as const).map((key) => {
            const current = key === 'start' ? cf?.start : cf?.end;
            return (
              <View key={key}>
                <View style={styles.row}>
                  <Text style={[styles.label, { color: theme.textMuted }]}>{key === 'start' ? 'Début' : 'Fin'}</Text>
                  <Pressable
                    disabled={Boolean(inheritedFrom)}
                    onPress={() => setPicking((p) => (p === key ? null : key))}
                    style={[styles.input, styles.grow, { borderColor: theme.border }]}
                  >
                    <Text style={{ color: current ? theme.text : theme.textMuted, fontSize: 12 }}>
                      {current ? `${FIELD_TYPE_ICONS[current.type]} ${current.name}` : key === 'start' ? 'Choisir un champ (obligatoire)' : 'Aucune (événement ponctuel)'}
                    </Text>
                  </Pressable>
                </View>
                {picking === key && (
                  <View style={[styles.picker, { borderColor: theme.border }]}>
                    {key === 'end' && (
                      <Pressable onPress={() => setMapping('end', undefined)} style={styles.pickerRow}>
                        <Text style={{ color: theme.textMuted, fontSize: 12 }}>✕ Aucune</Text>
                      </Pressable>
                    )}
                    {dateFields.map((f) => (
                      <Pressable key={f.id} onPress={() => setMapping(key, f.id)} style={styles.pickerRow}>
                        <Text style={{ color: theme.text, fontSize: 12 }}>
                          {FIELD_TYPE_ICONS[f.type]} {f.name}
                          {f.fromId !== tag.id ? ` (hérité de #${f.fromName})` : ''}
                        </Text>
                      </Pressable>
                    ))}
                    {dateFields.length === 0 && <Text style={[styles.hint, { color: theme.textMuted }]}>Aucun champ Date, Date souple, Texte ou Nombre.</Text>}
                  </View>
                )}
              </View>
            );
          })}
          {!cf?.start && <Text style={[styles.hint, { color: theme.danger }]}>Choisis le champ de début : sans lui, aucune note n’apparaît dans la frise.</Text>}
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            Dates souples acceptées : 1200 · 1200-05 · 1200-05-14 · 14/05/1200 · vers 1200 · ~1200 · 500 av. J.-C. · XIIe siècle · années 1920 · 1200–1250. Couleur : celle du supertag.
          </Text>
          {inheritedFrom && <Text style={[styles.hint, { color: theme.textMuted }]}>Réglable sur #{inheritedFrom.name}.</Text>}
          {onOpenTimeline && (
            <Pressable onPress={onOpenTimeline} accessibilityRole="button" style={[styles.button, styles.selfStart, { borderColor: theme.accent }]}>
              <Text style={{ color: theme.accent, fontSize: 12 }}>⏳ Voir dans la frise</Text>
            </Pressable>
          )}
        </View>
      )}
      <CartoRole theme={theme} supertags={supertags} tag={tag} run={run} />
    </View>
  );
}

// Rôle « 🗺️ Cartographique » : aucune donnée dans les notes ; les notes
// portant ce supertag apparaissent sur la Cartographie avec sa couleur,
// placées par leur épingle (.123ecriture/maps.json).
function CartoRole({ theme, supertags, tag, run }: { theme: Theme; supertags: readonly Supertag[]; tag: Supertag; run: Run }) {
  const own = tag.roles?.cartographic;
  const effective = resolveRole(supertags, tag.id, 'cartographic');
  const inheritedFrom = !own && effective ? effective.from : null;
  return (
    <View>
      <Pressable
        onPress={() => (inheritedFrom ? undefined : void run((f) => setSupertagRole(f, tag.id, 'cartographic', own ? null : {}, now())))}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: Boolean(effective), disabled: Boolean(inheritedFrom) }}
        style={styles.row}
      >
        <Text style={{ color: effective ? theme.accent : theme.textMuted, fontSize: 14 }}>{effective ? '☑' : '☐'}</Text>
        <Text style={{ color: theme.text, fontSize: 12 }}>
          {ROLE_LABELS.cartographic.icon} {ROLE_LABELS.cartographic.label}
          {inheritedFrom ? ' (hérité de #' + inheritedFrom.name + ')' : ''}
        </Text>
      </Pressable>
      {effective && (
        <Text style={[styles.hint, styles.roleBody, { color: theme.textMuted }]}>
          Les notes portant ce supertag apparaissent dans 🗺️ Cartographie, à la couleur du supertag. Leur position est leur épingle (rangée dans .123ecriture/maps.json, jamais dans la note) ; les notes sans épingle sont listées « À placer ».
        </Text>
      )}
    </View>
  );
}

//////// 3. FieldEditor (un champ) /////////////////////////////////////////////

function FieldEditor({ theme, tag, field, first, last, run }: { theme: Theme; tag: Supertag; field: SupertagField; first: boolean; last: boolean; run: Run }) {
  const [open, setOpen] = useState(false);
  const patch = (p: Partial<Omit<SupertagField, 'id'>>) => void run((f) => updateField(f, tag.id, field.id, p, now()));
  return (
    <View style={[styles.field, { borderColor: theme.border }]}>
      <View style={styles.row}>
        <Text style={styles.fieldIcon}>{FIELD_TYPE_ICONS[field.type]}</Text>
        <DraftTextField
          initialValue={field.name}
          onCommit={(v) => {
            if (v.trim() && v.trim() !== field.name) patch({ name: v });
          }}
          theme={theme}
          style={[styles.input, styles.grow, { color: theme.text, borderColor: theme.border }]}
        />
        <Text onPress={() => setOpen((v) => !v)} style={[styles.icon, { color: theme.textMuted }]} accessibilityLabel="Réglages du champ">
          {open ? '▾' : '▸'}
        </Text>
        {!first && <Text onPress={() => void run((f) => moveField(f, tag.id, field.id, -1, now()))} style={[styles.icon, { color: theme.textMuted }]}>↑</Text>}
        {!last && <Text onPress={() => void run((f) => moveField(f, tag.id, field.id, 1, now()))} style={[styles.icon, { color: theme.textMuted }]}>↓</Text>}
        <Text onPress={() => void run((f) => removeField(f, tag.id, field.id, now()))} style={[styles.icon, { color: theme.textMuted }]} accessibilityLabel="Supprimer le champ">
          ✕
        </Text>
      </View>
      {open && (
        <View style={styles.fieldBody}>
          <View style={styles.types}>
            {FIELD_TYPES.map((type: SupertagFieldType) => (
              <Pressable
                key={type}
                onPress={() => patch({ type })}
                style={[styles.typeChip, { borderColor: field.type === type ? theme.accent : theme.border, backgroundColor: field.type === type ? theme.surface : 'transparent' }]}
              >
                <Text style={{ fontSize: 11, color: field.type === type ? theme.accent : theme.text }}>
                  {FIELD_TYPE_ICONS[type]} {FIELD_TYPE_LABELS[type]}
                </Text>
              </Pressable>
            ))}
          </View>
          {field.type === 'choice' && (
            <DraftTextField
              initialValue={(field.options ?? []).join(', ')}
              placeholder="Options, séparées par des virgules"
              onCommit={(v) => patch({ options: v.split(',').map((s) => s.trim()).filter(Boolean) })}
              theme={theme}
              style={[styles.input, { color: theme.text, borderColor: theme.border }]}
            />
          )}
          {field.type === 'link' && (
            <>
              <DraftTextField
                initialValue={field.inverse ?? ''}
                placeholder="Relation inverse (ex. Membres), facultative"
                onCommit={(v) => patch({ inverse: v.trim() || undefined })}
                theme={theme}
                style={[styles.input, { color: theme.text, borderColor: theme.border }]}
              />
              <Text style={[styles.hint, { color: theme.textMuted }]}>La note visée affiche la liste inverse dans ses Propriétés (calculée, rien n’est écrit).</Text>
              <DraftTextField
                initialValue={field.expects ?? ''}
                placeholder="Supertag attendu sur la note visée (ex. faction), facultatif"
                onCommit={(v) => patch({ expects: v.trim().replace(/^#+/, '') || undefined })}
                theme={theme}
                style={[styles.input, { color: theme.text, borderColor: theme.border }]}
              />
            </>
          )}
          {field.type !== 'formula' && (
            <Pressable onPress={() => patch({ required: !field.required })} accessibilityRole="checkbox" accessibilityState={{ checked: !!field.required }} style={styles.row}>
              <Text style={{ fontSize: 12, color: theme.text }}>{field.required ? '☑' : '☐'} Obligatoire (signalé s’il est vide)</Text>
            </Pressable>
          )}
          {field.type === 'formula' ? (
            <>
              <DraftTextField
                initialValue={field.formula ?? ''}
                placeholder='ex. si(prop("Âge") > 100, "ancien", "jeune")'
                onCommit={(v) => patch({ formula: v })}
                theme={theme}
                style={[styles.input, { color: theme.text, borderColor: theme.border }]}
              />
              <Text style={[styles.hint, { color: theme.textMuted }]}>Même syntaxe que les propriétés dynamiques (bouton ƒ).</Text>
            </>
          ) : (
            <DraftTextField
              initialValue={field.default === undefined ? '' : Array.isArray(field.default) ? field.default.join(', ') : String(field.default)}
              placeholder={field.type === 'checkbox' ? 'Défaut : oui / non' : field.type === 'date' ? 'Défaut : AAAA-MM-JJ' : 'Valeur par défaut (facultative)'}
              onCommit={(v) => patch({ default: v.trim() === '' ? undefined : v.trim() })}
              theme={theme}
              style={[styles.input, { color: theme.text, borderColor: theme.border }]}
            />
          )}
        </View>
      )}
    </View>
  );
}

//////// 4. Styles ///////////////////////////////////////////////////////////////

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 12, gap: 8 },
  flex: { flex: 1 },
  // Champ de saisie qui rétrécit dans la barre latérale étroite (sans
  // largeur nulle, un TextInput web garde sa largeur par défaut et pousse
  // les boutons ↑ ↓ ✕ hors de l'écran).
  grow: { flexGrow: 1, flexShrink: 1, width: 0, minWidth: 0 },
  sectionTitle: { fontSize: 13, fontWeight: '600' },
  subTitle: { fontSize: 12, fontWeight: '700', marginTop: 4 },
  muted: { fontSize: 12, lineHeight: 18 },
  hint: { fontSize: 10, lineHeight: 14 },
  error: { fontSize: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  input: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 4, fontSize: 12, minHeight: 28, justifyContent: 'center' },
  button: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 5 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, paddingRight: 6, borderRadius: 6 },
  tableLink: { fontSize: 14, paddingHorizontal: 4 },
  editor: { borderWidth: 1, borderRadius: 8, padding: 8, gap: 6, marginTop: 4, marginBottom: 6 },
  label: { width: 62, fontSize: 11 },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, flex: 1 },
  swatch: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  picker: { borderWidth: 1, borderRadius: 6, padding: 4, gap: 2 },
  pickerRow: { paddingVertical: 6, paddingHorizontal: 6 },
  inherited: { fontSize: 11, paddingLeft: 4 },
  field: { borderWidth: 1, borderRadius: 6, padding: 6, gap: 6 },
  fieldIcon: { fontSize: 12, width: 16, textAlign: 'center' },
  fieldBody: { gap: 6 },
  icon: { fontSize: 13, paddingHorizontal: 3 },
  types: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  typeChip: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 6, paddingVertical: 3 },
  footer: { justifyContent: 'space-between', marginTop: 6 },
  roles: { gap: 4, marginTop: 4 },
  roleBody: { gap: 6, paddingLeft: 20 },
  selfStart: { alignSelf: 'flex-start' },
  soon: { opacity: 0.6 },
});
