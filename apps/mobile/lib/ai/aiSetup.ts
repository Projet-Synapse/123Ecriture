// ✒️ 123ECRITURE — lib/ai/aiSetup.ts — outils, skills et harnais d'une conversation de l'Assistant
//////////////////////////////////////////////////////////////////////////////
//
// Ce que la bulle « + » du champ de saisie règle, pour UNE conversation :
//   • les OUTILS que l'Assistant a le droit d'appeler (interrupteur par
//     outil — un outil coupé n'est ni proposé au modèle, ni décrit dans son
//     prompt, ni exécuté s'il l'appelle quand même) ;
//   • les SKILLS actives : notes Markdown du coffre (dossier configurable)
//     dont le texte est ajouté au prompt système (aiSkills.ts) ;
//   • des CONSIGNES en plus, propres à la conversation ;
//   • le HARNAIS appliqué en dernier (préréglage : outils + skills +
//     consignes + modèle), pour l'afficher tant que rien n'a été modifié.
//
// Une conversation sans `setup` suit les réglages PAR DÉFAUT du coffre
// (fichier synchronisé `.123ecriture/ai-setup.json`, aiSetupFile.ts) ;
// dès qu'on modifie quelque chose, la conversation garde sa propre copie
// (champ `setup` de ai-conversations.json).
//
// Invariants du fichier :
//   • Module PUR et sans dépendance lourde (importé par aiStore.ts) : la
//     liste des outils est écrite ici, un test la compare au registre réel
//     (aiSources.ts, aiChat.ts).
//   • Un réglage ne peut que RETIRER des capacités : il n'accorde jamais un
//     droit que les réglages (Paramètres → IA / Passerelle), les verrous 🔒 ou
//     les permissions refusent.
//
// SOMMAIRE :
//   1. Les outils (unités activables)
//   2. Le réglage d'une conversation (AiSetup)
//   3. Les harnais
//   4. Disponibilité et pastilles
//
//////////////////////////////////////////////////////////////////////////////

import type { AiGatewaySettings } from './aiPolicy';
import type { AiChatSettings } from './aiSettings';

//////// 1. Les outils (unités activables) ///////////////////////////////////

export type AiToolUnitId = 'search' | 'list_files' | 'read_file' | 'web_search' | 'tasks' | 'calendar' | 'graph';

export type AiToolUnit = {
  id: AiToolUnitId;
  icon: string;
  label: string;
  description: string;
  // Noms d'outils vus par le modèle (un interrupteur peut en couvrir plusieurs).
  tools: readonly string[];
  group: 'vault' | 'web' | 'source';
};

export const AI_TOOL_UNITS: readonly AiToolUnit[] = [
  { id: 'search', icon: '🔎', label: 'Chercher dans le coffre', description: 'search — noms et contenu des notes.', tools: ['search'], group: 'vault' },
  { id: 'list_files', icon: '📂', label: 'Lister un dossier', description: 'list_files — contenu d’un dossier du coffre.', tools: ['list_files'], group: 'vault' },
  { id: 'read_file', icon: '📄', label: 'Lire une note', description: 'read_file — lit une note du coffre.', tools: ['read_file'], group: 'vault' },
  { id: 'web_search', icon: '🌐', label: 'Recherche web', description: 'web_search — extraits du web (si activée dans les réglages).', tools: ['web_search'], group: 'web' },
  { id: 'tasks', icon: '✅', label: 'Tâches', description: 'list_tasks — tes listes de tâches.', tools: ['list_tasks'], group: 'source' },
  { id: 'calendar', icon: '📅', label: 'Calendrier', description: 'list_events — tes évènements.', tools: ['list_events'], group: 'source' },
  {
    id: 'graph',
    icon: '🕸',
    label: 'Vue graphique',
    description: 'graph_links, graph_neighbors, graph_top, graph_orphans, graph_group — liens entre notes.',
    tools: ['graph_links', 'graph_neighbors', 'graph_top', 'graph_orphans', 'graph_group'],
    group: 'source',
  },
];

