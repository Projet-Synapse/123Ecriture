import { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View, useWindowDimensions } from 'react-native';

import type { AiGatewaySettings } from '../../lib/ai/aiPolicy';
import { canAttachNote } from '../../lib/ai/ellieAttachments';
import {
  ELLIE_INSTRUCTIONS_MAX,
  ELLIE_SKILLS_MAX,
  ELLIE_TOOL_UNITS,
  allHarnesses,
  editEllieSetup,
  harnessFromSetup,
  isEmptySetup,
  normalizeEllieSetup,
  normalizeSkillsFolder,
  setToolUnitEnabled,
  setupFromHarness,
  setupPills,
  toggleSetupSkill,
  toolUnavailableReason,
  type EllieHarness,
  type EllieSetup,
} from '../../lib/ai/ellieSetup';
import { removeHarness, upsertHarness } from '../../lib/ai/ellieSetupFile';
import { ellieSetupStore, useEllieSetupFile } from '../../lib/ai/ellieSetupState';
import { STARTER_SKILL_CONTENT, STARTER_SKILL_NAME, folderExists, listSkills, parseSkill, type EllieSkillRef } from '../../lib/ai/ellieSkills';
import type { AiChatSettings } from '../../lib/ai/ellieSettings';
import { solidColor, type Rect } from '../../lib/ui/popover';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/vault/EllieSetupMenu.tsx — bulle « + » : outils, harnais, skills
//////////////////////////////////////////////////////////////////////////////
//
// Bouton « + » à gauche du 📎 sous le champ de saisie de l'Assistant, et la
// bulle qu'il ouvre (popover sur grand écran, feuille du bas sur téléphone) :
//   • 🧰 HARNAIS : préréglages (outils + skills + consignes + modèle) —
//     3 intégrés, les siens enregistrés dans `.123ecriture/ellie-setup.json` ;
//   • 🛠 OUTILS : un interrupteur par outil, pour CETTE conversation (l'outil
//     coupé n'est plus proposé au modèle : voir ellieChat.ts) ;
//   • 📘 SKILLS : notes du dossier des skills ; interrupteur = ajoutée au prompt
//     à chaque message, « Insérer » = collée dans le champ de saisie ;
//   • 📝 CONSIGNES propres à la conversation ;
//   • « Par défaut » : ce que suivent les NOUVELLES conversations.
// Les pastilles (EllieSetupPills) montrent, près du champ, ce qui est actif.
// Doc : docs/ASSISTANT-OUTILS.md.
//
//////////////////////////////////////////////////////////////////////////////

const MENU_WIDTH = 400;

type Props = {
  visible: boolean;
  anchor: Rect | null;
  theme: Theme;
  chat: AiChatSettings;
  gateway: AiGatewaySettings;
  locked: readonly string[];
  // Réglage EFFECTIF de la conversation (le sien, ou celui par défaut).
  setup: EllieSetup;
  // La conversation a-t-elle son propre réglage (sinon elle suit le défaut) ?
  own: boolean;
  onClose: () => void;
  onChange: (next: EllieSetup) => void;
  onResetToDefaults: () => void;
  onSelectModel: (model: string) => void;
  onInsertText: (text: string) => void;
  onOpenSettings?: () => void;
};

type SkillRow = EllieSkillRef & { description?: string };

