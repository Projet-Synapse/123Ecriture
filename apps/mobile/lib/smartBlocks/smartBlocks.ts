// ✒️ 123ECRITURE — lib/smartBlocks/smartBlocks.ts — socle des « interfaces intelligentes » (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Une interface intelligente est un BLOC TYPÉ dans la note, dont le contenu
// est lu, affiché et (selon le type) tenu à jour par l'appli. Syntaxe
// commune : un bloc de code délimité dont le langage est « 123-<type> » :
//
//   ```123-fiche        ← données des supertags (lib/supertags/dataBlock)
//   Âge: 900
//   ```
//
// Le préfixe « 123- » évite toute collision avec un vrai langage de code ;
// ailleurs (Obsidian, GitHub) le bloc reste du texte brut lisible.
//
// Registre : chaque type déclare son analyse (parse), sa sérialisation, son
// emplacement (« head » = seulement en tête du corps, après le frontmatter ;
// « anywhere » = n'importe où) et, en option, une mise à jour automatique
// (update) appelée sur action de l'appli, jamais à chaque frappe. Le rendu
// (carte dans l'éditeur / l'aperçu) est rattaché côté interface par type.
// Types prévus : 123-fiche (PR 1), 123-requete (PR 6), 123-sommaire (futur).
// Voir docs/SMART-INTERFACES.md.
//
//////////////////////////////////////////////////////////////////////////////

export const SMART_PREFIX = '123-';

export type SmartBlockContext = { relPath: string; body: string };

export type SmartBlockType<T = unknown> = {
  type: string;
  label: string;
  placement: 'head' | 'anywhere';
  // Contenu brut (entre les délimiteurs) → valeur ; ne lève jamais.
  parse: (content: string) => T;
  // Valeur → contenu brut (sans délimiteurs) ; '' = bloc à supprimer.
  serialize: (value: T) => string;
  // Mise à jour automatique (ex. sommaire) : nouvelle valeur, ou null si
  // rien ne change. Appelée sur action explicite ou à la sauvegarde.
  update?: (value: T, ctx: SmartBlockContext) => T | null;
  // Rendu Markdown lisible écrit SOUS le bloc (lib/smartBlocks/rendu) :
  // facultatif, pour les types dont le contenu est calculé.
  render?: (value: T, ctx: SmartBlockContext) => string;
};

const registry = new Map<string, SmartBlockType<never>>();

export function registerSmartBlockType<T>(def: SmartBlockType<T>): SmartBlockType<T> {
  registry.set(def.type, def as unknown as SmartBlockType<never>);
  return def;
}

export function smartBlockType(type: string): SmartBlockType<unknown> | undefined {
  return registry.get(type) as SmartBlockType<unknown> | undefined;
}

export function smartBlockTypes(): string[] {
  return [...registry.keys()];
}

export function smartLang(type: string): string {
  return SMART_PREFIX + type;
}

export type SmartBlockMatch = {
  type: string;
  content: string;
  // Position du bloc brut dans le texte analysé (délimiteurs compris, fin
  // de ligne finale comprise).
  start: number;
  end: number;
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Bloc d'un type donné en TÊTE d'un corps (lignes vides tolérées avant,
// lignes vides suivantes rattachées au bloc). Coût constant : pas de
// parcours du texte.
export function leadingSmartBlock(body: string, type: string): (SmartBlockMatch & { raw: string; rest: string }) | null {
  const lang = smartLang(type);
  if (body.indexOf('```' + lang) === -1) return null;
  const re = new RegExp('^((?:[ \\t]*\\r?\\n)*)```' + escapeRe(lang) + '[ \\t]*\\r?\\n([\\s\\S]*?)(?:\\r?\\n)?```[ \\t]*(?:\\r?\\n|$)((?:[ \\t]*\\r?\\n)*)');
  const m = re.exec(body);
  if (!m) return null;
  return { type, content: m[2], start: 0, end: m[0].length, raw: m[0], rest: body.slice(m[0].length) };
}

// Tous les blocs intelligents d'un texte (pour un rendu ou une mise à jour
// explicite, jamais à chaque frappe). Ignore les blocs de code ordinaires.
export function findSmartBlocks(text: string): SmartBlockMatch[] {
  const out: SmartBlockMatch[] = [];
  const re = new RegExp('^```' + escapeRe(SMART_PREFIX) + '([\\p{L}\\p{N}_-]+)[ \\t]*\\r?\\n([\\s\\S]*?)(?:\\r?\\n)?^```[ \\t]*$\\r?\\n?', 'gmu');
  for (const m of text.matchAll(re)) out.push({ type: m[1], content: m[2], start: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
  return out;
}

export function serializeSmartBlock(type: string, content: string, eol: '\n' | '\r\n' = '\n'): string {
  if (!content) return '';
  return '```' + smartLang(type) + eol + content.split('\n').join(eol) + eol + '```' + eol;
}

// Applique les mises à jour automatiques des types qui en ont une ; renvoie
// le nouveau texte, ou null si rien ne change.
export function updateSmartBlocks(text: string, ctx: SmartBlockContext): string | null {
  let changed = false;
  let out = '';
  let last = 0;
  for (const b of findSmartBlocks(text)) {
    const def = smartBlockType(b.type);
    if (!def?.update) continue;
    const next = def.update(def.parse(b.content), ctx);
    if (next === null) continue;
    const eol = text.slice(b.start, b.end).includes('\r\n') ? '\r\n' : '\n';
    out += text.slice(last, b.start) + serializeSmartBlock(b.type, def.serialize(next), eol);
    last = b.end;
    changed = true;
  }
  return changed ? out + text.slice(last) : null;
}
