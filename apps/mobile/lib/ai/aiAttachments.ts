// ✒️ 123ECRITURE — lib/ai/aiAttachments.ts — notes et fichiers joints au chat Assistant
//////////////////////////////////////////////////////////////////////////////
//
// Pièces jointes du compositeur Assistant :
//   • Notes du coffre (bouton 📎 et raccourci `[[`) : contrôle des verrous 🔒 /
//     dossiers autorisés / permissions (même décision que la passerelle).
//   • Fichiers et images externes (sélecteur, collage, glisser-déposer) :
//     stockés dans le stockage privé de l'appli (aiFileStorage.ts), jamais
//     dans le coffre et jamais en base64 dans l'historique synchronisé.
//
// Invariants du fichier :
//   • Une note interdite n'est jamais jointe ; la raison du refus est renvoyée.
//   • Le contenu texte joint (notes + fichiers extraits) est borné
//     (AI_ATTACHMENTS_MAX_CHARS au total) : tronqué avec avertissement.
//   • L'historique ne conserve que des références légères (jamais de corps ni
//     de base64).
//
//////////////////////////////////////////////////////////////////////////////

import { decideAiAction, type AiGatewaySettings } from './aiPolicy';
import { MCP_MAX_READ_BYTES } from './mcpCore';
import { flattenNotes } from '../notes/vaultTree';
import { foldForSearch } from '../search/vaultSearch';
import type { AiChatImage } from './aiClient';
import { parseDataUrl } from './aiFileExtract';
import type { AiStoredExternalFile } from './aiFileStorage';

//////// 1. Types et constantes /////////////////////////////////////////////

export type AiNoteAttachmentRef = {
  kind?: 'note';
  relPath: string;
  name: string;
};

export type AiExternalAttachmentRef = {
  kind: 'image' | 'file';
  id: string;
  name: string;
  mimeType: string;
  size: number;
};

export type AiAttachmentRef = AiNoteAttachmentRef | AiExternalAttachmentRef;

export function isExternalAttachment(ref: AiAttachmentRef): ref is AiExternalAttachmentRef {
  return ref.kind === 'image' || ref.kind === 'file';
}

export function isVaultNoteAttachment(ref: AiAttachmentRef): ref is AiNoteAttachmentRef {
  return !isExternalAttachment(ref);
}

export function attachmentKey(ref: AiAttachmentRef): string {
  return isExternalAttachment(ref) ? ref.id : ref.relPath;
}

export const AI_ATTACHMENTS_MAX = 20;
export const AI_ATTACHMENTS_MAX_CHARS = MCP_MAX_READ_BYTES;

export type PackedAttachment = {
  ref: AiAttachmentRef;
  content: string;
  truncated: boolean;
};

export type DeniedAttachment = {
  ref: AiAttachmentRef;
  reason: string;
};

export type ResolveAttachmentsResult = {
  packed: PackedAttachment[];
  denied: DeniedAttachment[];
  warnings: string[];
  attached: AiAttachmentRef[];
  images: AiChatImage[];
  promptBlock: string;
};

//////// 2. Liste / filtrage des notes joignables ///////////////////////////

export function isAttachableNote(note: { relPath: string; kind?: string }): boolean {
  if (note.kind && note.kind !== 'markdown') return false;
  if (!/.mdx?$/i.test(note.relPath)) return false;
  const segments = note.relPath.split('/');
  return segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..' && !segment.startsWith('.'));
}