export function EllieSetupPills({ theme, setup, onPress }: { theme: Theme; setup: EllieSetup; onPress: () => void }) {
  const { file } = useEllieSetupFile();
  const pills = useMemo(() => setupPills(setup, file.harnesses), [setup, file.harnesses]);
  if (pills.length === 0) return null;
  return (
    <View style={styles.pills} accessibilityLabel="Réglages actifs de la conversation">
      {pills.map((pill) => (
        <Pressable
          key={pill.key}
          onPress={onPress}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={`${pill.label} — modifier les réglages`}
          style={[styles.pill, { borderColor: theme.accent, backgroundColor: `${theme.accent}14` }]}
        >
          <Text style={{ color: theme.text, fontSize: 12 }} numberOfLines={1}>
            {pill.icon} {pill.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

function Section({ theme, title, hint, children }: { theme: Theme; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={{ color: theme.text, fontSize: 13, fontWeight: '700' }}>{title}</Text>
      {hint ? <Text style={{ color: theme.textMuted, fontSize: 11, lineHeight: 16 }}>{hint}</Text> : null}
      {children}
    </View>
  );
}

function SmallBtn({ theme, label, onPress, a11y, disabled, accent }: { theme: Theme; label: string; onPress: () => void; a11y?: string; disabled?: boolean; accent?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      style={[styles.smallBtn, { borderColor: accent ? theme.accent : theme.border, opacity: disabled ? 0.45 : 1 }, accent ? { backgroundColor: theme.accent } : null]}
    >
      <Text style={{ color: accent ? '#fff' : theme.text, fontSize: 12, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

// Monté seulement tant que la bulle est ouverte : chaque ouverture repart d'un état neuf.
export function EllieSetupMenu(props: Props) {
  if (!props.visible) return null;
  return <EllieSetupMenuOpen {...props} />;
}

function EllieSetupMenuOpen({ visible, anchor, theme, chat, gateway, locked, setup, own, onClose, onChange, onResetToDefaults, onSelectModel, onInsertText, onOpenSettings }: Props) {
  const screen = useWindowDimensions();
  const sheet = Platform.OS !== 'web' || screen.width < 640;
  const { file } = useEllieSetupFile();
  const harnesses = useMemo(() => allHarnesses(file.harnesses), [file.harnesses]);
  const [skills, setSkills] = useState<SkillRow[]>([]);
  const [folderMissing, setFolderMissing] = useState(false);
  const [skillsLoading, setSkillsLoading] = useState(true);
  const [folderDraft, setFolderDraft] = useState(file.skillsFolder);
  const [instructionsDraft, setInstructionsDraft] = useState(setup.instructions ?? '');
  const [naming, setNaming] = useState(false);
  const [harnessName, setHarnessName] = useState('');
  const [withModel, setWithModel] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  // Skills du dossier (et phrase d'aide) : relues à l'ouverture, à chaque
  // changement de dossier et après la création de l'exemple (`reloadTick`).
  const [reloadTick, setReloadTick] = useState(0);
  const reloadSkills = useCallback(() => setReloadTick((n) => n + 1), []);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const vault = typeof window !== 'undefined' ? window.vault : undefined;
      let rows: SkillRow[] = [];
      let missing = false;
      try {
        const tree = vault?.listTree ? await vault.listTree() : [];
        const refs = listSkills(tree, file.skillsFolder);
        missing = !folderExists(tree, file.skillsFolder);
        // Phrase d'aide (frontmatter `description`) : lecture des 40 premières seulement.
        rows = await Promise.all(
          refs.map(async (ref, index): Promise<SkillRow> => {
            if (index >= 40 || !vault?.readNote) return ref;
            try {
              return { ...ref, description: parseSkill(await vault.readNote(ref.relPath)).description };
            } catch {
              return ref;
            }
          }),
        );
      } catch {
        rows = [];
      }
      if (cancelled) return;
      setSkills(rows);
      setFolderMissing(missing);
      setSkillsLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [file.skillsFolder, reloadTick]);

  const fail = (error: unknown) => setStatus(error instanceof Error ? error.message : String(error));
  const active = normalizeEllieSetup(setup);
  const offTools = new Set(active.disabledTools ?? []);
  const selectedHarness = harnesses.find((h) => h.id === active.harnessId);

  const applyHarness = (h: EllieHarness) => {
    onChange(setupFromHarness(h));
    if (h.model && h.model !== chat.model) onSelectModel(h.model);
    setStatus(h.model && h.model !== chat.model ? `Harnais « ${h.name} » appliqué, modèle : ${h.model}.` : `Harnais « ${h.name} » appliqué.`);
  };

  const saveHarness = () => {
    const name = harnessName.trim();
    if (!name) return;
    const harness = harnessFromSetup(name, active, { model: withModel ? chat.model : undefined });
    void ellieSetupStore
      .update((f) => upsertHarness(f, harness))
      .then(() => {
        onChange({ ...normalizeEllieSetup(active), harnessId: harness.id });
        setNaming(false);
        setHarnessName('');
        setStatus(`Harnais « ${harness.name} » enregistré.`);
      })
      .catch(fail);
  };

  const deleteHarness = (h: EllieHarness) => {
    void ellieSetupStore
      .update((f) => removeHarness(f, h.id))
      .then(() => {
        if (active.harnessId === h.id) onChange(editEllieSetup(active, {}));
        setStatus(`Harnais « ${h.name} » supprimé.`);
      })
      .catch(fail);
  };

  const saveDefaults = () => {
    const { harnessId: _drop, ...rest } = active;
    void _drop;
    void ellieSetupStore
      .update((f) => ({ ...f, defaults: rest }))
      .then(() => setStatus('Réglage enregistré comme défaut des nouvelles conversations.'))
      .catch(fail);
  };

  const saveFolder = () => {
    const folder = normalizeSkillsFolder(folderDraft);
    setFolderDraft(folder);
    if (folder === file.skillsFolder) return;
    void ellieSetupStore.update((f) => ({ ...f, skillsFolder: folder })).catch(fail);
  };

  const createStarter = async () => {
    const vault = typeof window !== 'undefined' ? window.vault : undefined;
    if (!vault?.writeNote) return;
    try {
      const tree = await vault.listTree();
      const folder = file.skillsFolder;
      // Création du dossier seulement s'il est absent (un seul niveau) : un dossier
      // existant ne doit jamais être « dédoublonné » en « Skills 2 ».
      if (!folderExists(tree, folder)) {
        if (folder.includes('/')) throw new Error(`Crée d’abord le dossier « ${folder} » dans l’explorateur.`);
        await vault.createFolder(folder);
      }
      await vault.writeNote(`${folder}/${STARTER_SKILL_NAME}.md`, STARTER_SKILL_CONTENT);
      setStatus(`Skill d’exemple créée : ${folder}/${STARTER_SKILL_NAME}.md`);
      reloadSkills();
    } catch (error) {
      fail(error);
    }
  };

  const insertSkill = async (skill: SkillRow) => {
    const vault = typeof window !== 'undefined' ? window.vault : undefined;
    const allowed = canAttachNote(gateway, locked, skill.relPath);
    if (!allowed.ok) return setStatus(allowed.reason);
    if (!vault?.readNote) return;
    try {
      const body = parseSkill(await vault.readNote(skill.relPath)).body;
      if (!body) return setStatus('La note est vide.');
      onInsertText(body);
      onClose();
    } catch (error) {
      fail(error);
    }
  };

  const width = Math.min(MENU_WIDTH, screen.width - 16);
  const solid = solidColor(theme.surface, solidColor(theme.background, '#ffffff'));
  // Le « + » est en bas à gauche du champ : la bulle s'ouvre AU-DESSUS (ancrée
  // par son bord bas, elle ne recouvre jamais le champ), alignée à gauche du
  // bouton ; en dessous seulement s'il y a nettement plus de place.
  const margin = 8;
  const gap = 6;
  const spaceAbove = anchor ? anchor.y - gap - margin : 0;
  const spaceBelow = anchor ? screen.height - (anchor.y + anchor.height) - gap - margin : 0;
  const left = anchor ? Math.min(Math.max(margin, anchor.x), Math.max(margin, screen.width - width - margin)) : Math.max(margin, (screen.width - width) / 2);
  const placement: { left: number; top?: number; bottom?: number; maxHeight: number } = !anchor
    ? { left, top: 40, maxHeight: screen.height - 80 }
    : spaceAbove >= Math.min(420, spaceBelow)
      ? { left, bottom: screen.height - anchor.y + gap, maxHeight: Math.max(160, spaceAbove) }
      : { left, top: anchor.y + anchor.height + gap, maxHeight: Math.max(160, spaceBelow) };

  const body = (
    <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }} contentContainerStyle={{ paddingBottom: 8 }}>
      {status ? (
        <Text accessibilityLiveRegion="polite" style={{ color: theme.accent, fontSize: 12, paddingHorizontal: 12, paddingVertical: 6 }}>
          {status}
        </Text>
      ) : null}

      <Section theme={theme} title="🧰 Harnais" hint="Un préréglage : outils, skills, consignes (et modèle). Appliquer un harnais change cette conversation.">
        <View style={styles.wrap}>
          {harnesses.map((h) => {
            const on = h.id === active.harnessId;
            return (
              <Pressable
                key={h.id}
                onPress={() => applyHarness(h)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`Harnais ${h.name}${on ? ', actif' : ''}${h.description ? `. ${h.description}` : ''}`}
                style={[styles.chip, { borderColor: on ? theme.accent : theme.border, backgroundColor: on ? `${theme.accent}22` : 'transparent' }]}
              >
                <Text style={{ color: on ? theme.accent : theme.text, fontSize: 12, fontWeight: '600' }}>
                  {h.icon ?? '🧰'} {h.name}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {selectedHarness?.description ? <Text style={{ color: theme.textMuted, fontSize: 11 }}>{selectedHarness.description}</Text> : null}
        {selectedHarness?.model ? <Text style={{ color: theme.textMuted, fontSize: 11 }}>Modèle du harnais : {selectedHarness.model}</Text> : null}
        {naming ? (
          <View style={{ gap: 6 }}>
            <TextInput
              value={harnessName}
              onChangeText={setHarnessName}
              onSubmitEditing={saveHarness}
              placeholder="Nom du harnais"
              placeholderTextColor={theme.textMuted}
              accessibilityLabel="Nom du harnais"
              maxLength={60}
              style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]}
            />
            <Pressable onPress={() => setWithModel((v) => !v)} accessibilityRole="checkbox" accessibilityState={{ checked: withModel }}>
              <Text style={{ color: withModel ? theme.accent : theme.textMuted, fontSize: 12 }}>
                {withModel ? '☑' : '☐'} Retenir aussi le modèle ({chat.model || 'aucun'})
              </Text>
            </Pressable>
            <View style={styles.wrap}>
              <SmallBtn theme={theme} label="Enregistrer" accent disabled={!harnessName.trim()} onPress={saveHarness} />
              <SmallBtn theme={theme} label="Annuler" onPress={() => setNaming(false)} />
            </View>
          </View>
        ) : (
          <View style={styles.wrap}>
            <SmallBtn theme={theme} label="＋ Enregistrer cette configuration" a11y="Enregistrer la configuration actuelle comme harnais" onPress={() => setNaming(true)} />
            {selectedHarness && !selectedHarness.builtin ? (
              <SmallBtn theme={theme} label="Supprimer ce harnais" onPress={() => deleteHarness(selectedHarness)} />
            ) : null}
          </View>
        )}
      </Section>

      <Section theme={theme} title="🛠 Outils" hint="Coupe un outil pour cette conversation : l’Assistant ne le voit plus et ne peut pas l’utiliser. Lecture seule : aucun outil n’écrit dans le coffre.">
        {ELLIE_TOOL_UNITS.map((unit) => {
          const reason = toolUnavailableReason(unit, chat, gateway);
          const on = !offTools.has(unit.id) && !reason;
          return (
            <View key={unit.id} style={styles.row}>
              <View style={{ flex: 1, gap: 1 }}>
                <Text style={{ color: reason ? theme.textMuted : theme.text, fontSize: 13 }}>
                  {unit.icon} {unit.label}
                </Text>
                <Text style={{ color: reason ? theme.danger : theme.textMuted, fontSize: 11, lineHeight: 15 }}>{reason ?? unit.description}</Text>
              </View>
              <Switch
                value={on}
                disabled={Boolean(reason)}
                onValueChange={(value) => onChange(setToolUnitEnabled(active, unit.id, value))}
                accessibilityLabel={`${unit.label} : ${on ? 'activé' : 'désactivé'}`}
                trackColor={{ true: theme.accent, false: theme.border }}
              />
            </View>
          );
        })}
        {onOpenSettings ? <SmallBtn theme={theme} label="Réglages IA…" a11y="Ouvrir les réglages de l’IA" onPress={() => { onClose(); onOpenSettings(); }} /> : null}
      </Section>

      <Section theme={theme} title="📘 Skills" hint="Des notes de ton coffre, écrites comme des consignes. Activée, une skill est ajoutée aux instructions de l’Assistant à chaque message (relue dans la note à chaque envoi).">
        <View style={styles.wrap}>
          <Text style={{ color: theme.textMuted, fontSize: 12 }}>Dossier :</Text>
          <TextInput
            value={folderDraft}
            onChangeText={setFolderDraft}
            onBlur={saveFolder}
            onSubmitEditing={saveFolder}
            accessibilityLabel="Dossier des skills"
            autoCapitalize="none"
            autoCorrect={false}
            style={[styles.input, { flex: 1, minWidth: 120, color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]}
          />
        </View>
        {skillsLoading && skills.length === 0 ? <Text style={{ color: theme.textMuted, fontSize: 12 }}>Chargement…</Text> : null}
        {!skillsLoading && skills.length === 0 ? (
          <View style={{ gap: 6 }}>
            <Text style={{ color: theme.textMuted, fontSize: 12, lineHeight: 17 }}>
              {folderMissing ? `Le dossier « ${file.skillsFolder} » n’existe pas encore dans ton coffre.` : `Aucune note dans « ${file.skillsFolder} ».`} Chaque note de ce dossier devient une skill.
            </Text>
            <View style={styles.wrap}>
              <SmallBtn theme={theme} label={folderMissing ? 'Créer le dossier avec un exemple' : 'Ajouter une skill d’exemple'} onPress={() => void createStarter()} />
            </View>
          </View>
        ) : null}
        {skills.map((skill) => {
          const allowed = canAttachNote(gateway, locked, skill.relPath);
          const on = (active.skills ?? []).includes(skill.relPath);
          const full = !on && (active.skills?.length ?? 0) >= ELLIE_SKILLS_MAX;
          return (
            <View key={skill.relPath} style={styles.row}>
              <View style={{ flex: 1, gap: 1 }}>
                <Text style={{ color: allowed.ok ? theme.text : theme.textMuted, fontSize: 13 }} numberOfLines={1}>
                  {allowed.ok ? '' : '🔒 '}
                  {skill.name}
                </Text>
                <Text style={{ color: allowed.ok ? theme.textMuted : theme.danger, fontSize: 11, lineHeight: 15 }} numberOfLines={2}>
                  {allowed.ok ? skill.description ?? skill.relPath : allowed.reason}
                </Text>
              </View>
              <SmallBtn theme={theme} label="Insérer" a11y={`Insérer la skill ${skill.name} dans le champ de saisie`} disabled={!allowed.ok} onPress={() => void insertSkill(skill)} />
              <Switch
                value={on}
                disabled={!allowed.ok || full}
                onValueChange={() => onChange(toggleSetupSkill(active, skill.relPath))}
                accessibilityLabel={`Skill ${skill.name} : ${on ? 'activée' : 'désactivée'}`}
                trackColor={{ true: theme.accent, false: theme.border }}
              />
            </View>
          );
        })}
        {(active.skills ?? [])
          .filter((p) => !skills.some((s) => s.relPath === p))
          .map((path) => (
            <View key={path} style={styles.row}>
              <Text style={{ color: theme.danger, fontSize: 12, flex: 1 }} numberOfLines={2}>
                Skill active introuvable dans « {file.skillsFolder} » : {path}
              </Text>
              <SmallBtn theme={theme} label="Retirer" onPress={() => onChange(toggleSetupSkill(active, path))} />
            </View>
          ))}
      </Section>

      <Section theme={theme} title="📝 Consignes de cette conversation" hint="Ajoutées aux instructions de l’Assistant (au plus 2 000 caractères).">
        <TextInput
          value={instructionsDraft}
          onChangeText={setInstructionsDraft}
          onBlur={() => {
            if (instructionsDraft.trim() !== (active.instructions ?? '')) onChange(editEllieSetup(active, { instructions: instructionsDraft }));
          }}
          multiline
          maxLength={ELLIE_INSTRUCTIONS_MAX}
          placeholder="Ex. : tutoie-moi et réponds en trois phrases au plus."
          placeholderTextColor={theme.textMuted}
          accessibilityLabel="Consignes de la conversation"
          style={[styles.input, { minHeight: 64, maxHeight: 140, color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]}
        />
      </Section>

      <Section
        theme={theme}
        title="⭐ Par défaut"
        hint={own ? 'Cette conversation a ses propres réglages.' : 'Cette conversation suit les réglages par défaut du coffre.'}
      >
        <View style={styles.wrap}>
          <SmallBtn theme={theme} label="Utiliser pour les nouvelles conversations" a11y="Enregistrer ce réglage comme défaut des nouvelles conversations" onPress={saveDefaults} />
          {own ? <SmallBtn theme={theme} label="Revenir au défaut" onPress={onResetToDefaults} /> : null}
        </View>
        {isEmptySetup(file.defaults) ? null : <Text style={{ color: theme.textMuted, fontSize: 11 }}>Un défaut est défini pour ce coffre (synchronisé avec le cloud).</Text>}
      </Section>
    </ScrollView>
  );

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose}>
      <Pressable style={[StyleSheet.absoluteFill, sheet ? { backgroundColor: '#00000066' } : null]} onPress={onClose} accessibilityLabel="Fermer la bulle des outils" />
      <View
        accessibilityLabel="Outils, harnais et skills"
        style={[
          styles.menu,
          sheet
            ? { left: 0, right: 0, bottom: 0, maxHeight: Math.round(screen.height * 0.85), borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }
            : { ...placement, width },
          { backgroundColor: solid, borderColor: theme.border },
        ]}
      >
        <View style={styles.menuHeader}>
          <Text style={{ color: theme.text, fontSize: 14, fontWeight: '700', flex: 1 }}>Outils, harnais et skills</Text>
          <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Fermer">
            <Text style={{ color: theme.textMuted, fontSize: 16 }}>✕</Text>
          </Pressable>
        </View>
        {body}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  menu: { position: 'absolute', borderRadius: 12, borderWidth: 1, paddingVertical: 6 },
  menuHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 6, gap: 8 },
  section: { paddingHorizontal: 12, paddingVertical: 8, gap: 6 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  chip: { borderWidth: 1, borderRadius: 999, paddingVertical: 6, paddingHorizontal: 10, minHeight: 32, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 40 },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, fontSize: 13, minHeight: 36 },
  smallBtn: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: 6, borderWidth: 1, minHeight: 32, justifyContent: 'center' },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pill: { borderWidth: 1, borderRadius: 999, paddingVertical: 3, paddingHorizontal: 8, maxWidth: '100%' },
});
