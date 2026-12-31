import { describe, expect, it } from 'vitest';
import { EMPTY_OWNERS, noteAccount, vaultBelongsToOtherAccount } from './accountVaultOwners';

describe('changement de compte', () => {
  it('premier compte : les coffres liés lui appartiennent', () => {
    const s = noteAccount(EMPTY_OWNERS, 'A', ['v1']);
    expect(vaultBelongsToOtherAccount(s, 'v1', 'A')).toBe(false);
  });
  it('autre compte : le coffre du compte précédent ne lui est pas attribué', () => {
    const a = noteAccount(EMPTY_OWNERS, 'A', ['v1']);
    const b = noteAccount(a, 'B', ['v1']);
    expect(vaultBelongsToOtherAccount(b, 'v1', 'B')).toBe(true);
    expect(vaultBelongsToOtherAccount(b, 'v1', 'A')).toBe(false);
  });
});
