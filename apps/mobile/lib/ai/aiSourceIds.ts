// ✒️ 123ECRITURE — lib/ai/aiSourceIds.ts — les sources de l’Assistant (identifiants et réglage)
//////////////////////////////////////////////////////////////////////////////
//
// Module minuscule et PUR (aucune dépendance) : les trois sources que les
// réglages de l’Assistant peuvent couper — voir aiSources.ts pour les outils.
// Séparé pour que aiSettings.ts (partagé renderer / Electron) n'embarque
// pas le reste du moteur.
//
//////////////////////////////////////////////////////////////////////////////

export type AiSource = 'tasks' | 'calendar' | 'graph';

export const AI_SOURCE_IDS: AiSource[] = ['tasks', 'calendar', 'graph'];

// Lecture tolérante du réglage stocké : seulement des identifiants connus,
// `undefined` quand tout est activé (rien à enregistrer).
export function normalizeDisabledSources(raw: unknown): AiSource[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = AI_SOURCE_IDS.filter((id) => raw.includes(id));
  return out.length > 0 ? out : undefined;
}
