import { describe, expect, it, vi, beforeEach } from 'vitest';

import {
  filterDecisionsForRole,
  formatVaultRoleLabel,
  isReadOnlyRole,
  isValidInviteEmail,
  partitionRemoteVaults,
  resolveVaultAccess,
  resolveWriteTargetOwnerId,
} from './sharedVaults';
import type { RemoteVaultSummary } from './syncTypes';

import { fetchRemoteVaultAccess, listVaultMembers, removeVaultMember, shareVaultByEmail } from './cloud';

const mockRpc = vi.fn();
const mockFrom = vi.fn();

vi.mock('./bridges', () => ({
  requireBridges: () => ({
    supabase: {
      schema: () => ({
        rpc: mockRpc,
        from: mockFrom,
      }),
    },
  }),
}));

vi.mock('./supabaseClient', () => ({
  APP_SCHEMA: 'app_123ecriture',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'anon',
  supabase: null,
  VAULT_FILES_BUCKET: '123ecriture-vaults',
  VAULT_FILES_TABLE: 'vault_files',
  VAULTS_TABLE: 'vaults',
  VAULT_MEMBERS_TABLE: 'vault_members',
  VAULT_DEVICES_TABLE: 'vault_devices',
}));

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-file-system/legacy', () => ({}));
vi.mock('../updaterAndroid', () => ({ installedAppVersion: () => null }));
vi.mock('../storage/nativeVaultAdapter', () => ({ SYNC_ATTACHMENT_EXTENSIONS: [] }));

describe('sharedVaults — logique pure', () => {
  it('résout correctement owner, editor et viewer', () => {
    expect(resolveVaultAccess({ owner_id: 'u-owner' }, 'u-owner', null)).toEqual({
      ownerId: 'u-owner',
      isOwner: true,
      role: 'owner',
      canWrite: true,
    });
    expect(resolveVaultAccess({ owner_id: 'u-owner' }, 'u-dad', 'editor')).toEqual({
      ownerId: 'u-owner',
      isOwner: false,
      role: 'editor',
      canWrite: true,
    });
    expect(resolveVaultAccess({ owner_id: 'u-owner' }, 'u-dad', 'viewer')).toEqual({
      ownerId: 'u-owner',
      isOwner: false,
      role: 'viewer',
      canWrite: false,
    });
    // Rôle inconnu / absent pour un non-propriétaire : repli sécurisé sur viewer
    expect(resolveVaultAccess({ owner_id: 'u-owner' }, 'u-dad', null)).toEqual({
      ownerId: 'u-owner',
      isOwner: false,
      role: 'viewer',
      canWrite: false,
    });
  });

  it('distingue vaultOwnerId (owner_id) et actorUserId (updated_by)', () => {
    expect(resolveWriteTargetOwnerId('u-owner', 'u-editor')).toEqual({
      ownerId: 'u-owner',
      updatedBy: 'u-editor',
    });
    expect(resolveWriteTargetOwnerId(null, 'u-self')).toEqual({
      ownerId: 'u-self',
      updatedBy: 'u-self',
    });
  });

  it('bloque les écritures distantes pour le rôle viewer tout en autorisant les pulls', () => {
    const decisions = [
      { kind: 'push', relPath: 'a.md' },
      { kind: 'pull', relPath: 'b.md' },
      { kind: 'conflict-push-wins', relPath: 'c.md' },
      { kind: 'conflict-pull-wins', relPath: 'd.md' },
      { kind: 'tombstone-remote', relPath: 'e.md' },
      { kind: 'noop', relPath: 'f.md' },
    ];

    expect(isReadOnlyRole('viewer')).toBe(true);
    expect(isReadOnlyRole('editor')).toBe(false);
    expect(isReadOnlyRole('owner')).toBe(false);

    const viewerRes = filterDecisionsForRole(decisions, 'viewer');
    expect(viewerRes.allowed.map((d) => d.relPath)).toEqual(['b.md', 'd.md', 'f.md']);
    expect(viewerRes.blocked.map((d) => d.relPath)).toEqual(['a.md', 'c.md', 'e.md']);

    const editorRes = filterDecisionsForRole(decisions, 'editor');
    expect(editorRes.allowed).toHaveLength(6);
    expect(editorRes.blocked).toHaveLength(0);
  });

  it('sépare Mes coffres et Coffres partagés avec moi', () => {
    const make = (id: string, isOwner: boolean, role: 'owner' | 'editor' | 'viewer'): RemoteVaultSummary => ({
      id,
      name: id,
      localVaultId: null,
      createdAt: '2026-12-23T00:00:00Z',
      devices: [],
      createdByDevice: null,
      fileCount: 3,
      ownerId: isOwner ? 'u-me' : 'u-other',
      isOwner,
      role,
    });
    const res = partitionRemoteVaults([make('v1', true, 'owner'), make('blendertree', false, 'editor'), make('v2', true, 'owner')]);
    expect(res.owned.map((v) => v.id)).toEqual(['v1', 'v2']);
    expect(res.shared.map((v) => v.id)).toEqual(['blendertree']);
  });

  it('formate les rôles et valide les e-mails d’invitation', () => {
    expect(formatVaultRoleLabel('owner')).toBe('Propriétaire');
    expect(formatVaultRoleLabel('editor')).toBe('Éditeur');
    expect(formatVaultRoleLabel('viewer')).toBe('Lecteur');
    expect(isValidInviteEmail('papa@exemple.fr')).toBe(true);
    expect(isValidInviteEmail('  papa@exemple.fr  ')).toBe(true);
    expect(isValidInviteEmail('invalide')).toBe(false);
    expect(isValidInviteEmail('')).toBe(false);
  });
});

