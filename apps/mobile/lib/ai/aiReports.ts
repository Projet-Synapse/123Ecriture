// ✒️ 123ECRITURE — lib/ai/aiReports.ts — signalement des réponses de l'Assistant et rapports
//////////////////////////////////////////////////////////////////////////////
//
// Marianne signale la dernière réponse de l'Assistant (⚑ Signaler) en cochant
// un ou plusieurs types de faute, avec un détail facultatif. L'Assistant
// examine alors lui-même ce qui s'est passé (tour silencieux, voir
// aiRuntime.ts) et écrit un rapport. Le rapport est rangé dans le stockage
// PRIVÉ de l'appli (aiReportStorage.ts) : jamais dans le coffre, jamais
// synchronisé. La réponse est ensuite régénérée en tenant compte du rapport,
// et les leçons des derniers rapports sont rappelées, en court et borné, dans
// le prompt système des tours suivants.
//
// Module PUR (aucun accès disque ni réseau) : types, normalisation tolérante,
// construction des consignes d'examen / de régénération / de rappel, lecture
// du rapport produit par l'IA.
//
//////////////////////////////////////////////////////////////////////////////

import type { AiStoredProcess } from './aiProcess';

export const AI_REPORT_KINDS = [
  { id: 'hallucination', label: 'Hallucination', hint: 'Personnage, lieu, fait ou contenu qui n’existe pas dans la source.' },
  { id: 'source_mal_citee', label: 'Source mal citée', hint: 'Note citée qui ne dit pas cela, ou citation attribuée à la mauvaise note.' },
  { id: 'coffre_mal_interprete', label: 'Contenu du coffre mal interprété', hint: 'Une note lue, mais comprise ou restituée de travers.' },
  { id: 'consigne_ignoree', label: 'Consigne ignorée', hint: 'La demande ou une règle de l’IA n’a pas été respectée.' },
  { id: 'forme_negligee', label: 'Forme négligée', hint: 'Incohérences de détails, mise en forme cassée, langue incorrecte.' },
] as const;

export type AiReportKind = (typeof AI_REPORT_KINDS)[number]['id'];

const KIND_IDS: readonly string[] = AI_REPORT_KINDS.map((k) => k.id);

export function isAiReportKind(value: unknown): value is AiReportKind {
  return typeof value === 'string' && KIND_IDS.includes(value);
}

export function aiReportKindLabel(id: AiReportKind): string {
  return AI_REPORT_KINDS.find((k) => k.id === id)?.label ?? id;
}

export type AiReportReview = {
  constat: string;
  cause: string;
  correction: string;
};

export type AiReport = {
  id: string;
  at: string;
  vaultId: string;
  conversationId: string;
  messageId: string;
  // Variante affichée au moment du signalement (0 si la réponse n'a pas de variantes).
  variantIndex: number;
  userRequest: string;
  faultyAnswer: string;
  kinds: AiReportKind[];
  detail?: string;
  // Chemins consultés par l'Assistant pour cette réponse (démarche), sans contenu.
  sources: string[];
  review?: AiReportReview;
  // Leçon courte rappelée aux tours suivants.
  lesson: string;
  status: 'done' | 'review_failed';
};

export const AI_REPORTS_MAX = 200;
export const AI_REPORT_DETAIL_MAX = 1000;
export const AI_REPORT_TEXT_MAX = 6000;
const REQUEST_MAX = 3000;
const REVIEW_FIELD_MAX = 1500;
export const AI_REPORT_LESSON_MAX = 280;
const SOURCES_MAX = 30;

// Rappel des leçons : court et borné pour ne pas gonfler le contexte.
export const AI_LESSONS_MAX = 6;
export const AI_LESSONS_CHARS_MAX = 1500;

function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function normalizeReportKinds(raw: unknown): AiReportKind[] {
  if (!Array.isArray(raw)) return [];
  const out: AiReportKind[] = [];
  for (const item of raw) if (isAiReportKind(item) && !out.includes(item)) out.push(item);
  return out;
}

export function newAiReportId(now = Date.now()): string {
  return `rep_${now.toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`;
}

// Chemins consultés pendant la réponse (lectures, résultats de recherche…), dédoublonnés.
export function sourcesFromProcess(process: AiStoredProcess | undefined | null): string[] {
  const out: string[] = [];
  const add = (p: unknown) => {
    if (typeof p !== 'string') return;
    const s = p.trim();
    if (s && !out.includes(s) && out.length < SOURCES_MAX) out.push(s);
  };
  for (const step of process?.steps ?? []) {
    if (step.status === 'denied' || step.status === 'error') continue;
    add(step.path);
    for (const entry of step.entries ?? []) add(entry.path);
  }
  return out;
}

