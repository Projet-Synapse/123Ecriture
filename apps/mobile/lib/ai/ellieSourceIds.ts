// ✒️ 123ECRITURE — lib/ai/ellieSourceIds.ts — les sources d'Ellie (identifiants et réglage)
//////////////////////////////////////////////////////////////////////////////
//
// Module minuscule et PUR (aucune dépendance) : les trois sources que les
// réglages d'Ellie peuvent couper — voir ellieSources.ts pour les outils.
// Séparé pour que ellieSettings.ts (partagé renderer / Electron) n'embarque
// pas le reste du moteur.
//
//////////////////////////////////////////////////////////////////////////////

export type EllieSource = 'tasks' | 'calendar' | 'graph';

export const ELLIE_SOURCE_IDS: EllieSource[] = ['tasks', 'calendar', 'graph'];

// Lecture tolérante du réglage stocké : seulement des identifiants connus,
// `undefined` quand tout est activé (rien à enregistrer).
export function normalizeDisabledSources(raw: unknown): EllieSource[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = ELLIE_SOURCE_IDS.filter((id) => raw.includes(id));
  return out.length > 0 ? out : undefined;
}
