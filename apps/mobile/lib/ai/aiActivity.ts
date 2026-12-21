// ✒️ 123ECRITURE — lib/ai/aiActivity.ts — helpers purs de vérification d'activité réelle de l'IA
//////////////////////////////////////////////////////////////////////////////
//
// Calcule les compteurs, filtres, résumés factuels et fusion multi-coffres
// du journal d'activité de la passerelle IA (MCP LAN + Assistant intégré),
// ainsi que le résumé vérifié des outils exécutés sur une réponse d'Ellie.
//
// Module PUR (aucun import Node / React / RN) — testé dans aiActivity.test.ts.
//
//////////////////////////////////////////////////////////////////////////////

import { AI_JOURNAL_MAX, type AiJournalEntry, type AiJournalSource } from './aiPolicy';
export type EllieStepLike = {
  id: string;
  label: string;
  detail?: string;
  status: 'running' | 'done' | 'error' | 'denied';
  repeated?: boolean;
};

export type AiActivityFilter = 'all' | 'reads' | 'writes' | 'issues';

export const AI_ACTIVITY_FILTERS: { id: AiActivityFilter; label: string }[] = [
  { id: 'all', label: 'Tout' },
  { id: 'reads', label: 'Lectures' },
  { id: 'writes', label: 'Écritures' },
  { id: 'issues', label: 'Refus / Erreurs' },
];

export type AiActivityStats = {
  total: number;
  reads: number;
  writes: number;
  pending: number;
  issues: number;
};

const WRITE_ACTIONS = new Set<AiJournalEntry['action']>(['create', 'edit', 'move', 'delete', 'template', 'format']);
const READ_ACTIONS = new Set<AiJournalEntry['action']>(['read', 'search']);

export function isWriteJournalAction(action: AiJournalEntry['action']): boolean {
  return WRITE_ACTIONS.has(action);
}

export function isReadJournalAction(action: AiJournalEntry['action']): boolean {
  return READ_ACTIONS.has(action);
}

export function computeAiActivityStats(entries: readonly AiJournalEntry[]): AiActivityStats {
  let reads = 0;
  let writes = 0;
  let pending = 0;
  let issues = 0;
  for (const e of entries) {
    if (e.decision === 'ask') {
      pending += 1;
    } else if (e.decision === 'deny' || e.decision === 'error') {
      issues += 1;
    } else if (e.decision === 'allow') {
      if (isWriteJournalAction(e.action)) writes += 1;
      else if (isReadJournalAction(e.action)) reads += 1;
    }
  }
  return { total: entries.length, reads, writes, pending, issues };
}

export function filterAiActivity(entries: readonly AiJournalEntry[], filter: AiActivityFilter): AiJournalEntry[] {
  if (filter === 'all') return [...entries];
  if (filter === 'reads') return entries.filter((e) => isReadJournalAction(e.action));
  if (filter === 'writes') return entries.filter((e) => isWriteJournalAction(e.action));
  return entries.filter((e) => e.decision === 'deny' || e.decision === 'error');
}

export function inferJournalSource(entry: AiJournalEntry): AiJournalSource {
  if (entry.source === 'mcp' || entry.source === 'assistant') return entry.source;
  if (entry.action === 'auth') return 'mcp';
  if (entry.client && /(\d{1,3}\.){3}\d{1,3}|::1|mcp/i.test(entry.client)) return 'mcp';
  return 'assistant';
}

export function formatJournalToolLabel(entry: AiJournalEntry): string {
  if (entry.tool) return entry.tool;
  if (entry.action === 'auth') return 'auth';
  return entry.action;
}

export function formatJournalProof(entry: AiJournalEntry): string {
  return entry.resultSummary || entry.reason || '';
}

export function formatNumberFr(n: number): string {
  const rounded = Math.max(0, Math.round(n));
  return String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

export function formatActivityTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return iso;
  }
}

export function formatActivityDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return d.toLocaleString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

// Fusionne les journaux de plusieurs coffres (plus récent en premier), sans doublons, borné.
export function mergeAiJournals(lists: readonly (readonly AiJournalEntry[])[], max = AI_JOURNAL_MAX): AiJournalEntry[] {
  const flat: AiJournalEntry[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    for (const entry of list) {
      const key = [
        entry.at,
        entry.action,
        entry.tool ?? '',
        entry.vault ?? '',
        entry.path,
        entry.decision,
        entry.resultSummary ?? entry.reason,
      ].join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      flat.push(entry);
    }
  }
  flat.sort((a, b) => b.at.localeCompare(a.at));
  return flat.slice(0, max);
}

export type AssistantToolActivityItem = {
  id: string;
  label: string;
  detail?: string;
  status: EllieStepLike['status'];
};

export type AssistantToolActivitySummary = {
  total: number;
  verifiedCount: number;
  deniedCount: number;
  errorCount: number;
  badgeText: string;
  items: AssistantToolActivityItem[];
};

// Résume les outils réellement exécutés pendant un tour de l'assistant intégré.
export function summarizeAssistantTools(steps: readonly EllieStepLike[] | undefined): AssistantToolActivitySummary {
  const realSteps = (steps ?? []).filter((s) => !s.repeated && s.status !== 'running');
  let verifiedCount = 0;
  let deniedCount = 0;
  let errorCount = 0;
  const items: AssistantToolActivityItem[] = [];

  for (const step of realSteps) {
    if (step.status === 'done') verifiedCount += 1;
    else if (step.status === 'denied') deniedCount += 1;
    else if (step.status === 'error') errorCount += 1;
    items.push({
      id: step.id,
      label: step.label,
      ...(step.detail ? { detail: step.detail } : {}),
      status: step.status,
    });
  }

  const total = realSteps.length;
  let badgeText: string;
  if (total === 0) {
    badgeText = 'ℹ️ Aucun outil appelé (réponse sans accès aux coffres)';
  } else if (verifiedCount > 0 && deniedCount === 0 && errorCount === 0) {
    badgeText = '✅ ' + verifiedCount + ' outil' + (verifiedCount > 1 ? 's' : '') + ' vérifié' + (verifiedCount > 1 ? 's' : '');
  } else if (verifiedCount > 0) {
    const issues = deniedCount + errorCount;
    badgeText =
      '✅ ' +
      verifiedCount +
      ' outil' +
      (verifiedCount > 1 ? 's' : '') +
      ' vérifié' +
      (verifiedCount > 1 ? 's' : '') +
      ' · ' +
      issues +
      ' refus/erreur' +
      (issues > 1 ? 's' : '');
  } else {
    badgeText = '⛔ ' + total + ' appel' + (total > 1 ? 's' : '') + ' refusé' + (total > 1 ? 's' : '') + ' ou en erreur';
  }

  return { total, verifiedCount, deniedCount, errorCount, badgeText, items };
}
