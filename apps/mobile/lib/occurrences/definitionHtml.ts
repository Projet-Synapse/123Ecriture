// ✒️ 123ECRITURE — lib/occurrences/definitionHtml.ts — mini-rendu Markdown sûr pour l'aperçu d'une définition
//////////////////////////////////////////////////////////////////////////////
//
// L'aperçu sous le curseur (lib/editor/occurrencePreview.ts) doit rester
// léger : il vit aussi dans la WebView de l'éditeur Android, où embarquer
// markdown-it alourdirait le bundle. Sous-ensemble suffisant pour une
// définition courte : titres (en gras), paragraphes, listes, **gras**,
// *italique*, ~~barré~~, `code`, [[lien|alias]] et [texte](url) rendus en
// TEXTE (aucun lien cliquable — rien ne doit naviguer depuis la bulle).
//
// Sûreté : tout le texte est ÉCHAPPÉ avant d'ajouter nos propres balises ;
// aucune balise HTML de l'utilisatrice n'est interprétée.
//
//////////////////////////////////////////////////////////////////////////////

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function inline(text: string): string {
  let s = escapeHtml(text);
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/!?\[\[([^\]|]*)\|([^\]]*)\]\]/g, '<span class="cm-occ-link">$2</span>');
  s = s.replace(/!?\[\[([^\]]*)\]\]/g, '<span class="cm-occ-link">$1</span>');
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '<span class="cm-occ-link">$1</span>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
  s = s.replace(/(^|[^\p{L}_])_([^_]+)_(?![\p{L}_])/gu, '$1<em>$2</em>');
  s = s.replace(/~~([^~]+)~~/g, '<s>$1</s>');
  return s;
}

export function renderDefinitionHtml(markdown: string, maxChars = 1200): string {
  let src = (markdown ?? '').replace(/\r\n?/g, '\n').trim();
  if (src.length > maxChars) src = `${src.slice(0, maxChars).trimEnd()}…`;
  if (!src) return '';
  const blocks: string[] = [];
  let list: string[] | null = null;
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) blocks.push(`<p>${para.map(inline).join('<br>')}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) blocks.push(`<ul>${list.map((li) => `<li>${inline(li)}</li>`).join('')}</ul>`);
    list = null;
  };
  for (const line of src.split('\n')) {
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (!line.trim()) {
      flushPara();
      flushList();
    } else if (heading) {
      flushPara();
      flushList();
      blocks.push(`<p><strong>${inline(heading[1])}</strong></p>`);
    } else if (item) {
      flushPara();
      (list ??= []).push(item[1]);
    } else {
      flushList();
      para.push(line.replace(/^>\s?/, ''));
    }
  }
  flushPara();
  flushList();
  return blocks.join('');
}
