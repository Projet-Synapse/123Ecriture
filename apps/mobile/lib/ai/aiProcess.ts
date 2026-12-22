// ✒️ 123ECRITURE — lib/ai/aiProcess.ts — la « démarche » de l’Assistant (étapes + raisonnement)
//////////////////////////////////////////////////////////////////////////////
//
// Quand Assistant cherche dans le coffre, lit une note, interroge le web ou
// réfléchit, chaque étape est notée ici : affichée en direct sous
// « Assistant écrit… », puis conservée (repliable) dans le message final.
// Module PUR : aucune dépendance React / réseau (aiProcess.test.ts).
//
// Données sensibles : une étape ne garde qu'un LIBELLÉ et un court RÉSUMÉ
// du résultat (noms de notes, nombre de résultats), jamais le contenu lu.
// Le raisonnement du modèle est tronqué avant d'être enregistré.
//
//////////////////////////////////////////////////////////////////////////////

import type { AiServerEvent } from './aiClient';
import type { McpTrace } from './mcpCore';

export type AiStepKind = 'vault_search' | 'vault_read' | 'vault_list' | 'web_search' | 'tasks' | 'calendar' | 'graph' | 'server' | 'other';
export type AiStepStatus = 'running' | 'done' | 'error' | 'denied';

// Une ligne de la liste dépliable d'une étape : un chemin (cliquable) et,
// pour un dossier, un court complément (« 4 fichiers »).
export type AiStepEntry = { path: string; folder?: boolean; info?: string };
export type AiStepDenial = 'locked' | 'outside' | 'permission' | 'disabled' | 'other';

export type AiStep = {
  id: string;
  kind: AiStepKind;
  // Libellé complet, chemin exact compris (« 📄 Lecture : A/B.md (3 200 caractères, complet) »).
  label: string;
  // Libellé À L'ACTIF affiché tant que l'étape est en cours (« 📄 Lit la note A/B.md »).
  // Retiré dès que l'étape se termine : jamais enregistré.
  liveLabel?: string;
  // Résumé du résultat (jamais le contenu d'une note).
  detail?: string;
  status: AiStepStatus;
  // Cible principale (dossier listé, note lue), cliquable ; elle apparaît dans `label`.
  path?: string;
  folder?: boolean;
  // Chemins trouvés / listés (dépliable, plafonné) et nombre non conservés.
  entries?: AiStepEntry[];
  more?: number;
  // Recherche « mot par mot » (aucune note ne contenait tous les mots).
  relaxed?: boolean;
  truncated?: boolean;
  // Même appel déjà fait dans ce tour : résultat réutilisé, pas relancé.
  repeated?: boolean;
  denial?: AiStepDenial;
};

// Ce qui est enregistré avec une réponse (aiStore.ts).
export type AiStoredProcess = {
  steps: AiStep[];
  reasoning?: string;
};

// Ce que fait l'assistant À CET INSTANT (en-tête du message en cours) :
//   waiting   — requête envoyée, rien reçu encore (modèle qui charge, outil serveur) ;
//   analyzing — il relit les résultats des outils ;
//   thinking  — raisonnement en cours ;
//   calling   — il rédige un appel d'outil (flux d'arguments, ou appel écrit en texte) ;
//   tool      — l'app exécute un outil ;
//   writing   — il écrit sa réponse.
export type AiLivePhase = 'waiting' | 'analyzing' | 'thinking' | 'calling' | 'tool' | 'writing';

// État en direct (runtime) : en plus, le raisonnement est-il en train d'arriver ?
export type AiLiveProcess = {
  steps: AiStep[];
  reasoning: string;
  reasoningLive: boolean;
  phase: AiLivePhase;
};

export const AI_STEPS_MAX = 64;
export const AI_STEP_ENTRIES_MAX = 40;
export const AI_REASONING_STORED_MAX = 6000;
const DETAIL_MAX = 200;
const LABEL_MAX = 400;
const PATH_MAX = 300;

