// ✒️ 123ECRITURE — lib/properties/formulas/vaultFormulaCache.ts — fonctions du coffre vues par l'éditeur
//////////////////////////////////////////////////////////////////////////////
//
// L'éditeur (NotesScreen) applique les fonctions de propriété « auto » à
// l'ouverture et à l'enregistrement des notes : il lui faut properties.json
// sans le relire à chaque frappe. Cache par coffre, relu au plus toutes les
// 10 s en arrière-plan (prend en compte une modification synchronisée depuis
// un autre appareil), et invalidé par usePropertyDefinitions à chaque
// changement local.
//
//////////////////////////////////////////////////////////////////////////////

import { vaultFormulasByName, type VaultFormula } from './vaultFormulas';

const REFRESH_MS = 10_000;
let key: string | null = null;
let formulas: Map<string, VaultFormula> = new Map();
let loadedAt = 0;
let pending: Promise<void> | null = null;

function load(vaultKey: string): Promise<void> {
  if (pending) return pending;
  const bridge = typeof window !== 'undefined' ? window.properties : undefined;
  if (!bridge) return Promise.resolve();
  pending = bridge
    .list()
    .then((defs) => {
      if (key === vaultKey) {
        formulas = vaultFormulasByName(defs);
        loadedAt = Date.now();
      }
    })
    .catch(() => undefined)
    .finally(() => {
      pending = null;
    });
  return pending;
}

// Formules du coffre actif ; charge la première fois (attente unique), puis
// rend le cache en relançant une relecture de fond s'il a plus de 10 s.
export async function vaultFormulasFor(vaultKey: string | null | undefined): Promise<Map<string, VaultFormula>> {
  if (!vaultKey) return new Map();
  if (key !== vaultKey) {
    key = vaultKey;
    formulas = new Map();
    loadedAt = 0;
  }
  if (loadedAt === 0) await load(vaultKey);
  else if (Date.now() - loadedAt > REFRESH_MS) void load(vaultKey);
  return formulas;
}

// Version synchrone (dernier état connu) — pour les chemins qui ne peuvent
// pas attendre.
export function cachedVaultFormulas(vaultKey: string | null | undefined): Map<string, VaultFormula> {
  return vaultKey && key === vaultKey ? formulas : new Map();
}

export function invalidateVaultFormulaCache(): void {
  loadedAt = 0;
}