describe('cloud.ts — helpers de partage RPC', () => {
  beforeEach(() => {
    mockRpc.mockReset();
    mockFrom.mockReset();
  });

  it('shareVaultByEmail appelle la RPC avec e-mail nettoyé et retourne le membre', async () => {
    mockRpc.mockResolvedValueOnce({
      data: { user_id: 'u-2', email: 'papa@exemple.fr', role: 'editor', created_at: '2026-12-23T12:00:00Z' },
      error: null,
    });
    const member = await shareVaultByEmail('vault-1', '  papa@exemple.fr ', 'editor');
    expect(mockRpc).toHaveBeenCalledWith('share_vault_by_email', {
      p_vault_id: 'vault-1',
      p_email: 'papa@exemple.fr',
      p_role: 'editor',
    });
    expect(member).toEqual({
      userId: 'u-2',
      email: 'papa@exemple.fr',
      role: 'editor',
      createdAt: '2026-12-23T12:00:00Z',
    });
  });

  it('listVaultMembers retourne la liste des membres', async () => {
    mockRpc.mockResolvedValueOnce({
      data: [{ user_id: 'u-2', email: 'papa@exemple.fr', role: 'viewer', created_at: '2026-12-23T12:00:00Z' }],
      error: null,
    });
    const list = await listVaultMembers('vault-1');
    expect(mockRpc).toHaveBeenCalledWith('list_vault_members', { p_vault_id: 'vault-1' });
    expect(list).toHaveLength(1);
    expect(list[0].role).toBe('viewer');
  });

  it('removeVaultMember appelle remove_vault_member', async () => {
    mockRpc.mockResolvedValueOnce({ data: true, error: null });
    const removed = await removeVaultMember('vault-1', 'u-2');
    expect(mockRpc).toHaveBeenCalledWith('remove_vault_member', { p_vault_id: 'vault-1', p_user_id: 'u-2' });
    expect(removed).toBe(true);
  });

  it('fetchRemoteVaultAccess résout un éditeur sur un coffre partagé', async () => {
    mockFrom
      .mockReturnValueOnce({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { owner_id: 'u-owner' }, error: null }),
          }),
        }),
      })
      .mockReturnValueOnce({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { role: 'editor' }, error: null }),
            }),
          }),
        }),
      });
    const access = await fetchRemoteVaultAccess('vault-1', 'u-dad');
    expect(access).toEqual({
      ownerId: 'u-owner',
      isOwner: false,
      role: 'editor',
      canWrite: true,
    });
  });
});
