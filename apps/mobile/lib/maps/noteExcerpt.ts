// ✒️ 123ECRITURE — lib/maps/noteExcerpt.ts — extrait lisible d'une note (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Pour l'aperçu d'une épingle : le début du texte, sans frontmatter
// (informations techniques), sans titres markdown, liens et images
// réduits à leur texte. Coupé proprement à « max » caractères.
//
// Pour l'aperçu d'une pièce liée : description frontmatter (description /
// résumé / summary) en priorité, sinon repli sur excerptOf.
//
//////////////////////////////////////////////////////////////////////////////

function cleanMarkdownInline(text: string): string {
  return text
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
}

function truncateClean(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut) + '…';
}

export function excerptOf(text: string, max = 180): string {
  let t = text.replace(/^\uFEFF/, '');
  if (t.startsWith('---')) {
    const end = t.indexOf('\n---', 3);
    if (end >= 0) t = t.slice(t.indexOf('\n', end + 4) >= 0 ? t.indexOf('\n', end + 4) + 1 : t.length);
  }
  return truncateClean(cleanMarkdownInline(t), max);
}

const DESC_KEYS = ['description', 'resume', 'summary'] as const;

function normalizeKey(k: string): string {
  return k.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function unquoteYaml(val: string): string {
  const t = val.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    return t.slice(1, -1).replace(/\\"/g, '"').replace(/\\n/g, ' ').replace(/\\\\/g, '\\');
  }
  if (t.length >= 2 && t.startsWith("'") && t.endsWith("'")) {
    return t.slice(1, -1).replace(/''/g, "'");
  }
  return t;
}

function extractFrontmatterDescription(text: string): string | null {
  const clean = text.replace(/^\uFEFF/, '');
  const fm = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(clean);
  if (!fm) return null;
  const lines = fm[1].split(/\r?\n/);
  const found = new Map<string, string>();
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-zÀ-ÿ0-9_-]+)\s*:\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    const key = normalizeKey(m[1]);
    if (!(DESC_KEYS as readonly string[]).includes(key)) continue;
    const rest = m[2].trim();
    if (rest === '|' || rest === '|-' || rest === '|+' || rest === '>' || rest === '>-' || rest === '>+') {
      const block: string[] = [];
      while (i + 1 < lines.length && (/^[ \t]+/.test(lines[i + 1]) || lines[i + 1].trim() === '')) {
        i++;
        if (lines[i].trim()) block.push(lines[i].trim());
      }
      const joined = block.join(' ').trim();
      if (joined) found.set(key, joined);
    } else if (rest) {
      const parts = [unquoteYaml(rest)];
      while (i + 1 < lines.length && /^[ \t]+\S/.test(lines[i + 1])) {
        i++;
        parts.push(lines[i].trim());
      }
      const joined = parts.join(' ').trim();
      if (joined) found.set(key, joined);
    }
  }
  for (const k of DESC_KEYS) {
    const v = found.get(k);
    if (v) return v;
  }
  return null;
}

// Aperçu de la description d'une note liée (pièce de cartographie) :
// propriété frontmatter description / résumé / summary en priorité,
// sinon extrait propre du début du corps Markdown.
export function descriptionExcerptOf(text: string, max = 180): string {
  const fmDesc = extractFrontmatterDescription(text);
  if (fmDesc) {
    const cleaned = cleanMarkdownInline(fmDesc);
    if (cleaned) return truncateClean(cleaned, max);
  }
  return excerptOf(text, max);
}
