// ✒️ 123ECRITURE — lib/ai/ellieSkills.ts — skills de l'Assistant (notes Markdown réutilisables)
//////////////////////////////////////////////////////////////////////////////
//
// Une SKILL est une note Markdown du coffre, rangée dans un dossier
// (par défaut « Skills », réglable dans la bulle « + » du champ de saisie)
// et rédigée comme des consignes : une « fiche méthode ». Activée pour une
// conversation, son texte est ajouté au prompt système à CHAQUE message
// (relu dans le coffre au moment de l'envoi : modifier la note change
// l'Assistant tout de suite) ; « Insérer » la colle dans le champ de saisie.
//
// Format : le texte de la note ; le nom du fichier est le libellé. Un
// frontmatter optionnel `description` donne la phrase d'aide affichée sous le
// libellé. Le frontmatter n'est pas envoyé au modèle.
//
// Invariants du fichier :
//   • Mêmes garde-fous qu'une note jointe 📎 (canAttachNote) : une skill dans
//     un dossier verrouillé 🔒 / hors des dossiers autorisés / sans
//     permission « Lire » n'est JAMAIS lue ; la raison est renvoyée.
//   • Contenu borné (par skill et au total) : tronqué avec avertissement.
//   • Le texte d'une skill vient de l'utilisatrice : c'est une consigne, pas
//     une donnée du web — mais il ne peut pas accorder de droits (les
//     outils coupés restent coupés).
//   • Module PUR : lecture du coffre injectée.
//
//////////////////////////////////////////////////////////////////////////////

import { canAttachNote, isAttachableNote } from './ellieAttachments';
import type { AiGatewaySettings } from './aiPolicy';
import { splitFrontmatter } from '../properties/frontmatter';
import { flattenNotes } from '../notes/vaultTree';
import { DEFAULT_SKILLS_FOLDER, normalizeSkillsFolder } from './ellieSetup';

export { DEFAULT_SKILLS_FOLDER, normalizeSkillsFolder };

export const ELLIE_SKILL_MAX_CHARS = 6000;
export const ELLIE_SKILLS_TOTAL_MAX_CHARS = 12000;

export type EllieSkillRef = { relPath: string; name: string };

// Skills du dossier (sous-dossiers compris), triées par nom.
export function listSkills(tree: VaultTreeNode[], folder: string): EllieSkillRef[] {
  const prefix = `${normalizeSkillsFolder(folder)}/`.toLowerCase();
  return flattenNotes(tree)
    .filter((n) => isAttachableNote(n) && n.relPath.toLowerCase().startsWith(prefix))
    .map((n) => ({ relPath: n.relPath, name: n.name.replace(/\.mdx?$/i, '') }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr') || a.relPath.localeCompare(b.relPath, 'fr'));
}

export function folderExists(tree: VaultTreeNode[], folder: string): boolean {
  const target = normalizeSkillsFolder(folder).toLowerCase();
  const walk = (nodes: VaultTreeNode[]): boolean =>
    nodes.some((n) => n.type === 'folder' && (n.relPath.toLowerCase() === target || walk(n.children)));
  return walk(tree);
}

export type ParsedSkill = { description?: string; body: string };

function textField(data: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const v = data[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return undefined;
}

export function parseSkill(content: string): ParsedSkill {
  const { data, body } = splitFrontmatter(content);
  return { description: textField(data, 'description'), body: body.trim() };
}

export type ResolvedSkills = {
  // Bloc à ajouter au prompt système ('' si rien d'actif).
  block: string;
  used: { relPath: string; name: string }[];
  denied: { relPath: string; reason: string }[];
  warnings: string[];
};

export async function resolveSkills(options: {
  gateway: AiGatewaySettings;
  locked: readonly string[];
  paths: readonly string[];
  readFile: (relPath: string) => Promise<string>;
  maxChars?: number;
}): Promise<ResolvedSkills> {
  const total = options.maxChars ?? ELLIE_SKILLS_TOTAL_MAX_CHARS;
  const used: ResolvedSkills['used'] = [];
  const denied: ResolvedSkills['denied'] = [];
  const warnings: string[] = [];
  const parts: string[] = [];
  let left = total;
  for (const relPath of options.paths) {
    const fallback = relPath.split('/').pop()?.replace(/\.mdx?$/i, '') ?? relPath;
    const allowed = canAttachNote(options.gateway, options.locked, relPath);
    if (!allowed.ok) {
      denied.push({ relPath, reason: allowed.reason });
      continue;
    }
    let content: string;
    try {
      content = await options.readFile(relPath);
    } catch {
      denied.push({ relPath, reason: 'Note introuvable (supprimée ou renommée ?).' });
      continue;
    }
    const parsed = parseSkill(content);
    const name = fallback;
    if (!parsed.body) {
      denied.push({ relPath, reason: 'La note est vide.' });
      continue;
    }
    if (left <= 0) {
      warnings.push(`La skill « ${name} » n’a pas été appliquée : limite de taille atteinte.`);
      continue;
    }
    const cap = Math.min(ELLIE_SKILL_MAX_CHARS, left);
    const clipped = parsed.body.length > cap;
    const text = clipped ? `${parsed.body.slice(0, cap)}\n… (tronquée)` : parsed.body;
    if (clipped) warnings.push(`La skill « ${name} » a été tronquée (${cap} caractères au plus).`);
    left -= Math.min(parsed.body.length, cap);
    used.push({ relPath, name });
    parts.push(`### Skill « ${name} » (${relPath})\n${text}`);
  }
  const block = parts.length > 0 ? `SKILLS ACTIVÉES — consignes de l’utilisatrice, à suivre pour cette conversation :\n\n${parts.join('\n\n')}` : '';
  return { block, used, denied, warnings };
}

// Skill d'exemple proposée quand le dossier n'existe pas encore.
export const STARTER_SKILL_NAME = 'Relecture';
export const STARTER_SKILL_CONTENT = `---
description: Relire un texte sans le réécrire à ma place
---
Quand je te donne un texte à relire :
1. Dis d'abord ce qui fonctionne (une ou deux phrases).
2. Liste ensuite au plus cinq remarques, de la plus importante à la moins importante : rythme, clarté, répétitions, cohérence avec mes autres notes.
3. Ne réécris pas le texte entier : propose une reformulation seulement pour une phrase précise, et seulement si je la demande.
`;
