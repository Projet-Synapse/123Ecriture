// ✒️ 123ECRITURE — lib/maps/noteExcerpt.ts — extrait lisible d'une note (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Pour l'aperçu d'une épingle : le début du texte, sans frontmatter
// (informations techniques), sans titres markdown, liens et images
// réduits à leur texte. Coupé proprement à « max » caractères.
//
//////////////////////////////////////////////////////////////////////////////

export function excerptOf(text: string, max = 180): string {
  let t = text.replace(/^\uFEFF/, '');
  if (t.startsWith('---')) {
    const end = t.indexOf('\n---', 3);
    if (end >= 0) t = t.slice(t.indexOf('\n', end + 4) >= 0 ? t.indexOf('\n', end + 4) + 1 : t.length);
  }
  t = t
    .replace(/!\[\[[^\]]*\]\]/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2')
    .replace(/\[\[([^\]]*)\]\]/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*>]\s+/gm, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut) + '…';
}