export function listAiAttachableNotes(tree: VaultTreeNode[]): AiNoteAttachmentRef[] {
  return flattenNotes(tree)
    .filter((note) => isAttachableNote(note))
    .map((note) => ({ relPath: note.relPath, name: note.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr') || a.relPath.localeCompare(b.relPath, 'fr'));
}

export function filterAiAttachableNotes(notes: readonly AiNoteAttachmentRef[], query: string): AiNoteAttachmentRef[] {
  const needle = foldForSearch(query.trim());
  if (!needle) return [...notes];
  return notes.filter((note) => foldForSearch(note.name).includes(needle) || foldForSearch(note.relPath).includes(needle));
}

export function addAiAttachment(
  current: readonly AiAttachmentRef[],
  next: AiAttachmentRef,
): AiAttachmentRef[] {
  const nextKey = attachmentKey(next);
  if (current.some((item) => attachmentKey(item) === nextKey)) return [...current];
  if (current.length >= AI_ATTACHMENTS_MAX) return [...current];
  return [...current, next];
}

export function removeAiAttachment(current: readonly AiAttachmentRef[], key: string): AiAttachmentRef[] {
  return current.filter((item) => attachmentKey(item) !== key);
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

function formatRef(ref: AiAttachmentRef): string {
  if (isExternalAttachment(ref)) {
    return ref.kind === 'image' ? `image « ${ref.name} »` : `fichier « ${ref.name} »`;
  }
  return `« ${ref.name} » (${ref.relPath})`;
}

export function formatAttachmentRefs(refs: readonly AiAttachmentRef[]): string {
  return refs.map(formatRef).join(', ');
}

export async function resolveAttachments(options: {
  gateway: AiGatewaySettings;
  locked: readonly string[];
  refs: readonly AiAttachmentRef[];
  readFile: (relPath: string) => Promise<string>;
  readExternalFile?: (id: string) => Promise<AiStoredExternalFile | null>;
  excludeRelPath?: string;
  maxChars?: number;
}): Promise<ResolveAttachmentsResult> {
  const maxChars = options.maxChars ?? AI_ATTACHMENTS_MAX_CHARS;
  const packed: PackedAttachment[] = [];
  const denied: DeniedAttachment[] = [];
  const warnings: string[] = [];
  const attached: AiAttachmentRef[] = [];
  const images: AiChatImage[] = [];
  let used = 0;
  const seen = new Set<string>();

  for (const ref of options.refs) {
    const key = attachmentKey(ref);
    if (seen.has(key)) continue;
    seen.add(key);

    if (isExternalAttachment(ref)) {
      if (!options.readExternalFile) {
        denied.push({ ref, reason: `Le fichier « ${ref.name} » n’est pas disponible sur cet appareil.` });
        warnings.push(`« ${ref.name} » n’est pas disponible sur cet appareil.`);
        continue;
      }
      const stored = await options.readExternalFile(ref.id);
      if (!stored) {
        denied.push({ ref, reason: `Le fichier « ${ref.name} » n’est pas stocké sur cet appareil.` });
        warnings.push(`« ${ref.name} » n’est pas disponible sur cet appareil.`);
        continue;
      }
      if (ref.kind === 'image') {
        const parsed = stored.dataUrl ? parseDataUrl(stored.dataUrl) : null;
        if (!parsed || !stored.dataUrl) {
          denied.push({ ref, reason: `L’image « ${ref.name} » n’a pas pu être relue.` });
          warnings.push(`L’image « ${ref.name} » n’a pas pu être relue.`);
          continue;
        }
        images.push({ mimeType: parsed.mimeType, base64: parsed.base64, dataUrl: stored.dataUrl });
        attached.push(ref);
        continue;
      }
      // Fichier texte / PDF / DOCX extrait
      const content = stored.extractedText ?? '';
      if (!content.trim()) {
        denied.push({ ref, reason: `Aucun texte extractible pour « ${ref.name} ».` });
        warnings.push(`« ${ref.name} » ne contient pas de texte lisible.`);
        continue;
      }
      if (used >= maxChars) {
        warnings.push(`« ${ref.name} » n’a pas été joint : limite de taille atteinte.`);
        continue;
      }
      const remaining = maxChars - used;
      const truncated = content.length > remaining;
      const body = truncated ? `${content.slice(0, remaining)}
… (tronqué)` : content;
      used += truncated ? remaining : content.length;
      packed.push({ ref, content: body, truncated });
      attached.push(ref);
      if (truncated) {
        warnings.push(`Le contenu joint a été tronqué (limite de ${maxChars} caractères).`);
      }
      continue;
    }

    // Note du coffre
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
    const body = truncated ? `${content.slice(0, remaining)}
… (tronqué)` : content;
    used += truncated ? remaining : content.length;
    packed.push({ ref, content: body, truncated });
    attached.push(ref);
    if (truncated) {
      warnings.push(`Le contenu joint a été tronqué (limite de ${maxChars} caractères).`);
    }
  }

  const notePacked = packed.filter((item) => isVaultNoteAttachment(item.ref));
  const filePacked = packed.filter((item) => isExternalAttachment(item.ref));

  const lines: string[] = [];
  if (notePacked.length > 0) {
    lines.push('Notes jointes (lecture seule) :');
    for (const item of notePacked) {
      lines.push(`\n${formatRef(item.ref)}\n\n${item.content}`);
    }
  }
  if (filePacked.length > 0) {
    if (lines.length > 0) lines.push('');
    lines.push('Fichiers joints (lecture seule) :');
    for (const item of filePacked) {
      lines.push(`\n${formatRef(item.ref)}\n\n${item.content}`);
    }
  }
  for (const item of denied) {
    const label = isExternalAttachment(item.ref) ? `Le ${formatRef(item.ref)}` : `La note ${formatRef(item.ref)}`;
    lines.push(`${label} n’a pas été joint : ${item.reason}`);
  }

  return {
    packed,
    denied,
    warnings,
    attached,
    images,
    promptBlock: lines.join('\n'),
  };
}

//////// 4. Références d'historique et raccourci [[ /////////////////////////

export function historyContentWithAttachments(content: string, attachments?: readonly AiAttachmentRef[]): string {
  if (!attachments?.length) return content;
  const line = `📎 Joint : ${formatAttachmentRefs(attachments)}`;
  const trimmed = content.trim();
  return trimmed ? `${trimmed}\n\n${line}` : line;
}

export type OpenWikilinkQuery = { start: number; end: number; query: string };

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
