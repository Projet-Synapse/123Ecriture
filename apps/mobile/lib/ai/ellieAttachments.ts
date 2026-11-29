// ✒️ 123ECRITURE — lib/ai/ellieAttachments.ts — notes jointes au chat Ellie
//////////////////////////////////////////////////////////////////////////////
//
// Pièces jointes du compositeur Ellie (bouton 📎 et raccourci `[[`) :
// sélection de notes du coffre, contrôle des verrous 🔒 / dossiers
// autorisés / permissions (même décision que la passerelle), budget de
// taille total, références enregistrées dans l'historique. Module PUR :
// lecture du coffre injectée par l'appelant.
//
// Invariants du fichier :
//   • Une note interdite n'est jamais jointe (pas de contenu dans le
//     prompt) ; la raison du refus est renvoyée telle quelle.
//   • Le contenu joint est borné (ELLIE_ATTACHMENTS_MAX_CHARS au total) :
//     tronqué avec avertissement, jamais coupé en silence.
//   • L'historique ne conserve que des références (nom + chemin), pas le
//     corps des notes.
//
// SOMMAIRE :
//   1. Types et constantes
//   2. Liste / filtrage des notes joignables
//   3. Autorisation et assemblage du contexte
//   4. Références d'historique et raccourci [[
//
//////////////////////////////////////////////////////////////////////////////

import { decideAiAction, type AiGatewaySettings } from './aiPolicy';
import { MCP_MAX_READ_BYTES } from './mcpCore';
import { flattenNotes } from '../notes/vaultTree';
import { foldForSearch } from '../search/vaultSearch';

//////// 1. Types et constantes /////////////////////////////////////////////

export type EllieAttachmentRef = { relPath: string; name: string };

export const ELLIE_ATTACHMENTS_MAX = 20;
// Même plafond qu'une lecture MCP : le budget est PARTAGÉ entre toutes
// les notes jointes via 📎 (la note ouverte, elle, reste gérée à part).
export const ELLIE_ATTACHMENTS_MAX_CHARS = MCP_MAX_READ_BYTES;

export type PackedAttachment = {
  ref: EllieAttachmentRef;
  content: string;
  truncated: boolean;
};

export type DeniedAttachment = {
  ref: EllieAttachmentRef;
  reason: string;
};

export type ResolveAttachmentsResult = {
  packed: PackedAttachment[];
  denied: DeniedAttachment[];
  warnings: string[];
  attached: EllieAttachmentRef[];
  promptBlock: string;
};

//////// 2. Liste / filtrage des notes joignables ///////////////////////////

export function isAttachableNote(note: { relPath: string; kind?: string }): boolean {
  if (note.kind && note.kind !== 'markdown') return false;
  if (!/\.mdx?$/i.test(note.relPath)) return false;
  const segments = note.relPath.split('/');
  return segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..' && !segment.startsWith('.'));
}