export const AI_TOOL_UNIT_IDS: readonly AiToolUnitId[] = AI_TOOL_UNITS.map((u) => u.id);

export function isToolUnitId(value: unknown): value is AiToolUnitId {
  return typeof value === 'string' && (AI_TOOL_UNIT_IDS as readonly string[]).includes(value);
}

//////// 2. Le réglage d'une conversation (AiSetup) ///////////////////////

export type AiSetup = {
  // Unités d'outils COUPÉES (absent / vide = tout ce que les réglages permettent).
  disabledTools?: AiToolUnitId[];
  // Chemins (relatifs au coffre) des skills activées.
  skills?: string[];
  // Consignes supplémentaires pour cette conversation.
  instructions?: string;
  // Dernier harnais appliqué (id) ; effacé dès qu'on modifie le reste.
  harnessId?: string;
};

export const AI_SKILLS_MAX = 8;
export const AI_INSTRUCTIONS_MAX = 2000;

function uniqueStrings(raw: unknown, max: number, accept: (s: string) => boolean = () => true): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const s = item.trim();
    if (!s || !accept(s) || out.includes(s)) continue;
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

// Lecture tolérante (fichier synchronisé, éventuellement d'une autre version) :
// ne garde que ce qui est reconnu, ne lève jamais. Un réglage « vide » donne `{}`.
export function normalizeAiSetup(raw: unknown): AiSetup {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: AiSetup = {};
  const disabled = uniqueStrings(r.disabledTools, AI_TOOL_UNITS.length, isToolUnitId) as AiToolUnitId[];
  if (disabled.length > 0) out.disabledTools = disabled;
  const skills = uniqueStrings(r.skills, AI_SKILLS_MAX, (s) => !s.split('/').includes('..'));
  if (skills.length > 0) out.skills = skills;
  if (typeof r.instructions === 'string' && r.instructions.trim()) out.instructions = r.instructions.trim().slice(0, AI_INSTRUCTIONS_MAX);
  if (typeof r.harnessId === 'string' && r.harnessId.trim()) out.harnessId = r.harnessId.trim();
  return out;
}

export function isEmptySetup(setup: AiSetup | undefined): boolean {
  const s = normalizeAiSetup(setup);
  return !s.disabledTools && !s.skills && !s.instructions && !s.harnessId;
}

// Égalité de contenu (le harnais appliqué ne compte pas).
export function sameSetupContent(a: AiSetup | undefined, b: AiSetup | undefined): boolean {
  const x = normalizeAiSetup(a);
  const y = normalizeAiSetup(b);
  const key = (s: AiSetup) => JSON.stringify([[...(s.disabledTools ?? [])].sort(), s.skills ?? [], s.instructions ?? '']);
  return key(x) === key(y);
}

// Modification faite par l'utilisatrice : le réglage n'est plus celui d'un harnais.
export function editAiSetup(setup: AiSetup | undefined, patch: Partial<Omit<AiSetup, 'harnessId'>>): AiSetup {
  const { harnessId: _drop, ...rest } = normalizeAiSetup(setup);
  void _drop;
  return normalizeAiSetup({ ...rest, ...patch });
}

export function setToolUnitEnabled(setup: AiSetup | undefined, id: AiToolUnitId, enabled: boolean): AiSetup {
  const off = new Set(normalizeAiSetup(setup).disabledTools ?? []);
  if (enabled) off.delete(id);
  else off.add(id);
  return editAiSetup(setup, { disabledTools: AI_TOOL_UNIT_IDS.filter((u) => off.has(u)) });
}

export function toggleSetupSkill(setup: AiSetup | undefined, relPath: string): AiSetup {
  const skills = normalizeAiSetup(setup).skills ?? [];
  return editAiSetup(setup, { skills: skills.includes(relPath) ? skills.filter((p) => p !== relPath) : [...skills, relPath] });
}