const KINDS: AiStepKind[] = ['vault_search', 'vault_read', 'vault_list', 'web_search', 'tasks', 'calendar', 'graph', 'server', 'other'];
const STATUSES: AiStepStatus[] = ['running', 'done', 'error', 'denied'];
const DENIALS: AiStepDenial[] = ['locked', 'outside', 'permission', 'disabled', 'other'];

function parseEntries(raw: unknown): AiStepEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: AiStepEntry[] = [];
  for (const item of raw.slice(0, AI_STEP_ENTRIES_MAX)) {
    if (!item || typeof item !== 'object') continue;
    const e = item as Partial<AiStepEntry>;
    if (typeof e.path !== 'string' || !e.path.trim()) continue;
    out.push({
      path: clip(e.path, PATH_MAX),
      ...(e.folder === true ? { folder: true } : {}),
      ...(typeof e.info === 'string' && e.info.trim() ? { info: clip(e.info, 60) } : {}),
    });
  }
  return out;
}

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

function argText(args: Record<string, unknown>, key: string): string {
  const v = args[key];
  return typeof v === 'string' ? v.trim() : '';
}

function baseName(path: string): string {
  return path.replace(/\\/g, '/').split('/').filter(Boolean).pop() ?? path;
}

export function emptyLiveProcess(): AiLiveProcess {
  return { steps: [], reasoning: '', reasoningLive: false, phase: 'waiting' };
}

// Phrase d'en-tête du message en cours, à la place du seul « … écrit… » :
// « Murphy réfléchit… », « Murphy consulte le coffre… », « Murphy écrit… ».
export function liveHeadline(subject: string, live: Pick<AiLiveProcess, 'phase' | 'steps'>): string {
  const verb = (() => {
    switch (live.phase) {
      case 'waiting':
        return 'attend la réponse du serveur';
      case 'analyzing':
        return 'analyse les résultats';
      case 'thinking':
        return 'réfléchit';
      case 'calling':
        return 'prépare un appel d’outil';
      case 'tool': {
        const running = [...live.steps].reverse().find((s) => s.status === 'running');
        if (running?.kind === 'web_search') return 'cherche sur le web';
        if (running?.kind === 'server') return 'attend un outil du serveur';
        if (running?.kind === 'vault_search' || running?.kind === 'vault_read' || running?.kind === 'vault_list') return 'consulte le coffre';
        return 'utilise un outil';
      }
      case 'writing':
        return 'écrit';
    }
  })();
  return `${subject} ${verb}…`;
}

//////// Libellés des étapes (un « présentateur » par outil) /////////////////

// Résultat d'un outil tel que la boucle de l’Assistant le voit : texte renvoyé au
// modèle + trace structurée (chemins, métadonnées — jamais le contenu).
export type AiToolOutcomeLike = { text: string; isError: boolean; trace?: McpTrace };

// Un outil sait dire ce qu'il fait (`start`, pendant l'appel) et ce qu'il a
// trouvé (`finish`, avec la trace). Les outils ajoutés plus tard (tâches,
// calendrier, graphe…) s'enregistrent avec registerStepPresenter ; à défaut,
// l'étape générique « 🛠 Outil … » + résumé du texte est utilisée.
export type AiStepPresenter = {
  start: (args: Record<string, unknown>) => Pick<AiStep, 'kind' | 'label'> & Partial<AiStep>;
  finish?: (outcome: AiToolOutcomeLike, args: Record<string, unknown>) => Partial<AiStep> | null;
};

const presenters = new Map<string, AiStepPresenter>();

