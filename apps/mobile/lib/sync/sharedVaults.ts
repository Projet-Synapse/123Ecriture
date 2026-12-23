// ✒️ 123ECRITURE — lib/sync/sharedVaults.ts — logique pure des coffres partagés
//////////////////////////////////////////////////////////////////////////////
//
// Règles pures et testables pour le partage de coffres (vault_members) :
//   • résolution du rôle effectif ('owner' | 'editor' | 'viewer') ;
//   • séparation « Mes coffres » vs « Coffres partagés avec moi » ;
//   • résolution du couple (ownerId du coffre, updatedBy acteur) ;
//   • filtrage en mode lecture seule pour le rôle 'viewer' (pull autorisé,
//     push et suppressions distantes bloqués proprement).
//
//////////////////////////////////////////////////////////////////////////////

import type { RemoteVaultSummary, VaultRole } from './syncTypes';

export type VaultAccessInfo = {
  ownerId: string;
  isOwner: boolean;
  role: VaultRole;
  canWrite: boolean;
};

export function normalizeMemberRole(raw: string | null | undefined): 'editor' | 'viewer' | null {
  if (raw === 'editor' || raw === 'viewer') return raw;
  return null;
}

export function resolveVaultAccess(
  vault: { owner_id: string },
  currentUserId: string,
  membershipRole?: string | null,
): VaultAccessInfo {
  const isOwner = vault.owner_id === currentUserId;
  if (isOwner) {
    return {
      ownerId: vault.owner_id,
      isOwner: true,
      role: 'owner',
      canWrite: true,
    };
  }
  const memberRole = normalizeMemberRole(membershipRole) ?? 'viewer';
  return {
    ownerId: vault.owner_id,
    isOwner: false,
    role: memberRole,
    canWrite: memberRole === 'editor',
  };
}

export function resolveWriteTargetOwnerId(
  vaultOwnerId: string | null | undefined,
  actorUserId: string,
): { ownerId: string; updatedBy: string } {
  return {
    ownerId: vaultOwnerId && vaultOwnerId.trim() ? vaultOwnerId : actorUserId,
    updatedBy: actorUserId,
  };
}

export function isReadOnlyRole(role: VaultRole): boolean {
  return role === 'viewer';
}

export function formatVaultRoleLabel(role: VaultRole): string {
  if (role === 'owner') return 'Propriétaire';
  if (role === 'editor') return 'Éditeur';
  return 'Lecteur';
}

export function partitionRemoteVaults(vaults: RemoteVaultSummary[]): {
  owned: RemoteVaultSummary[];
  shared: RemoteVaultSummary[];
} {
  const owned: RemoteVaultSummary[] = [];
  const shared: RemoteVaultSummary[] = [];
  for (const v of vaults) {
    if (v.isOwner) owned.push(v);
    else shared.push(v);
  }
  return { owned, shared };
}

export function filterDecisionsForRole<T extends { kind: string; relPath: string }>(
  decisions: T[],
  role: VaultRole,
): { allowed: T[]; blocked: T[] } {
  if (!isReadOnlyRole(role)) {
    return { allowed: decisions, blocked: [] };
  }
  const allowed: T[] = [];
  const blocked: T[] = [];
  for (const d of decisions) {
    if (d.kind === 'push' || d.kind === 'conflict-push-wins' || d.kind === 'delete-remote' || d.kind === 'tombstone-remote') {
      blocked.push(d);
    } else {
      allowed.push(d);
    }
  }
  return { allowed, blocked };
}

export function isValidInviteEmail(email: string): boolean {
  const trimmed = email.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}