// Noms d'outils (vus par le modèle) coupés par ce réglage.
export function disabledToolNames(setup: AiSetup | undefined): Set<string> {
  const off = new Set(normalizeAiSetup(setup).disabledTools ?? []);
  return new Set(AI_TOOL_UNITS.filter((u) => off.has(u.id)).flatMap((u) => u.tools));
}

// Réglages du chat pour CE tour : la recherche web et les sources coupées
// par la conversation s'ajoutent à celles coupées dans les Paramètres
// (jamais l'inverse : une conversation ne réactive rien).
export function applySetupToChatSettings(settings: AiChatSettings, setup: AiSetup | undefined): AiChatSettings {
  const off = new Set(normalizeAiSetup(setup).disabledTools ?? []);
  if (off.size === 0) return settings;
  const next: AiChatSettings = { ...settings };
  const sources = AI_TOOL_UNITS.filter((u) => u.group === 'source' && off.has(u.id)).map((u) => u.id as 'tasks' | 'calendar' | 'graph');
  if (sources.length > 0) next.disabledSources = [...new Set([...(settings.disabledSources ?? []), ...sources])];
  if (off.has('web_search')) delete next.webSearch;
  return next;
}

// Dossier des skills (aiSkills.ts), normalisé : sans barres de bord, `/` partout,
// sans « .. » ni segment caché. Vide / invalide → dossier par défaut.
export const DEFAULT_SKILLS_FOLDER = 'Skills';

export function normalizeSkillsFolder(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_SKILLS_FOLDER;
  const segments = raw
    .trim()
    .split(/[\\/]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0 || segments.some((s) => s === '.' || s === '..' || s.startsWith('.'))) return DEFAULT_SKILLS_FOLDER;
  return segments.join('/');
}

//////// 3. Les harnais ////////////////////////////////////////////////////////

// Préréglage : outils + skills + consignes (+ modèle). Les harnais intégrés
// ne sont pas modifiables ; les siens sont dans `.123ecriture/ai-setup.json`.
export type AiHarness = {
  id: string;
  name: string;
  icon?: string;
  description?: string;
  // Modèle appliqué avec le harnais (comme le choix dans le sélecteur de modèle).
  model?: string;
  disabledTools?: AiToolUnitId[];
  skills?: string[];
  instructions?: string;
  updatedAt?: string;
  builtin?: boolean;
};

export const BUILTIN_HARNESSES: readonly AiHarness[] = [
  { id: 'builtin:standard', name: 'Standard', icon: '⚙️', description: 'Tous les outils permis par les réglages, aucune skill.', builtin: true },
  {
    id: 'builtin:coffre',
    name: 'Coffre seul',
    icon: '📚',
    description: 'Cherche et lit tes notes ; ni web, ni tâches, ni calendrier, ni graphe.',
    disabledTools: ['web_search', 'tasks', 'calendar', 'graph'],
    builtin: true,
  },
  { id: 'builtin:sans-outils', name: 'Sans outils', icon: '💭', description: 'Discussion pure : aucun outil, l’Assistant ne lit rien tout seul.', disabledTools: [...AI_TOOL_UNIT_IDS], builtin: true },
];

export function normalizeHarness(raw: unknown): AiHarness | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id.trim() : '';
  const name = typeof r.name === 'string' ? r.name.trim().slice(0, 60) : '';
  if (!id || !name || id.startsWith('builtin:')) return null;
  const setup = normalizeAiSetup(r);
  const out: AiHarness = { id, name };
  if (typeof r.icon === 'string' && r.icon.trim()) out.icon = r.icon.trim().slice(0, 4);
  if (typeof r.description === 'string' && r.description.trim()) out.description = r.description.trim().slice(0, 200);
  if (typeof r.model === 'string' && r.model.trim()) out.model = r.model.trim();
  if (setup.disabledTools) out.disabledTools = setup.disabledTools;
  if (setup.skills) out.skills = setup.skills;
  if (setup.instructions) out.instructions = setup.instructions;
  if (typeof r.updatedAt === 'string') out.updatedAt = r.updatedAt;
  return out;
}

export function allHarnesses(custom: readonly AiHarness[]): AiHarness[] {
  return [...BUILTIN_HARNESSES, ...custom];
}

