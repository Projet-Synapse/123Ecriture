// ✒️ 123ECRITURE — lib/supertags/guide.ts — guide pour l'Assistant (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Chaque supertag peut porter des CONSIGNES pour l'Assistant (« pour un
// #personnage : respecter l'âge et la faction de la fiche, ne pas inventer
// de pouvoirs »). Quand la note courante porte ce supertag (ou un enfant),
// ses consignes et celles de ses ancêtres sont jointes au prompt, AVEC la
// note : si la note n'est pas jointe (verrou 🔒 aiLock, dossier non
// autorisé), le guide ne l'est pas non plus.
//
//////////////////////////////////////////////////////////////////////////////

import { findSupertag, supertagsForTags, type Supertag } from './supertags';

export const GUIDE_PROMPT_MAX_CHARS = 4000;

export function supertagGuide(supertags: readonly Supertag[], tags: readonly string[]): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const start of supertagsForTags(supertags, [...tags])) {
    let t: Supertag | undefined = start;
    while (t && !seen.has(t.id)) {
      seen.add(t.id);
      if (t.guide) lines.push('#' + t.name + ' : ' + t.guide);
      t = findSupertag(supertags, t.extends);
    }
  }
  const text = lines.join('\n');
  return text.length > GUIDE_PROMPT_MAX_CHARS ? text.slice(0, GUIDE_PROMPT_MAX_CHARS) + '\n… (tronqué)' : text;
}
