import { describe, expect, it } from 'vitest';

import { DEFAULT_AI_GATEWAY, type AiGatewaySettings } from './aiPolicy';
import { AI_SKILL_MAX_CHARS, folderExists, listSkills, parseSkill, resolveSkills } from './aiSkills';

const gateway: AiGatewaySettings = { ...DEFAULT_AI_GATEWAY, enabled: true };

const note = (relPath: string): VaultTreeNode => ({ type: 'note', relPath, name: relPath.split('/').pop() ?? relPath, kind: 'markdown' }) as VaultTreeNode;
const folder = (relPath: string, children: VaultTreeNode[]): VaultTreeNode => ({ type: 'folder', relPath, name: relPath.split('/').pop() ?? relPath, children });

const tree: VaultTreeNode[] = [
  note('Accueil.md'),
  folder('Skills', [note('Skills/Relecture.md'), note('Skills/Ton.mdx'), folder('Skills/Roman', [note('Skills/Roman/Dialogues.md')])]),
  folder('Autre', [note('Autre/Skills.md')]),
];

describe('listSkills', () => {
  it('liste les notes du dossier, sous-dossiers compris, triées', () => {
    expect(listSkills(tree, 'Skills').map((s) => [s.relPath, s.name])).toEqual([
      ['Skills/Roman/Dialogues.md', 'Dialogues'],
      ['Skills/Relecture.md', 'Relecture'],
      ['Skills/Ton.mdx', 'Ton'],
    ]);
  });
  it('dossier configurable, casse ignorée, jamais la note du même nom', () => {
    expect(listSkills(tree, 'skills/roman').map((s) => s.name)).toEqual(['Dialogues']);
    expect(listSkills(tree, 'Inexistant')).toEqual([]);
  });
  it('sait si le dossier existe', () => {
    expect(folderExists(tree, 'Skills')).toBe(true);
    expect(folderExists(tree, 'skills/Roman')).toBe(true);
    expect(folderExists(tree, 'Fiches')).toBe(false);
  });
});

describe('parseSkill', () => {
  it('sépare la description du frontmatter et le texte', () => {
    expect(parseSkill('---\ndescription: Relire sans réécrire\n---\nDis ce qui marche.\n')).toEqual({ description: 'Relire sans réécrire', body: 'Dis ce qui marche.' });
    expect(parseSkill('Juste du texte')).toEqual({ description: undefined, body: 'Juste du texte' });
  });
});

describe('resolveSkills', () => {
  const files: Record<string, string> = {
    'Skills/Relecture.md': '---\ndescription: d\n---\nRelis sans réécrire.',
    'Skills/Vide.md': '---\ndescription: d\n---\n',
    'Privé/Secret.md': 'secret',
    'Skills/Longue.md': 'x'.repeat(AI_SKILL_MAX_CHARS + 500),
  };
  const readFile = async (p: string) => {
    if (!(p in files)) throw new Error('absent');
    return files[p];
  };

  it('assemble les skills actives (sans frontmatter) dans un bloc de consignes', async () => {
    const r = await resolveSkills({ gateway, locked: [], paths: ['Skills/Relecture.md'], readFile });
    expect(r.used).toEqual([{ relPath: 'Skills/Relecture.md', name: 'Relecture' }]);
    expect(r.block).toContain('SKILLS ACTIVÉES');
    expect(r.block).toContain('### Skill « Relecture » (Skills/Relecture.md)\nRelis sans réécrire.');
    expect(r.block).not.toContain('description');
  });
  it('sans skill : bloc vide', async () => {
    expect((await resolveSkills({ gateway, locked: [], paths: [], readFile })).block).toBe('');
  });
  it('ne lit JAMAIS une skill verrouillée, hors dossiers autorisés ou si la passerelle est éteinte', async () => {
    const reads: string[] = [];
    const spy = async (p: string) => (reads.push(p), readFile(p));
    const locked = await resolveSkills({ gateway, locked: ['Privé'], paths: ['Privé/Secret.md'], readFile: spy });
    expect(locked.block).toBe('');
    expect(locked.denied[0].relPath).toBe('Privé/Secret.md');
    const outside = await resolveSkills({ gateway: { ...gateway, allowedFolders: ['Roman'] }, locked: [], paths: ['Skills/Relecture.md'], readFile: spy });
    expect(outside.denied).toHaveLength(1);
    const off = await resolveSkills({ gateway: { ...DEFAULT_AI_GATEWAY, enabled: false }, locked: [], paths: ['Skills/Relecture.md'], readFile: spy });
    expect(off.denied).toHaveLength(1);
    expect(reads).toEqual([]);
  });
  it('signale une note supprimée ou vide, sans bloquer les autres', async () => {
    const r = await resolveSkills({ gateway, locked: [], paths: ['Skills/Absente.md', 'Skills/Vide.md', 'Skills/Relecture.md'], readFile });
    expect(r.used.map((u) => u.name)).toEqual(['Relecture']);
    expect(r.denied.map((d) => d.reason)).toEqual(['Note introuvable (supprimée ou renommée ?).', 'La note est vide.']);
  });
  it('tronque une skill trop longue avec avertissement, et plafonne le total', async () => {
    const r = await resolveSkills({ gateway, locked: [], paths: ['Skills/Longue.md'], readFile });
    expect(r.block).toContain('… (tronquée)');
    expect(r.warnings[0]).toMatch(/tronquée/);
    const total = await resolveSkills({ gateway, locked: [], paths: ['Skills/Relecture.md', 'Skills/Longue.md'], readFile, maxChars: 40 });
    expect(total.used.map((u) => u.name)).toEqual(['Relecture', 'Longue']);
    expect(total.block.length).toBeLessThan(600);
  });
});