export function listEllieAttachableNotes(tree: VaultTreeNode[]): EllieAttachmentRef[] {
  return flattenNotes(tree)
    .filter((note) => isAttachableNote(note))
    .map((note) => ({ relPath: note.relPath, name: note.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr') || a.relPath.localeCompare(b.relPath, 'fr'));
}

export function filterEllieAttachableNotes(notes: readonly EllieAttachmentRef[], query: string): EllieAttachmentRef[] {
  const needle = foldForSearch(query.trim());
  if (!needle) return [...notes];
  return notes.filter((note) => foldForSearch(note.name).includes(needle) || foldForSearch(note.relPath).includes(needle));
}

export function addEllieAttachment(
  current: readonly EllieAttachmentRef[],
  next: EllieAttachmentRef,
): EllieAttachmentRef[] {
  if (current.some((item) => item.relPath === next.relPath)) return [...current];
  if (current.length >= ELLIE_ATTACHMENTS_MAX) return [...current];
  return [...current, next];
}

export function removeEllieAttachment(current: readonly EllieAttachmentRef[], relPath: string): EllieAttachmentRef[] {
  return current.filter((item) => item.relPath !== relPath);
}

//////// 3. Autorisation et assemblage du contexte //////////////////////////

export function canAttachNote(
  gateway: AiGatewaySettings,
  locked: readonly string[],
  relPath: string | undefined,
): { ok: true } | { ok: false; reason: string } {
  if (!relPath) return { ok: false, reason: 'Aucune note à joindre.' };
  const decision = decideAiAction(gateway, locked, { action: 'read', path: relPath });
  if (decision.decision !== 'allow') return { ok: false, reason: decision.reason };
  return { ok: true };
}

function formatRef(ref: EllieAttachmentRef): string {
  return `« ${ref.name} » (${ref.relPath})`;
}

export function formatAttachmentRefs(refs: readonly EllieAttachmentRef[]): string {
  return refs.map(formatRef).join(', ');
}

export async function resolveAttachments(options: {
  gateway: AiGatewaySettings;
  locked: readonly string[];
  refs: readonly EllieAttachmentRef[];
  readFile: (relPath: string) => Promise<string>;
  excludeRelPath?: string;
  maxChars?: number;
}): Promise<ResolveAttachmentsResult> {
  const maxChars = options.maxChars ?? ELLIE_ATTACHMENTS_MAX_CHARS;
  const packed: PackedAttachment[] = [];
  const denied: DeniedAttachment[] = [];
  const warnings: string[] = [];
  let used = 0;
  const seen = new Set<string>();

  for (const ref of options.refs) {
    if (seen.has(ref.relPath)) continue;
    seen.add(ref.relPath);
    if (options.excludeRelPath && ref.relPath === options.excludeRelPath) continue;

    const allowed = canAttachNote(options.gateway, options.locked, ref.relPath);
    if (!allowed.ok) {
      denied.push({ ref, reason: allowed.reason });
      continue;
    }
    if (used >= maxChars) {
      warnings.push(`« ${ref.name} » n’a pas été jointe : limite de taille atteinte.`);
      continue;
    }

    let content: string;
    try {
      content = await options.readFile(ref.relPath);
    } catch {
      denied.push({ ref, reason: `Impossible de lire ${formatRef(ref)}.` });
      continue;
    }

    const remaining = maxChars - used;
    const truncated = content.length > remaining;
    const body = truncated ? `${content.slice(0, remaining)}\n… (tronqué)` : content;
    used += truncated ? remaining : content.length;
    packed.push({ ref, content: body, truncated });
    if (truncated) {
      warnings.push(`Le contenu joint a été tronqué (limite de ${maxChars} caractères).`);
    }
  }

  const lines: string[] = [];
  if (packed.length > 0) {
    lines.push('Notes jointes (lecture seule) :');
    for (const item of packed) {
      lines.push(`\n${formatRef(item.ref)}\n\n${item.content}`);
    }
  }
  for (const item of denied) {
    lines.push(`La note ${formatRef(item.ref)} n’a pas été jointe : ${item.reason}`);
  }

  return {
    packed,
    denied,
    warnings,
    attached: packed.map((item) => item.ref),
    promptBlock: lines.join('\n'),
  };
}

//////// 4. Références d'historique et raccourci [[ /////////////////////////

export function historyContentWithAttachments(content: string, attachments?: readonly EllieAttachmentRef[]): string {
  if (!attachments?.length) return content;
  const line = `📎 Joint : ${formatAttachmentRefs(attachments)}`;
  const trimmed = content.trim();
  return trimmed ? `${trimmed}\n\n${line}` : line;
}

export type OpenWikilinkQuery = { start: number; end: number; query: string };

// Fragment `[[…` encore ouvert juste avant le curseur (pas de `]]` ni de
// retour à la ligne depuis l'ouverture).
export function findOpenWikilinkQuery(text: string, cursor: number): OpenWikilinkQuery | null {
  const pos = Math.max(0, Math.min(cursor, text.length));
  const before = text.slice(0, pos);
  const open = before.lastIndexOf('[[');
  if (open === -1) return null;
  const inner = before.slice(open + 2);
  if (inner.includes(']]') || inner.includes('\n')) return null;
  return { start: open, end: pos, query: inner };
}

export function applyWikilinkPick(
  text: string,
  cursor: number,
  name: string,
): { text: string; cursor: number } | null {
  const open = findOpenWikilinkQuery(text, cursor);
  if (!open) return null;
  const insert = `${name}]]`;
  const next = `${text.slice(0, open.start + 2)}${insert}${text.slice(open.end)}`;
  return { text: next, cursor: open.start + 2 + insert.length };
}
