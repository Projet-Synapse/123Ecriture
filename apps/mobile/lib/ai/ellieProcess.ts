// ✒️ 123ECRITURE — lib/ai/ellieProcess.ts — la « démarche » d'Ellie (étapes + raisonnement)
//////////////////////////////////////////////////////////////////////////////
//
// Quand Ellie cherche dans le coffre, lit une note, interroge le web ou
// réfléchit, chaque étape est notée ici : affichée en direct sous
// « Ellie écrit… », puis conservée (repliable) dans le message final.
// Module PUR : aucune dépendance React / réseau (ellieProcess.test.ts).
//
// Données sensibles : une étape ne garde qu'un LIBELLÉ et un court RÉSUMÉ
// du résultat (noms de notes, nombre de résultats), jamais le contenu lu.
// Le raisonnement du modèle est tronqué avant d'être enregistré.
//
//////////////////////////////////////////////////////////////////////////////

import { sourceResultDetail, sourceStepKind, sourceStepLabel } from './ellieSourceSteps';

export type EllieStepKind = 'vault_search' | 'vault_read' | 'vault_list' | 'web_search' | 'tasks' | 'calendar' | 'graph' | 'other';
export type EllieStepStatus = 'running' | 'done' | 'error' | 'denied';

export type EllieStep = {
  id: string;
  kind: EllieStepKind;
  label: string;
  // Résumé du résultat (jamais le contenu d'une note).
  detail?: string;
  status: EllieStepStatus;
};

// Ce qui est enregistré avec une réponse (ellieStore.ts).
export type EllieStoredProcess = {
  steps: EllieStep[];
  reasoning?: string;
};

// État en direct (runtime) : en plus, le raisonnement est-il en train d'arriver ?
export type EllieLiveProcess = {
  steps: EllieStep[];
  reasoning: string;
  reasoningLive: boolean;
};

export const ELLIE_STEPS_MAX = 12;
export const ELLIE_REASONING_STORED_MAX = 6000;
const DETAIL_MAX = 200;
const LABEL_MAX = 140;

const KINDS: EllieStepKind[] = ['vault_search', 'vault_read', 'vault_list', 'web_search', 'tasks', 'calendar', 'graph', 'other'];
const STATUSES: EllieStepStatus[] = ['running', 'done', 'error', 'denied'];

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

export function emptyLiveProcess(): EllieLiveProcess {
  return { steps: [], reasoning: '', reasoningLive: false };
}

// Libellé affiché pendant l'appel d'un outil.
export function stepForCall(id: string, name: string, args: Record<string, unknown>): EllieStep {
  // Tâches, calendrier, graphe (ellieSourceSteps.ts).
  const sourceKind = sourceStepKind(name);
  if (sourceKind) return { id, kind: sourceKind, label: sourceStepLabel(name, args) ?? name, status: 'running' };
  switch (name) {
    case 'search':
      return { id, kind: 'vault_search', label: `🔎 Recherche dans le coffre : « ${clip(argText(args, 'query'), 80)} »`, status: 'running' };
    case 'read_file':
      return { id, kind: 'vault_read', label: `📄 Lecture de « ${clip(baseName(argText(args, 'path')), 80)} »`, status: 'running' };
    case 'list_files': {
      const folder = argText(args, 'folder');
      return { id, kind: 'vault_list', label: folder ? `📁 Liste des fichiers de « ${clip(folder, 80)} »` : '📁 Liste des fichiers du coffre', status: 'running' };
    }
    case 'web_search':
      return { id, kind: 'web_search', label: `🌐 Recherche web : « ${clip(argText(args, 'query'), 80)} »`, status: 'running' };
    default:
      return { id, kind: 'other', label: `🛠 Outil « ${clip(name, 40)} »`, status: 'running' };
  }
}