export function registerStepPresenter(toolName: string, presenter: AiStepPresenter): void {
  presenters.set(toolName, presenter);
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('fr-FR')} ${n > 1 ? many : one}`;
}

const DENIAL_TEXT: Record<AiStepDenial, string> = {
  locked: '🔒 verrouillé pour l’IA',
  outside: '⛔ hors du périmètre autorisé',
  permission: '⛔ permission refusée dans les réglages de l’IA',
  disabled: '⛔ passerelle IA désactivée',
  other: '⛔ refusé',
};

function entriesOf(trace: McpTrace): Pick<AiStep, 'entries' | 'more'> {
  const all = trace.entries ?? [];
  const kept = all.slice(0, AI_STEP_ENTRIES_MAX).map((e) => ({
    path: clip(e.path, PATH_MAX),
    ...(e.folder ? { folder: true } : {}),
    ...(e.info ? { info: clip(e.info, 60) } : {}),
  }));
  const more = Math.max(0, Math.max(trace.total ?? 0, all.length) - kept.length);
  return kept.length > 0 ? { entries: kept, ...(more > 0 ? { more } : {}) } : {};
}

function deniedPatch(prefix: string, target: string, trace: McpTrace, text: string, folder: boolean): Partial<AiStep> {
  const kind = trace.denied?.kind ?? 'other';
  const reason = trace.denied?.reason ?? text.replace(/^Refusé\s*:\s*/i, '');
  return {
    status: 'denied',
    label: `${prefix}${target} → refusé`,
    detail: `${DENIAL_TEXT[kind]}${kind === 'other' ? ` : ${clip(reason, 120)}` : ''}`,
    denial: kind,
    ...(target ? { path: target, folder } : {}),
  };
}

const LIST_PREFIX = '📂 Liste du dossier : ';
const READ_PREFIX = '📄 Lecture : ';

registerStepPresenter('list_files', {
  start: (args) => {
    const folder = normalizePath(argText(args, 'folder'));
    return {
      kind: 'vault_list',
      label: `${LIST_PREFIX}${folder || 'racine du coffre'}`,
      liveLabel: folder ? `📂 Liste le dossier ${folder}` : '📂 Liste la racine du coffre',
      ...(folder ? { path: folder, folder: true } : {}),
    };
  },
  finish: (o, args) => {
    const t = o.trace;
    const folder = normalizePath(argText(args, 'folder'));
    const target = clip(t?.path ?? folder, PATH_MAX);
    const where = target || 'racine du coffre';
    const link = target ? { path: target, folder: true } : {};
    if (!t) return null;
    if (t.denied) return deniedPatch(LIST_PREFIX, target, t, o.text, true);
    if (t.notFound) {
      return {
        status: 'done',
        label: `${LIST_PREFIX}${where} → introuvable`,
        detail: t.entries?.length ? 'Dossiers proches proposés à l\'Assistant' : 'Dossier introuvable, vide ou non accessible',
        ...link,
        ...entriesOf(t),
      };
    }
    const total = t.total ?? 0;
    const notes = t.notes ?? 0;
    const folders = t.folders ?? 0;
    const parts = [plural(folders, 'dossier'), plural(notes, 'note')];
    // Liste à plat (passerelle, sans profondeur) : seul le total est fiable.
    if (t.depth === undefined) parts.length = 0;
    const details: string[] = [];
    if (t.depth && t.depth > 1) details.push(`${t.depth} niveaux`);
    if (t.truncated) details.push('liste tronquée (relancer sur un sous-dossier)');
    if (t.hidden) details.push(`${plural(t.hidden, 'élément masqué', 'éléments masqués')} (🔒 verrouillés pour l’IA)`);
    return {
      status: 'done',
      label: `${LIST_PREFIX}${where} → ${plural(total, 'élément')}${parts.length ? ` (${parts.join(', ')})` : ''}`,
      detail: details.join(' · ') || undefined,
      truncated: t.truncated || undefined,
      ...link,
      ...entriesOf(t),
    };
  },
});

registerStepPresenter('read_file', {
  start: (args) => {
    const path = normalizePath(argText(args, 'path'));
    return {
      kind: 'vault_read',
      label: `${READ_PREFIX}${path || '…'}`,
      liveLabel: path ? `📄 Lit la note ${path}` : '📄 Lit une note…',
      ...(path ? { path, folder: false } : {}),
    };
  },
  finish: (o, args) => {
    const t = o.trace;
    const asked = normalizePath(argText(args, 'path'));
    const target = clip(t?.path ?? asked, PATH_MAX);
    if (!t) return null;
    if (t.denied) return deniedPatch(READ_PREFIX, target, t, o.text, false);
    if (t.notFound) {
      return {
        status: 'error',
        label: `${READ_PREFIX}${target} → introuvable`,
        detail: t.entries?.length ? 'Notes aux noms proches proposées à l\'Assistant' : undefined,
        ...entriesOf(t),
      };
    }
    if (t.chars === undefined) return { status: 'error', label: `${READ_PREFIX}${target} → ${clip(o.text, 80)}`, path: target, folder: false };
    return {
      status: 'done',
      label: `${READ_PREFIX}${target} (${plural(t.chars, 'caractère')}, ${t.truncated ? 'tronqué' : 'complet'})`,
      detail: t.correctedFrom ? `Chemin corrigé (demandé : ${clip(t.correctedFrom, 120)})` : undefined,
      truncated: t.truncated || undefined,
      path: target,
      folder: false,
    };
  },
});

function formatReadSizeFr(chars: number): string {
  if (chars >= 1000) return `${(chars / 1000).toFixed(1).replace('.', ',')} ko`;
  return plural(chars, 'caractère');
}

registerStepPresenter('read_files', {
  start: (args) => {
    const folder = normalizePath(argText(args, 'folder'));
    const paths = Array.isArray(args.paths) ? args.paths.filter((p): p is string => typeof p === 'string' && p.trim().length > 0) : [];
    const target = folder || (paths.length > 0 ? plural(paths.length, 'fichier') : '');
    return {
      kind: 'vault_read',
      label: target ? `📚 Lecture groupée : ${target}` : '📚 Lecture groupée',
      liveLabel: folder ? `📚 Lit les notes de ${folder}` : paths.length > 0 ? `📚 Lit ${plural(paths.length, 'note')}…` : '📚 Lit plusieurs notes…',
      ...(folder ? { path: folder, folder: true } : {}),
    };
  },
  finish: (o, args) => {
    const t = o.trace;
    const folder = normalizePath(argText(args, 'folder'));
    const paths = Array.isArray(args.paths) ? args.paths.filter((p): p is string => typeof p === 'string' && p.trim().length > 0) : [];
    const target = clip(t?.path || folder || (paths.length > 0 ? plural(paths.length, 'fichier') : 'sélection'), PATH_MAX);
    if (!t) return null;
    if (t.denied) return deniedPatch('📚 Lecture groupée : ', target, t, o.text, Boolean(folder));
    if (t.notFound) {
      return {
        status: 'error',
        label: `📚 Lecture groupée : ${target} → introuvable`,
        detail: t.entries?.length ? 'Dossiers ou notes proches proposés à l’Assistant' : undefined,
        ...entriesOf(t),
      };
    }
    const total = t.total ?? 0;
    const chars = t.chars ?? 0;
    const details: string[] = [];
    if (t.correctedFrom) details.push(`Chemin corrigé (demandé : ${clip(t.correctedFrom, 120)})`);
    if (t.truncated) details.push('au moins une note tronquée');
    if (t.hidden) details.push(`${plural(t.hidden, 'élément masqué', 'éléments masqués')} (🔒 verrouillés pour l’IA)`);
    return {
      status: total > 0 ? 'done' : 'error',
      label: `📚 Lecture groupée : ${target} → ${plural(total, 'fichier lu', 'fichiers lus')}${chars > 0 ? ` (${formatReadSizeFr(chars)})` : ''}`,
      detail: details.join(' · ') || undefined,
      truncated: t.truncated || undefined,
      ...(folder ? { path: t.path || folder, folder: true } : {}),
      ...entriesOf(t),
    };
  },
});

registerStepPresenter('search', {
  start: (args) => {
    const q = clip(argText(args, 'query'), 80);
    return { kind: 'vault_search', label: `🔎 Recherche : « ${q} »`, liveLabel: q ? `🔎 Cherche « ${q} » dans le coffre` : '🔎 Cherche dans le coffre…' };
  },
  finish: (o, args) => {
    const t = o.trace;
    const q = clip(t?.query ?? argText(args, 'query'), 80);
    const prefix = `🔎 Recherche : « ${q} » → `;
    if (!t) return null;
    if (t.denied) return { ...deniedPatch(`🔎 Recherche : « ${q} »`, '', t, o.text, false), label: `${prefix}refusé` };
    const n = t.total ?? 0;
    return {
      status: 'done',
      label: `${prefix}${plural(n, 'résultat')}`,
      detail: t.relaxed && n > 0 ? 'Mot par mot : aucune note ne contient tous les mots' : n === 0 ? 'Aucun résultat' : undefined,
      relaxed: t.relaxed || undefined,
      ...entriesOf(t),
    };
  },
});

registerStepPresenter('web_search', {
  start: (args) => {
    const q = clip(argText(args, 'query'), 80);
    return { kind: 'web_search', label: `🌐 Recherche web : « ${q} »`, liveLabel: q ? `🌐 Cherche « ${q} » sur le web` : '🌐 Cherche sur le web…' };
  },
});

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

export function webHost(url: string): string {
  const m = /^https?:\/\/([^/?#]+)/i.exec(url.trim());
  return (m?.[1] ?? url).replace(/^www\./i, '');
}

// Étape affichée pendant l'appel d'un outil.
export function stepForCall(id: string, name: string, args: Record<string, unknown>): AiStep {
  const presenter = presenters.get(name);
  if (presenter) {
    const s = presenter.start(args);
    return { ...s, id, label: clip(s.label, LABEL_MAX), status: 'running' };
  }
  return { id, kind: 'other', label: `🛠 Outil « ${clip(name, 40)} »`, liveLabel: `🛠 Utilise l’outil « ${clip(name, 40)} »`, status: 'running' };
}

// Une étape qui se termine perd son libellé « à l'actif ».
function withoutLiveLabel(step: AiStep): AiStep {
  if (step.liveLabel === undefined) return step;
  const { liveLabel: _live, ...rest } = step;
  return rest;
}

// Étape terminée : libellé final (chemin exact, nombre d'éléments), liste
// dépliable, refus. `outcome.trace` absent (outil sans trace) : résumé du texte.
export function finishStep(step: AiStep, name: string, args: Record<string, unknown>, outcome: AiToolOutcomeLike): AiStep {
  const presenter = presenters.get(name);
  const patch = outcome.isError && !outcome.trace?.denied && !outcome.trace?.notFound ? null : presenter?.finish?.(outcome, args) ?? null;
  if (patch) return withoutLiveLabel({ ...step, ...patch, label: clip(patch.label ?? step.label, LABEL_MAX) });
  const summary = summarizeToolResult(name, outcome.text, outcome.isError);
  return withoutLiveLabel({ ...step, status: summary.status, detail: summary.detail });
}

// Résumé court du résultat À PARTIR DU TEXTE (outils sans trace, web, erreurs).
export function summarizeToolResult(name: string, text: string, isError: boolean): { status: AiStepStatus; detail: string } {
  if (isError) {
    const denied = /^Refusé/i.test(text);
    return { status: denied ? 'denied' : 'error', detail: clip(text.replace(/^Refusé\s*:\s*/i, ''), DETAIL_MAX) };
  }
  if (name === 'search') {
    if (/^Aucun résultat/i.test(text)) return { status: 'done', detail: 'Aucun résultat' };
    const partial = /^ℹ️/.test(text);
    const paths = text.split('\n').filter((l) => l && !/^\s/.test(l) && !/^ℹ️/.test(l));
    const names = paths.slice(0, 3).map(baseName).join(', ');
    return { status: 'done', detail: `${paths.length} résultat${paths.length > 1 ? 's' : ''}${partial ? ' partiel' + (paths.length > 1 ? 's' : '') + ' (mot par mot)' : ''} : ${names}${paths.length > 3 ? '…' : ''}` };
  }
  if (name === 'read_file') {
    const truncated = /… \(tronqué/.test(text);
    return { status: 'done', detail: `${text.length.toLocaleString('fr-FR')} caractères lus${truncated ? ' (tronqué)' : ''}` };
  }
  if (name === 'read_files') {
    const count = (text.match(/^=== .+ ===$/gm) ?? []).length;
    const truncated = /… \(tronqué/.test(text);
    return {
      status: 'done',
      detail: `${plural(count, 'fichier lu', 'fichiers lus')} (${formatReadSizeFr(text.length)})${truncated ? ', tronqué' : ''}`,
    };
  }
  if (name === 'list_files') {
    const lines = text.split('\n').filter((l) => l && !l.startsWith('…') && !l.startsWith('ℹ️'));
    const folders = lines.filter((l) => l.startsWith('📁')).length;
    const n = text.startsWith('(aucun fichier') ? 0 : lines.length - folders;
    const files = `${n} fichier${n > 1 ? 's' : ''}`;
    return { status: 'done', detail: folders > 0 ? `${folders} dossier${folders > 1 ? 's' : ''}${n > 0 ? `, ${files}` : ''}` : files };
  }
  if (name === 'web_search') {
    const urls = [...text.matchAll(/^\s+(https?:\/\/\S+)$/gm)].map((m) => webHost(m[1]));
    if (urls.length === 0) return { status: 'done', detail: 'Aucun résultat' };
    const unique = [...new Set(urls)];
    return { status: 'done', detail: `${urls.length} résultat${urls.length > 1 ? 's' : ''} : ${unique.slice(0, 3).join(', ')}${unique.length > 3 ? '…' : ''}` };
  }
  return { status: 'done', detail: clip(text, DETAIL_MAX) };
}

// Étape « déjà consulté » : même appel qu'un appel précédent du tour.
export function repeatedStep(base: AiStep): AiStep {
  return {
    ...withoutLiveLabel(base),
    label: clip(`↩️ Déjà consulté : ${base.label.replace(/^\S+\s+/, '')}`, LABEL_MAX),
    detail: 'Même appel déjà fait dans cette réponse : résultat réutilisé, pas relancé.',
    status: 'done',
    repeated: true,
  };
}

// 🔒 = verrouillé pour l'IA ; ⛔ = refus de la passerelle (dossier, permission…).
export function statusIcon(status: AiStepStatus, denial?: AiStepDenial): string {
  if (status === 'running') return '⏳';
  if (status === 'done') return '✓';
  if (status === 'denied') return denial && denial !== 'locked' ? '⛔' : '🔒';
  return '⚠️';
}

// Outil du SERVEUR (ex. Open WebUI) vu dans le flux : étape « 🛰 Outil serveur : … ».
// Même clé = même étape (un statut « en cours » puis « terminé » la met à jour).
export const AI_SERVER_STEPS_MAX = 8;

export function applyServerEvent(steps: readonly AiStep[], event: AiServerEvent): AiStep[] {
  const id = `srv-${event.key}`.slice(0, 80);
  const isTool = event.kind === 'source' ? event.tool : true;
  const label = clip(`${isTool ? '🛰 Outil serveur' : '📚 Source du serveur'} : ${event.label}`, LABEL_MAX);
  const status: AiStepStatus = event.kind === 'status' ? (event.error ? 'error' : event.done ? 'done' : 'running') : 'done';
  const detail = event.detail ? clip(event.detail, DETAIL_MAX) : undefined;
  const at = steps.findIndex((s) => s.id === id);
  const next: AiStep = { id, kind: 'server', label, status, ...(detail ? { detail } : {}) };
  if (at !== -1) return steps.map((s, i) => (i === at ? { ...s, ...next, ...(detail ? {} : { detail: s.detail }) } : s));
  if (steps.filter((s) => s.kind === 'server').length >= AI_SERVER_STEPS_MAX) return [...steps];
  return [...steps, next];
}

// Étape d'erreur ajoutée à la démarche quand le tour échoue (serveur injoignable,
// HTTP 4xx/5xx, flux coupé…) : visible aussi dans la démarche enregistrée.
export function withErrorStep<T extends { steps: readonly AiStep[]; reasoning?: string }>(live: T, message: string): { steps: AiStep[]; reasoning?: string } {
  const step: AiStep = {
    id: `err${live.steps.length + 1}`,
    kind: 'other',
    label: '🛑 Erreur : la réponse s’est arrêtée',
    detail: clip(message, DETAIL_MAX),
    status: 'error',
  };
  return { steps: [...live.steps, step], ...(live.reasoning ? { reasoning: live.reasoning } : {}) };
}

// Forme enregistrée : étapes bornées, étapes encore « en cours » (arrêt,
// fermeture de l'appli) marquées interrompues, raisonnement tronqué.
export function toStoredProcess(live: { steps: readonly AiStep[]; reasoning?: string }): AiStoredProcess | undefined {
  const steps = live.steps.slice(0, AI_STEPS_MAX).map((s) => {
    const kept = withoutLiveLabel(s.entries ? { ...s, entries: s.entries.slice(0, AI_STEP_ENTRIES_MAX) } : { ...s });
    return s.status === 'running' ? { ...kept, status: 'error' as const, detail: 'interrompu' } : kept;
  });
  const reasoning = (live.reasoning ?? '').trim();
  if (steps.length === 0 && !reasoning) return undefined;
  const out: AiStoredProcess = { steps };
  if (reasoning) {
    out.reasoning = reasoning.length > AI_REASONING_STORED_MAX ? `${reasoning.slice(0, AI_REASONING_STORED_MAX)}\n… (tronqué)` : reasoning;
  }
  return out;
}

// Démarches enregistrées avant le renommage « Assistant » → « Assistant » :
// on affiche le nouveau nom, sans réécrire le fichier.
function renameLegacyAiDetail(detail: string): string {
  return detail.replace(/\bpropos(és|ées) à l’Assistant\b/, "propos$1 à l'Assistant");
}

// Lecture tolérante d'un fichier de conversations (aiStore.ts).
export function parseStoredProcess(raw: unknown): AiStoredProcess | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rec = raw as { steps?: unknown; reasoning?: unknown };
  const steps: AiStep[] = [];
  if (Array.isArray(rec.steps)) {
    for (const item of rec.steps.slice(0, AI_STEPS_MAX)) {
      if (!item || typeof item !== 'object') continue;
      const s = item as Partial<AiStep>;
      if (typeof s.label !== 'string' || !s.label.trim()) continue;
      const entries = parseEntries(s.entries);
      steps.push({
        id: typeof s.id === 'string' ? s.id : `s${steps.length + 1}`,
        kind: KINDS.includes(s.kind as AiStepKind) ? (s.kind as AiStepKind) : 'other',
        label: clip(s.label, LABEL_MAX),
        detail: typeof s.detail === 'string' && s.detail.trim() ? clip(renameLegacyAiDetail(s.detail), DETAIL_MAX) : undefined,
        status: STATUSES.includes(s.status as AiStepStatus) && s.status !== 'running' ? (s.status as AiStepStatus) : 'done',
        ...(typeof s.path === 'string' && s.path.trim() ? { path: clip(s.path, PATH_MAX), folder: s.folder === true } : {}),
        ...(entries.length > 0 ? { entries } : {}),
        ...(typeof s.more === 'number' && s.more > 0 ? { more: Math.floor(s.more) } : {}),
        ...(s.relaxed === true ? { relaxed: true } : {}),
        ...(s.truncated === true ? { truncated: true } : {}),
        ...(s.repeated === true ? { repeated: true } : {}),
        ...(DENIALS.includes(s.denial as AiStepDenial) ? { denial: s.denial as AiStepDenial } : {}),
      });
    }
  }
  const reasoning = typeof rec.reasoning === 'string' && rec.reasoning.trim() ? rec.reasoning.slice(0, AI_REASONING_STORED_MAX + 40) : undefined;
  if (steps.length === 0 && !reasoning) return undefined;
  return reasoning ? { steps, reasoning } : { steps };
}

export function processSummary(process: AiStoredProcess): string {
  const n = process.steps.length;
  const parts: string[] = [];
  if (n > 0) {
    const denied = process.steps.filter((s) => s.status === 'denied').length;
    const errors = process.steps.filter((s) => s.status === 'error').length;
    const issues = [denied > 0 ? `${denied} refus` : '', errors > 0 ? `${errors} erreur${errors > 1 ? 's' : ''}` : ''].filter(Boolean);
    parts.push(`${n} étape${n > 1 ? 's' : ''}${issues.length > 0 ? ` (${issues.join(', ')})` : ''}`);
  }
  if (process.reasoning) parts.push('réflexion');
  return parts.join(' + ');
}

//////// Mémoire des consultations (chemins seulement) ///////////////////////

// Chemins déjà consultés dans une suite d'étapes (dossiers listés, notes lues),
// sans doublon. JAMAIS de contenu : uniquement ce que la démarche a gardé.
export function consultedPaths(processes: readonly (AiStoredProcess | undefined | null)[], max = 12): { folders: string[]; notes: string[] } {
  const folders: string[] = [];
  const notes: string[] = [];
  for (const p of processes) {
    for (const s of p?.steps ?? []) {
      if (s.status !== 'done' || s.repeated) continue;
      if (s.kind === 'vault_list' && s.path && !folders.includes(s.path)) folders.push(s.path);
      if (s.kind === 'vault_read') {
        if (s.path && !s.folder && !notes.includes(s.path)) notes.push(s.path);
        for (const e of s.entries ?? []) {
          if (!e.folder && e.path && !notes.includes(e.path)) notes.push(e.path);
        }
      }
    }
  }
  return { folders: folders.slice(-max), notes: notes.slice(-max) };
}

// Bloc ajouté au prompt système d'un tour : ce qu'Assistant a déjà regardé plus
// tôt dans la conversation (elle ne revoit pas les résultats d'outils).
export function consultedPrompt(processes: readonly (AiStoredProcess | undefined | null)[]): string {
  const { folders, notes } = consultedPaths(processes);
  if (folders.length === 0 && notes.length === 0) return '';
  const lines = ['Déjà consulté plus tôt dans cette conversation (chemins seulement, tu n’en revois pas le contenu : relis une note si tu en as besoin) :'];
  if (folders.length > 0) lines.push(`Dossiers listés : ${folders.join(' ; ')}`);
  if (notes.length > 0) lines.push(`Notes lues : ${notes.join(' ; ')}`);
  return lines.join('\n');
}

// Réponse de secours quand le modèle ne produit rien après ses recherches
// (limite atteinte, modèle qui s'obstine à appeler des outils) : ce qui a été
// consulté, sans inventer de contenu.
export function fallbackSummary(steps: readonly AiStep[], reason: 'limit' | 'empty'): string {
  const done = steps.filter((s) => !s.repeated);
  const head =
    reason === 'limit'
      ? 'J’ai atteint ma limite d’appels d’outils avant de pouvoir rédiger une vraie réponse. Voici ce que j’ai consulté :'
      : 'Je n’ai pas réussi à rédiger de réponse après mes recherches. Voici ce que j’ai consulté :';
  const lines = done.map((s) => `- ${s.label}${s.detail && s.status !== 'done' ? ` (${s.detail})` : ''}`);
  const readNotePaths: string[] = [];
  for (const s of done) {
    if (s.kind !== 'vault_read' || s.status !== 'done') continue;
    if (s.path && !s.folder) readNotePaths.push(s.path);
    for (const e of s.entries ?? []) {
      if (!e.folder && e.path) readNotePaths.push(e.path);
    }
  }
  const links = [...new Set(readNotePaths)].map((p) => `[[${baseName(p).replace(/\.mdx?$/i, '')}]]`);
  return [head, ...lines, ...(links.length > 0 ? [`Notes lues : ${links.join(', ')}.`] : []), 'Dis-moi quelle note ou quel dossier approfondir et je continue.'].join('\n');
}