export function findHarness(custom: readonly AiHarness[], id: string | undefined): AiHarness | undefined {
  return id ? allHarnesses(custom).find((h) => h.id === id) : undefined;
}

export function setupFromHarness(harness: AiHarness): AiSetup {
  return normalizeAiSetup({ disabledTools: harness.disabledTools, skills: harness.skills, instructions: harness.instructions, harnessId: harness.id });
}

export function newHarnessId(now = Date.now()): string {
  return `h-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function harnessFromSetup(name: string, setup: AiSetup | undefined, options: { id?: string; model?: string; now?: Date } = {}): AiHarness {
  const s = normalizeAiSetup(setup);
  const harness: AiHarness = { id: options.id ?? newHarnessId(), name: name.trim().slice(0, 60) || 'Harnais', updatedAt: (options.now ?? new Date()).toISOString() };
  if (s.disabledTools) harness.disabledTools = s.disabledTools;
  if (s.skills) harness.skills = s.skills;
  if (s.instructions) harness.instructions = s.instructions;
  if (options.model) harness.model = options.model;
  return harness;
}

//////// 4. Disponibilité et pastilles ///////////////////////////////////////

// Pourquoi un outil n'est PAS utilisable quoi qu'on fasse ici (réglages,
// permissions), ou null s'il l'est. Sert à griser l'interrupteur et à le dire.
export function toolUnavailableReason(unit: AiToolUnit, chat: AiChatSettings, gateway: AiGatewaySettings): string | null {
  if (!gateway.enabled) return 'L’IA est désactivée (Paramètres → 🤖 IA / Passerelle).';
  if (unit.group === 'web') {
    return chat.webSearch && chat.webSearch !== 'off' ? null : 'Désactivée dans Paramètres → 🤖 IA / Passerelle.';
  }
  if (gateway.permissions.read !== 'allow') return 'La permission « Lire » de la passerelle n’est pas accordée.';
  if (unit.id === 'search' && gateway.permissions.search !== 'allow') return 'La permission « Chercher » de la passerelle n’est pas accordée.';
  if (unit.group === 'source' && (chat.disabledSources ?? []).includes(unit.id as 'tasks' | 'calendar' | 'graph')) {
    return 'Désactivée dans Paramètres → 🤖 IA / Passerelle.';
  }
  if (unit.group === 'source' && gateway.allowedFolders.length > 0 && unit.id !== 'graph') {
    return 'Fermée dès que des dossiers autorisés sont définis.';
  }
  return null;
}

export type AiSetupPill = { key: string; icon: string; label: string; kind: 'harness' | 'tools' | 'skill' | 'instructions' };

// Pastilles près du champ : ce qui s'écarte du réglage « tout permis » (le
// harnais, les outils coupés, les skills et les consignes).
export function setupPills(setup: AiSetup | undefined, custom: readonly AiHarness[], skillNames: Readonly<Record<string, string>> = {}): AiSetupPill[] {
  const s = normalizeAiSetup(setup);
  const pills: AiSetupPill[] = [];
  const harness = findHarness(custom, s.harnessId);
  if (harness) pills.push({ key: `h:${harness.id}`, icon: harness.icon ?? '🧰', label: harness.name, kind: 'harness' });
  const off = s.disabledTools?.length ?? 0;
  if (off > 0) {
    const on = AI_TOOL_UNITS.length - off;
    pills.push({ key: 'tools', icon: '🛠', label: on === 0 ? 'Aucun outil' : `${on}/${AI_TOOL_UNITS.length} outils`, kind: 'tools' });
  }
  for (const path of s.skills ?? []) {
    const fallback = path.split('/').pop()?.replace(/\.mdx?$/i, '') ?? path;
    pills.push({ key: `s:${path}`, icon: '📘', label: skillNames[path] ?? fallback, kind: 'skill' });
  }
  if (s.instructions) pills.push({ key: 'instructions', icon: '📝', label: 'Consignes', kind: 'instructions' });
  return pills;
}