export function webHost(url: string): string {
  const m = /^https?:\/\/([^/?#]+)/i.exec(url.trim());
  return (m?.[1] ?? url).replace(/^www\./i, '');
}

// Résumé court du résultat, pour l'étape terminée.
export function summarizeToolResult(name: string, text: string, isError: boolean): { status: EllieStepStatus; detail: string } {
  if (isError) {
    const denied = /^Refusé/i.test(text);
    return { status: denied ? 'denied' : 'error', detail: clip(text.replace(/^Refusé\s*:\s*/i, ''), DETAIL_MAX) };
  }
  if (sourceStepKind(name)) return { status: 'done', detail: sourceResultDetail(text, DETAIL_MAX) };
  if (name === 'search') {
    if (/^Aucun résultat/i.test(text)) return { status: 'done', detail: 'Aucun résultat' };
    const partial = /^ℹ️/.test(text);
    const paths = text.split('\n').filter((l) => l && !/^\s/.test(l) && !/^ℹ️/.test(l));
    const names = paths.slice(0, 3).map(baseName).join(', ');
    return { status: 'done', detail: `${paths.length} résultat${paths.length > 1 ? 's' : ''}${partial ? ' partiel' + (paths.length > 1 ? 's' : '') + ' (mot par mot)' : ''} : ${names}${paths.length > 3 ? '…' : ''}` };
  }
  if (name === 'read_file') {
    const truncated = /… \(tronqué\)\s*$/.test(text);
    return { status: 'done', detail: `${text.length.toLocaleString('fr-FR')} caractères lus${truncated ? ' (tronqué)' : ''}` };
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

export function statusIcon(status: EllieStepStatus): string {
  if (status === 'running') return '⏳';
  if (status === 'done') return '✓';
  if (status === 'denied') return '🔒';
  return '⚠️';
}

// Forme enregistrée : étapes bornées, étapes encore « en cours » (arrêt,
// fermeture de l'appli) marquées interrompues, raisonnement tronqué.
export function toStoredProcess(live: { steps: readonly EllieStep[]; reasoning?: string }): EllieStoredProcess | undefined {
  const steps = live.steps.slice(0, ELLIE_STEPS_MAX).map((s) =>
    s.status === 'running' ? { ...s, status: 'error' as const, detail: 'interrompu' } : { ...s },
  );
  const reasoning = (live.reasoning ?? '').trim();
  if (steps.length === 0 && !reasoning) return undefined;
  const out: EllieStoredProcess = { steps };
  if (reasoning) {
    out.reasoning = reasoning.length > ELLIE_REASONING_STORED_MAX ? `${reasoning.slice(0, ELLIE_REASONING_STORED_MAX)}\n… (tronqué)` : reasoning;
  }
  return out;
}

// Lecture tolérante d'un fichier de conversations (ellieStore.ts).
export function parseStoredProcess(raw: unknown): EllieStoredProcess | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rec = raw as { steps?: unknown; reasoning?: unknown };
  const steps: EllieStep[] = [];
  if (Array.isArray(rec.steps)) {
    for (const item of rec.steps.slice(0, ELLIE_STEPS_MAX)) {
      if (!item || typeof item !== 'object') continue;
      const s = item as Partial<EllieStep>;
      if (typeof s.label !== 'string' || !s.label.trim()) continue;
      steps.push({
        id: typeof s.id === 'string' ? s.id : `s${steps.length + 1}`,
        kind: KINDS.includes(s.kind as EllieStepKind) ? (s.kind as EllieStepKind) : 'other',
        label: clip(s.label, LABEL_MAX),
        detail: typeof s.detail === 'string' && s.detail.trim() ? clip(s.detail, DETAIL_MAX) : undefined,
        status: STATUSES.includes(s.status as EllieStepStatus) && s.status !== 'running' ? (s.status as EllieStepStatus) : 'done',
      });
    }
  }
  const reasoning = typeof rec.reasoning === 'string' && rec.reasoning.trim() ? rec.reasoning.slice(0, ELLIE_REASONING_STORED_MAX + 40) : undefined;
  if (steps.length === 0 && !reasoning) return undefined;
  return reasoning ? { steps, reasoning } : { steps };
}

export function processSummary(process: EllieStoredProcess): string {
  const n = process.steps.length;
  const parts: string[] = [];
  if (n > 0) parts.push(`${n} étape${n > 1 ? 's' : ''}`);
  if (process.reasoning) parts.push('réflexion');
  return parts.join(' + ');
}
