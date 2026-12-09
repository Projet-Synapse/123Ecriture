// ✒️ 123ECRITURE — lib/ai/ellieSuggestions.ts — analyse d'une note par Ellie (ampoule)
//////////////////////////////////////////////////////////////////////////////
//
// Demande d'analyse de la note ouverte (bouton 💡) : prompt, découpage
// de la réponse (ouverture + idées), toasts, et règle d'accès (IA
// activée, fichier non verrouillé). Module PUR, testé
// (ellieSuggestions.test.ts).
//
//////////////////////////////////////////////////////////////////////////////

import { MAX_TOASTS } from '../notify/notifyCore';
import { decideAiAction, type AiGatewaySettings } from './aiPolicy';

export const ELLIE_ANALYZE_PROMPT =
  'Lis la note jointe. Réponds en français, clairement et sans pathos, dans le ton déjà donné par tes instructions. N’écris pas dans le fichier : tu proposes seulement.\n\n' +
  'Commence par une courte ouverture — un bonjour, ou ce que tu as remarqué dans le texte — en quelques phrases, sans puce.\n\n' +
  'Ensuite, donne tes idées en liste à puces Markdown, une idée par puce. Chaque puce est concrète et justifiée (structure, clarté, style, trous, enchaînements) : dis pourquoi ça aiderait, pas seulement quoi faire.';

export const ELLIE_SUGGESTION_PREVIEW_CHARS = 180;

const ITEM_START = /^\s*(?:[-*•+]|\d+[.)])\s+/;

export function parseEllieSuggestions(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const items: string[] = [];
  let current = '';
  for (const line of trimmed.split(/\n/)) {
    if (ITEM_START.test(line)) {
      if (current.trim()) items.push(current.trim());
      current = line.replace(ITEM_START, '');
    } else if (current) {
      current = `${current}\n${line.trimEnd()}`;
    }
  }
  if (current.trim()) items.push(current.trim());
  if (items.length > 0) return items.map((item) => item.trim()).filter(Boolean);
  return trimmed
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

export type EllieAnalysis = {
  commentary: string | null;
  suggestions: string[];
};

export type EllieAnalysisToast = {
  message: string;
  body: string;
};

function previewText(text: string): string {
  return text.length > ELLIE_SUGGESTION_PREVIEW_CHARS ? `${text.slice(0, ELLIE_SUGGESTION_PREVIEW_CHARS - 3)}…` : text;
}

// Sépare l'ouverture (texte avant la première puce) des idées en liste.
// Sans puce : le premier paragraphe est l'ouverture, les suivants des idées.
export function parseEllieAnalysis(text: string): EllieAnalysis {
  const trimmed = text.trim();
  if (!trimmed) return { commentary: null, suggestions: [] };
  const lines = trimmed.split(/\n/);
  const firstItem = lines.findIndex((line) => ITEM_START.test(line));
  if (firstItem === -1) {
    const paragraphs = trimmed.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
    if (paragraphs.length <= 1) return { commentary: paragraphs[0] ?? null, suggestions: [] };
    return { commentary: paragraphs[0], suggestions: paragraphs.slice(1) };
  }
  const commentary = lines.slice(0, firstItem).join('\n').trim() || null;
  return { commentary, suggestions: parseEllieSuggestions(lines.slice(firstItem).join('\n')) };
}

// Au plus MAX_TOASTS bulles (plafond de la file). S'il y a une ouverture,
// elle prend la première place ; les idées suivent, avec « … et N autres ».
export function ellieAnalysisToasts(analysis: EllieAnalysis, maxToasts = MAX_TOASTS): EllieAnalysisToast[] {
  const toasts: EllieAnalysisToast[] = [];
  if (analysis.commentary) {
    const full = [analysis.commentary, ...analysis.suggestions.map((s) => `- ${s}`)].join('\n\n');
    toasts.push({ message: previewText(analysis.commentary), body: full });
  }
  const suggestions = analysis.suggestions;
  if (suggestions.length === 0) return toasts;
  const slots = Math.max(1, maxToasts - toasts.length);
  const overflow = suggestions.length > slots;
  const shown = overflow ? suggestions.slice(0, Math.max(0, slots - 1)) : suggestions;
  for (const suggestion of shown) {
    toasts.push({ message: previewText(suggestion), body: suggestion });
  }
  if (overflow) {
    toasts.push({
      message: `… et ${suggestions.length - shown.length} autres suggestions — ouvrir dans l'Assistant`,
      body: suggestions.map((s) => `- ${s}`).join('\n'),
    });
  }
  return toasts;
}

export function canRequestEllieAnalysis(
  gateway: AiGatewaySettings,
  lockedPaths: readonly string[],
  relPath: string | undefined,
): { ok: true } | { ok: false; reason: string } {
  if (!gateway.enabled) {
    return { ok: false, reason: 'L’IA n’est pas activée. Va dans Paramètres → 🤖 IA / Passerelle.' };
  }
  if (!relPath) return { ok: false, reason: 'Aucune note ouverte.' };
  const decision = decideAiAction(gateway, lockedPaths, { action: 'read', path: relPath });
  if (decision.decision !== 'allow') return { ok: false, reason: decision.reason };
  return { ok: true };
}

// File d'attente d'une suggestion à montrer dans le panneau Ellie : si le
// panneau n'est pas encore monté (onglet fermé), le texte est conservé et
// consommé à l'abonnement.
const suggestionListeners = new Set<(text: string) => void>();
let pendingSuggestion: string | null = null;

export function queueEllieSuggestion(text: string): void {
  const body = text.trim();
  if (!body) return;
  if (suggestionListeners.size === 0) {
    pendingSuggestion = body;
    return;
  }
  pendingSuggestion = null;
  // Un seul destinataire : éviter d'ajouter deux fois le même message si
  // le panneau sidebar et la feuille mobile sont montés ensemble.
  const listener = [...suggestionListeners].at(-1);
  listener?.(body);
}

export function subscribeEllieSuggestion(listener: (text: string) => void): () => void {
  suggestionListeners.add(listener);
  if (pendingSuggestion) {
    const queued = pendingSuggestion;
    pendingSuggestion = null;
    listener(queued);
  }
  return () => {
    suggestionListeners.delete(listener);
  };
}