export function normalizeAiReport(raw: unknown): AiReport | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id).trim();
  const kinds = normalizeReportKinds(r.kinds);
  if (!id || kinds.length === 0) return null;
  const reviewRaw = r.review && typeof r.review === 'object' ? (r.review as Record<string, unknown>) : null;
  const review = reviewRaw
    ? { constat: clip(str(reviewRaw.constat), REVIEW_FIELD_MAX), cause: clip(str(reviewRaw.cause), REVIEW_FIELD_MAX), correction: clip(str(reviewRaw.correction), REVIEW_FIELD_MAX) }
    : undefined;
  const detail = clip(str(r.detail), AI_REPORT_DETAIL_MAX);
  const status = r.status === 'review_failed' ? 'review_failed' : 'done';
  return {
    id,
    at: str(r.at),
    vaultId: str(r.vaultId) || 'default',
    conversationId: str(r.conversationId),
    messageId: str(r.messageId),
    variantIndex: typeof r.variantIndex === 'number' && Number.isInteger(r.variantIndex) && r.variantIndex >= 0 ? r.variantIndex : 0,
    userRequest: clip(str(r.userRequest), REQUEST_MAX),
    faultyAnswer: clip(str(r.faultyAnswer), AI_REPORT_TEXT_MAX),
    kinds,
    ...(detail ? { detail } : {}),
    sources: Array.isArray(r.sources) ? r.sources.filter((s): s is string => typeof s === 'string' && s.trim() !== '').slice(0, SOURCES_MAX) : [],
    ...(review && status === 'done' ? { review } : {}),
    lesson: clip(str(r.lesson), AI_REPORT_LESSON_MAX),
    status,
  };
}

// Lecture tolérante : fichier absent ou corrompu → liste vide, jamais d'erreur.
export function parseAiReports(text: string | null | undefined): AiReport[] {
  if (!text || !text.trim()) return [];
  try {
    const data = JSON.parse(text) as unknown;
    const list = Array.isArray(data) ? data : data && typeof data === 'object' && Array.isArray((data as { reports?: unknown }).reports) ? (data as { reports: unknown[] }).reports : [];
    const out: AiReport[] = [];
    for (const item of list) {
      const report = normalizeAiReport(item);
      if (report && !out.some((r) => r.id === report.id)) out.push(report);
    }
    return out.slice(-AI_REPORTS_MAX);
  } catch {
    return [];
  }
}

export function serializeAiReports(reports: readonly AiReport[]): string {
  return JSON.stringify({ version: 1, reports: reports.slice(-AI_REPORTS_MAX) }, null, 2);
}

export function addAiReport(reports: readonly AiReport[], report: AiReport): AiReport[] {
  return [...reports.filter((r) => r.id !== report.id), report].slice(-AI_REPORTS_MAX);
}

export function removeAiReport(reports: readonly AiReport[], id: string): AiReport[] {
  return reports.filter((r) => r.id !== id);
}

