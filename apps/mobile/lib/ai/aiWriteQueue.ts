// ✒️ 123ECRITURE — lib/ai/aiWriteQueue.ts — file d'attente de confirmation des écritures IA
//////////////////////////////////////////////////////////////////////////////
//
// Lorsqu'une IA demande une écriture (création, modification, déplacement,
// suppression) et que la politique `aiPolicy` répond `ask` (confirmation
// requise — défaut pour toutes les écritures), la demande est placée ici en
// attente. L'utilisatrice voit le coffre, le chemin et l'aperçu dans
// l'interface et clique « Accepter » ou « Refuser ».
//
// Module PUR (aucun import Node/React/RN) — partagé Desktop (process main)
// et Mobile/Web (fallback renderer).
//
//////////////////////////////////////////////////////////////////////////////

import type { AiJournalSource } from './aiPolicy';

export type AiEditMode = 'replace' | 'append' | 'prepend';

export type AiWriteOperation =
  | { kind: 'create'; path: string; content: string }
  | { kind: 'edit'; path: string; content: string; mode: AiEditMode }
  | { kind: 'move'; path: string; destPath: string }
  | { kind: 'delete'; path: string };

export type AiWriteStatus = 'pending' | 'approved' | 'rejected';

export type AiPendingWriteRequest = {
  id: string;
  createdAt: string;
  vaultId: string;
  vaultName: string;
  action: 'create' | 'edit' | 'move' | 'delete';
  operation: AiWriteOperation;
  preview: string;
  client?: string;
  source?: AiJournalSource;
  status: AiWriteStatus;
  resolvedAt?: string;
  error?: string;
};

const PREVIEW_MAX_CHARS = 400;
const MAX_PENDING_REQUESTS = 100;

export function buildWritePreview(op: AiWriteOperation): string {
  const clip = (s: string) => (s.length > PREVIEW_MAX_CHARS ? `${s.slice(0, PREVIEW_MAX_CHARS)}… (${s.length} car.)` : s);
  switch (op.kind) {
    case 'create':
      return `Création de « ${op.path} » (${op.content.length} car.) :\n${clip(op.content)}`;
    case 'edit': {
      const modeLabel = op.mode === 'append' ? 'ajout en fin' : op.mode === 'prepend' ? 'ajout en début' : 'remplacement';
      return `Modification (${modeLabel}) de « ${op.path} » (${op.content.length} car.) :\n${clip(op.content)}`;
    }
    case 'move':
      return `Déplacement / renommage : « ${op.path} » → « ${op.destPath} »`;
    case 'delete':
      return `Suppression vers la corbeille (.trash) : « ${op.path} »`;
  }
}

export type EnqueueWriteInput = {
  vaultId: string;
  vaultName: string;
  operation: AiWriteOperation;
  client?: string;
  source?: AiJournalSource;
  now?: Date;
};

type QueueListener = (pending: AiPendingWriteRequest[]) => void;

export class AiWriteQueue {
  private items: AiPendingWriteRequest[] = [];
  private listeners = new Set<QueueListener>();
  private seq = 0;

  subscribe(listener: QueueListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snapshot = this.listPending();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // Un écouteur défaillant ne doit pas bloquer la file.
      }
    }
  }

  enqueue(input: EnqueueWriteInput): AiPendingWriteRequest {
    this.seq += 1;
    const at = (input.now ?? new Date()).toISOString();
    const id = `wr_${Date.now().toString(36)}_${this.seq}`;
    const req: AiPendingWriteRequest = {
      id,
      createdAt: at,
      vaultId: input.vaultId,
      vaultName: input.vaultName,
      action: input.operation.kind,
      operation: input.operation,
      preview: buildWritePreview(input.operation),
      ...(input.client ? { client: input.client } : {}),
      ...(input.source ? { source: input.source } : {}),
      status: 'pending',
    };
    this.items = [req, ...this.items].slice(0, MAX_PENDING_REQUESTS);
    this.emit();
    return req;
  }

  listPending(): AiPendingWriteRequest[] {
    return this.items.filter((i) => i.status === 'pending').map((i) => ({ ...i }));
  }

  get(id: string): AiPendingWriteRequest | undefined {
    return this.items.find((i) => i.id === id);
  }

  async approve(
    id: string,
    execute: (req: AiPendingWriteRequest) => Promise<void>,
    now?: Date,
  ): Promise<{ ok: boolean; message: string; request?: AiPendingWriteRequest }> {
    const item = this.items.find((i) => i.id === id);
    if (!item || item.status !== 'pending') {
      return { ok: false, message: 'Demande introuvable ou déjà traitée.' };
    }
    try {
      await execute(item);
      item.status = 'approved';
      item.resolvedAt = (now ?? new Date()).toISOString();
      this.emit();
      return { ok: true, message: `Action appliquée : ${item.operation.path}`, request: { ...item } };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      item.error = msg;
      this.emit();
      return { ok: false, message: msg, request: { ...item } };
    }
  }

  reject(id: string, now?: Date): { ok: boolean; message: string; request?: AiPendingWriteRequest } {
    const item = this.items.find((i) => i.id === id);
    if (!item || item.status !== 'pending') {
      return { ok: false, message: 'Demande introuvable ou déjà traitée.' };
    }
    item.status = 'rejected';
    item.resolvedAt = (now ?? new Date()).toISOString();
    this.emit();
    return { ok: true, message: `Demande refusée : ${item.operation.path}`, request: { ...item } };
  }
}
