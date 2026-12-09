// ✒️ 123ECRITURE — lib/ai/ellieModelLabel.ts — nom court du modèle (bouton de choix du modèle)
//////////////////////////////////////////////////////////////////////////////
//
// Le bouton en bas à droite de la conversation affiche le modèle actif en
// version courte. Fonctions PURES, testées.
//
//////////////////////////////////////////////////////////////////////////////

// « hf.co/user/gemma-3-12b:Q4_K_M » → « gemma-3-12b:Q4_K_M » (préfixe de
// registre retiré). « qwen3:8b » reste tel quel.
export function shortModelName(model: string): string {
  const trimmed = model.trim();
  if (!trimmed) return '';
  const slash = trimmed.lastIndexOf('/');
  const tail = slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
  return tail || trimmed;
}

// Coupe au milieu si trop long, pour garder le début et la taille/quantification.
export function clipMiddle(text: string, max = 24): string {
  if (text.length <= max) return text;
  const keep = max - 1;
  const head = Math.ceil(keep * 0.6);
  const tail = keep - head;
  return `${text.slice(0, head)}…${tail > 0 ? text.slice(text.length - tail) : ''}`;
}

export function modelButtonLabel(model: string, max = 24): string {
  const short = shortModelName(model);
  return short ? clipMiddle(short, max) : 'Modèle';
}

// Liste affichée : modèles du serveur, sans doublon, triés ; le modèle actif
// est ajouté s'il n'y figure pas (pour qu'il reste visible et coché).
export function modelChoices(models: readonly string[], active: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of models) {
    const name = m.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  out.sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' }));
  const current = active.trim();
  if (current && !seen.has(current)) out.unshift(current);
  return out;
}
