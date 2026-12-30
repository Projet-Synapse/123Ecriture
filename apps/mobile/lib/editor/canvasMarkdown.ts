// ✒️ 123ECRITURE — lib/editor/canvasMarkdown.ts — rendu des cartes texte du canvas (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Découpe le Markdown d'une carte texte en lignes typées : titres, listes à
// puces, listes numérotées, cases à cocher, et sections repliables.
//
// Sections repliables (deux syntaxes, toutes deux du Markdown ordinaire) :
//   • un titre « # … », « ## … » ou « ### … » : replie tout ce qui suit
//     jusqu'au prochain titre de niveau inférieur ou égal ;
//   • un bloc HTML « <details> » / « <summary>Titre</summary> » … « </details> ».
// L'état replié n'est PAS écrit dans le texte : il est rangé dans le champ
// supplémentaire « collapsedSections » du nœud (liste de clés stables),
// ignoré par Obsidian et conservé par parseCanvas.
//
//////////////////////////////////////////////////////////////////////////////

export type InlinePart = { text: string; bold: boolean };

export type CardLine =
  | { kind: 'blank'; line: number }
  | { kind: 'heading'; line: number; level: number; parts: InlinePart[]; section: string }
  | { kind: 'bullet'; line: number; depth: number; parts: InlinePart[] }
  | { kind: 'number'; line: number; depth: number; index: string; parts: InlinePart[] }
  | { kind: 'task'; line: number; depth: number; checked: boolean; parts: InlinePart[] }
  | { kind: 'summary'; line: number; parts: InlinePart[]; section: string }
  | { kind: 'details-end'; line: number }
  | { kind: 'details-start'; line: number }
  | { kind: 'text'; line: number; parts: InlinePart[] };

export function parseInline(text: string): InlinePart[] {
  const parts: InlinePart[] = [];
  for (const chunk of text.split(/(\*\*[^*]+\*\*)/g)) {
    if (!chunk) continue;
    if (chunk.startsWith('**') && chunk.endsWith('**') && chunk.length > 4) parts.push({ text: chunk.slice(2, -2), bold: true });
    else parts.push({ text: chunk, bold: false });
  }
  return parts.length > 0 ? parts : [{ text: '', bold: false }];
}

const depthOf = (indent: string) => Math.min(4, Math.floor(indent.replace(/\t/g, '  ').length / 2));

export function parseCardMarkdown(text: string): CardLine[] {
  const lines = text.split('\n');
  const out: CardLine[] = [];
  const headingCount = new Map<string, number>();
  let detailsSeq = 0;
  lines.forEach((raw, line) => {
    const trimmed = raw.trim();
    const heading = /^(#{1,3})\s+(.*)$/.exec(trimmed);
    if (heading) {
      const key = `h:${heading[2].trim()}`;
      const n = headingCount.get(key) ?? 0;
      headingCount.set(key, n + 1);
      out.push({ kind: 'heading', line, level: heading[1].length, parts: parseInline(heading[2]), section: n === 0 ? key : `${key}#${n}` });
      return;
    }
    if (/^<details(\s[^>]*)?>$/i.test(trimmed)) {
      out.push({ kind: 'details-start', line });
      return;
    }
    const summary = /^<summary>(.*)<\/summary>$/i.exec(trimmed);
    if (summary) {
      out.push({ kind: 'summary', line, parts: parseInline(summary[1].trim()), section: `d:${detailsSeq++}` });
      return;
    }
    if (/^<\/details>$/i.test(trimmed)) {
      out.push({ kind: 'details-end', line });
      return;
    }
    const task = /^(\s*)[-*+]\s+\[([ xX])\]\s?(.*)$/.exec(raw);
    if (task) {
      out.push({ kind: 'task', line, depth: depthOf(task[1]), checked: task[2].toLowerCase() === 'x', parts: parseInline(task[3]) });
      return;
    }
    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(raw);
    if (bullet) {
      out.push({ kind: 'bullet', line, depth: depthOf(bullet[1]), parts: parseInline(bullet[2]) });
      return;
    }
    const numbered = /^(\s*)(\d+)[.)]\s+(.*)$/.exec(raw);
    if (numbered) {
      out.push({ kind: 'number', line, depth: depthOf(numbered[1]), index: numbered[2], parts: parseInline(numbered[3]) });
      return;
    }
    if (!trimmed) {
      out.push({ kind: 'blank', line });
      return;
    }
    out.push({ kind: 'text', line, parts: parseInline(raw) });
  });
  return out;
}

// Lignes visibles compte tenu des sections repliées. Les titres et résumés
// repliés restent visibles (avec leur chevron), leur contenu est masqué.
export function visibleCardLines(lines: readonly CardLine[], collapsed: ReadonlySet<string>): { line: CardLine; collapsed: boolean; foldable: boolean }[] {
  const out: { line: CardLine; collapsed: boolean; foldable: boolean }[] = [];
  // Pile des sections ouvertes : niveau (titres) ou 'details'.
  const hidden: { until: number | 'details' }[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i];
    if (l.kind === 'heading') {
      while (hidden.length > 0) {
        const top = hidden[hidden.length - 1];
        if (top.until !== 'details' && top.until >= l.level) hidden.pop();
        else break;
      }
    }
    if (l.kind === 'details-start') continue;
    if (l.kind === 'details-end') {
      const idx = hidden.map((h) => h.until).lastIndexOf('details');
      if (idx >= 0) hidden.splice(idx);
      continue;
    }
    const isHidden = hidden.length > 0;
    if (l.kind === 'heading') {
      const isCollapsed = collapsed.has(l.section);
      if (!isHidden) out.push({ line: l, collapsed: isCollapsed, foldable: true });
      if (isCollapsed) hidden.push({ until: l.level });
      continue;
    }
    if (l.kind === 'summary') {
      const isCollapsed = collapsed.has(l.section);
      if (!isHidden) out.push({ line: l, collapsed: isCollapsed, foldable: true });
      if (isCollapsed) hidden.push({ until: 'details' });
      continue;
    }
    if (isHidden) continue;
    if (l.kind === 'blank' && i > 0 && lines[i].kind === 'blank') {
      // <details> ouvrant : masqué plus haut ; lignes vides ordinaires gardées.
    }
    out.push({ line: l, collapsed: false, foldable: false });
  }
  return out;
}

// Coche / décoche la case de la ligne `line` (index 0-based) du texte.
export function toggleTaskLine(text: string, line: number): string {
  const lines = text.split('\n');
  const raw = lines[line];
  if (raw === undefined) return text;
  const m = /^(\s*[-*+]\s+\[)([ xX])(\].*)$/.exec(raw);
  if (!m) return text;
  lines[line] = `${m[1]}${m[2] === ' ' ? 'x' : ' '}${m[3]}`;
  return lines.join('\n');
}

export function readCollapsedSections(node: { collapsedSections?: unknown }): Set<string> {
  const v = node.collapsedSections;
  return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
}

export function toggleCollapsedSection(current: ReadonlySet<string>, section: string): string[] | undefined {
  const next = new Set(current);
  if (next.has(section)) next.delete(section);
  else next.add(section);
  return next.size > 0 ? [...next] : undefined;
}