// Les plus récents d'abord, pour l'affichage.
export function sortAiReportsNewestFirst(reports: readonly AiReport[]): AiReport[] {
  return [...reports].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

function kindsLine(kinds: readonly AiReportKind[]): string {
  return kinds.map(aiReportKindLabel).join(', ');
}

function sourcesLine(sources: readonly string[]): string {
  return sources.length > 0 ? sources.map((s) => `« ${s} »`).join(', ') : 'aucune source notée';
}

export type AiReportSignal = {
  kinds: readonly AiReportKind[];
  detail?: string;
  userRequest: string;
  faultyAnswer: string;
  sources: readonly string[];
};

// Consigne du tour d'examen (silencieux, hors conversation). Méthode, pas contenu.
export function buildReviewPrompt(signal: AiReportSignal): string {
  const detail = signal.detail?.trim();
  return [
    'EXAMEN D’UN SIGNALEMENT — ce message n’est pas une demande de l’utilisatrice : elle a signalé ta dernière réponse comme fautive.',
    'Ta tâche : examiner toi-même ce qui s’est passé, en vérifiant dans le coffre (outils de lecture) ce que tu avances. Tu ne modifies rien.',
    '',
    `Demande de l’utilisatrice :\n${clip(signal.userRequest, REQUEST_MAX) || '(notes jointes seulement)'}`,
    '',
    `Ta réponse signalée :\n${clip(signal.faultyAnswer, AI_REPORT_TEXT_MAX)}`,
    '',
    `Types de faute cochés : ${kindsLine(signal.kinds)}.`,
    detail ? `Précision de l’utilisatrice : ${clip(detail, AI_REPORT_DETAIL_MAX)}` : '',
    `Sources consultées pour cette réponse : ${sourcesLine(signal.sources)}.`,
    '',
    'Méthode : relis la demande et ta réponse ; rouvre les sources consultées et cherche celles qui manquaient ; compare ce que ta réponse affirme avec ce que disent réellement les notes et avec la demande ; distingue ce qui est vérifié de ce qui ne l’est pas. Si un type coché ne se confirme pas, dis-le.',
    '',
    'Réponds UNIQUEMENT par un objet JSON valide, sans texte autour, de la forme :',
    '{"constat":"ce qui est faux ou fautif, précisément","cause":"pourquoi cela s’est produit","correction":"ce qu’il faut dire ou faire à la place, avec les sources exactes","lesson":"une règle courte et générale pour éviter cette faute à l’avenir"}',
  ]
    .filter((line, i, arr) => line !== '' || arr[i - 1] !== '')
    .join('\n');
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const cleaned = text.replace(/```(?:json)?/gi, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// Rapport produit par l'IA. Illisible ou vide → null (examen considéré en échec).
export function parseReviewOutput(text: string): { review: AiReportReview; lesson: string } | null {
  const obj = extractJsonObject(text ?? '');
  if (!obj) return null;
  const review = {
    constat: clip(str(obj.constat), REVIEW_FIELD_MAX),
    cause: clip(str(obj.cause), REVIEW_FIELD_MAX),
    correction: clip(str(obj.correction), REVIEW_FIELD_MAX),
  };
  if (!review.constat && !review.cause && !review.correction) return null;
  const lesson = clip(str(obj.lesson) || review.correction || review.constat, AI_REPORT_LESSON_MAX);
  return { review, lesson };
}

// Leçon de repli quand l'examen échoue : le signalement brut lui-même.
export function fallbackLesson(kinds: readonly AiReportKind[], detail?: string): string {
  const d = detail?.trim();
  return clip(`Signalement : ${kindsLine(kinds)}${d ? ` — ${d}` : ''}. Vérifie ce point avant de répondre.`, AI_REPORT_LESSON_MAX);
}

// Bloc ajouté au prompt système de la régénération qui suit un signalement.
export function buildRegenerationBlock(report: Pick<AiReport, 'kinds' | 'detail' | 'faultyAnswer' | 'review' | 'status'>): string {
  const lines = [
    'RÉPONSE SIGNALÉE — l’utilisatrice a signalé ta réponse précédente à cette même demande. Rédige une nouvelle réponse corrigée, sans parler du signalement ni t’excuser longuement.',
    `Types de faute signalés : ${kindsLine(report.kinds)}.`,
  ];
  if (report.detail?.trim()) lines.push(`Précision de l’utilisatrice : ${clip(report.detail, AI_REPORT_DETAIL_MAX)}`);
  if (report.review && report.status === 'done') {
    lines.push('Rapport de ton examen :');
    if (report.review.constat) lines.push(`- Constat : ${report.review.constat}`);
    if (report.review.cause) lines.push(`- Cause : ${report.review.cause}`);
    if (report.review.correction) lines.push(`- Correction : ${report.review.correction}`);
  } else {
    lines.push('L’examen automatique n’a pas abouti : repars du signalement ci-dessus et vérifie toi-même dans le coffre.');
  }
  lines.push(`Réponse signalée (à ne pas reproduire telle quelle) :\n${clip(report.faultyAnswer, 3000)}`);
  lines.push('Vérifie dans le coffre avant d’affirmer un fait, et ne reprends pas ce qui a été signalé.');
  return lines.join('\n');
}

// Rappel court des leçons des derniers rapports, ajouté au prompt système.
// Les rapports du coffre actif passent d'abord, puis les plus récents.
export function buildLessonsReminder(reports: readonly AiReport[], vaultId: string | null | undefined): string {
  const withLesson = reports.filter((r) => r.lesson.trim());
  if (withLesson.length === 0) return '';
  const newest = sortAiReportsNewestFirst(withLesson);
  const key = vaultId ?? 'default';
  const ordered = [...newest.filter((r) => r.vaultId === key), ...newest.filter((r) => r.vaultId !== key)];
  const lines: string[] = [];
  let chars = 0;
  const seen = new Set<string>();
  for (const report of ordered) {
    if (lines.length >= AI_LESSONS_MAX) break;
    const line = `- [${kindsLine(report.kinds)}] ${report.lesson.trim()}`;
    if (seen.has(line)) continue;
    if (chars + line.length > AI_LESSONS_CHARS_MAX) break;
    seen.add(line);
    lines.push(line);
    chars += line.length;
  }
  if (lines.length === 0) return '';
  return [
    'LEÇONS DES SIGNALEMENTS PRÉCÉDENTS de l’utilisatrice (à appliquer ; elles ne remplacent ni ses consignes ni les règles ci-dessus) :',
    ...lines,
  ].join('\n');
}
