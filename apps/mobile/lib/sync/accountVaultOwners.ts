// ✒️ Propriétaire de compte des coffres liés (31/12/2026).
//
// Changer de compte = se déconnecter puis se connecter à un autre compte.
// Les coffres locaux restent sur l'appareil, mais un coffre lié au compte
// précédent ne doit PAS se synchroniser avec le nouveau compte (mélange de
// coffres). Chaque coffre local lié garde l'identifiant du compte qui l'a
// lié, dans un stockage propre à l'appareil (jamais dans le coffre).

export type OwnerState = {
  lastUserId: string | null;
  owners: Record<string, string>;
};

export const EMPTY_OWNERS: OwnerState = { lastUserId: null, owners: {} };

/**
 * Met à jour les propriétaires quand le compte courant est connu.
 * - coffre lié sans propriétaire : attribué au compte précédent s'il y a eu
 *   changement de compte, sinon au compte courant ;
 * - rien n'est supprimé, les liens ne sont pas modifiés.
 */
export function noteAccount(
  state: OwnerState,
  currentUserId: string,
  linkedLocalVaultIds: readonly string[],
): OwnerState {
  const switched = state.lastUserId !== null && state.lastUserId !== currentUserId;
  const fallback = switched ? (state.lastUserId as string) : currentUserId;
  const owners = { ...state.owners };
  for (const id of linkedLocalVaultIds) {
    if (!owners[id]) owners[id] = fallback;
  }
  return { lastUserId: currentUserId, owners };
}

export function vaultBelongsToOtherAccount(state: OwnerState, localVaultId: string | null, currentUserId: string | null): boolean {
  if (!localVaultId || !currentUserId) return false;
  const owner = state.owners[localVaultId];
  return Boolean(owner && owner !== currentUserId);
}

const KEY = '123ecriture.account-vault-owners.v1';
let memory: OwnerState = EMPTY_OWNERS;

function read(): OwnerState {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw) memory = { ...EMPTY_OWNERS, ...(JSON.parse(raw) as OwnerState) };
  } catch {
    // illisible : mémoire
  }
  return memory;
}

function write(next: OwnerState): void {
  memory = next;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(next));
  } catch {
    // best-effort
  }
  void nativeFile()?.write(JSON.stringify(next));
}

function nativeFile(): { read(): Promise<string | null>; write(v: string): Promise<void> } | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const FS = require('expo-file-system/legacy') as {
      documentDirectory: string | null;
      readAsStringAsync(uri: string): Promise<string>;
      writeAsStringAsync(uri: string, v: string): Promise<void>;
    };
    if (!FS.documentDirectory) return null;
    const uri = `${FS.documentDirectory}account-vault-owners.json`;
    return {
      read: () => FS.readAsStringAsync(uri).catch(() => null),
      write: (v) => FS.writeAsStringAsync(uri, v),
    };
  } catch {
    return null;
  }
}

export async function hydrateAccountVaultOwners(): Promise<void> {
  try {
    if (globalThis.localStorage) {
      read();
      return;
    }
  } catch {
    // pas de localStorage
  }
  const raw = await nativeFile()?.read();
  if (!raw) return;
  try {
    memory = { ...EMPTY_OWNERS, ...(JSON.parse(raw) as OwnerState) };
  } catch {
    // illisible
  }
}

export function recordAccount(currentUserId: string, linkedLocalVaultIds: readonly string[]): OwnerState {
  const next = noteAccount(read(), currentUserId, linkedLocalVaultIds);
  write(next);
  return next;
}

export function isOtherAccountVault(localVaultId: string | null, currentUserId: string | null): boolean {
  return vaultBelongsToOtherAccount(read(), localVaultId, currentUserId);
}
