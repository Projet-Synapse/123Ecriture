import { describe, expect, it } from 'vitest';

import { DEFAULT_AI_GATEWAY, type AiGatewaySettings } from './aiPolicy';
import {
  addEllieAttachment,
  applyWikilinkPick,
  canAttachNote,
  filterEllieAttachableNotes,
  findOpenWikilinkQuery,
  historyContentWithAttachments,
  isAttachableNote,
  listEllieAttachableNotes,
  removeEllieAttachment,
  resolveAttachments,
  ELLIE_ATTACHMENTS_MAX,
} from './ellieAttachments';

const enabled: AiGatewaySettings = { ...DEFAULT_AI_GATEWAY, enabled: true };

function note(relPath: string, name?: string, kind: VaultEntryKind = 'markdown'): VaultNoteNode {
  return { type: 'note', relPath, name: name ?? relPath.replace(/\.mdx?$/i, ''), modifiedAt: 0, kind };
}

describe('notes joignables', () => {
  it('n’accepte que les notes markdown hors dossiers cachés', () => {
    expect(isAttachableNote({ relPath: 'Roman/Chapitre 1.md', kind: 'markdown' })).toBe(true);
    expect(isAttachableNote({ relPath: 'Idée.mdx', kind: 'markdown' })).toBe(true);
    expect(isAttachableNote({ relPath: 'Carte.canvas', kind: 'canvas' })).toBe(false);
    expect(isAttachableNote({ relPath: 'schema.chart', kind: 'chart' })).toBe(false);
    expect(isAttachableNote({ relPath: '.123ecriture/ellie-conversations.json', kind: 'markdown' })).toBe(false);
    expect(isAttachableNote({ relPath: '.trash/Ancienne.md', kind: 'markdown' })).toBe(false);
  });

  it('liste et trie les notes, et filtre par nom (accents ignorés)', () => {
    const tree: VaultTreeNode[] = [
      {
        type: 'folder',
        relPath: 'Roman',
        name: 'Roman',
        children: [note('Roman/Été.md', 'Été'), note('Roman/Plan.canvas', 'Plan', 'canvas')],
      },
      note('Alpha.md', 'Alpha'),
      {
        type: 'folder',
        relPath: '.trash',
        name: '.trash',
        children: [note('.trash/Old.md', 'Old')],
      },
    ];
    const listed = listEllieAttachableNotes(tree);
    expect(listed.map((n) => n.name)).toEqual(['Alpha', 'Été']);
    expect(filterEllieAttachableNotes(listed, 'ete').map((n) => n.name)).toEqual(['Été']);
    expect(filterEllieAttachableNotes(listed, 'roman/').map((n) => n.relPath)).toEqual(['Roman/Été.md']);
    expect(filterEllieAttachableNotes(listed, '   ')).toHaveLength(2);
  });

  it('ajoute sans doublon et respecte le plafond', () => {
    const a = { relPath: 'A.md', name: 'A' };
    const b = { relPath: 'B.md', name: 'B' };
    expect(addEllieAttachment([a], a)).toEqual([a]);
    expect(addEllieAttachment([a], b)).toEqual([a, b]);
    expect(removeEllieAttachment([a, b], 'A.md')).toEqual([b]);
    const many = Array.from({ length: ELLIE_ATTACHMENTS_MAX }, (_, i) => ({ relPath: `${i}.md`, name: `${i}` }));
    expect(addEllieAttachment(many, { relPath: 'x.md', name: 'x' })).toHaveLength(ELLIE_ATTACHMENTS_MAX);
  });
});

describe('autorisation et assemblage', () => {
  it('refuse une note verrouillée, hors dossier autorisé, ou passerelle éteinte', () => {
    expect(canAttachNote(DEFAULT_AI_GATEWAY, [], 'A.md').ok).toBe(false);
    expect(canAttachNote(enabled, ['Privé'], 'Privé/secret.md').ok).toBe(false);
    expect(canAttachNote({ ...enabled, allowedFolders: ['Public'] }, [], 'Autre/x.md').ok).toBe(false);
    expect(canAttachNote(enabled, [], 'Public.md')).toEqual({ ok: true });
  });

  it('joint le contenu autorisé, ignore le doublon de la note ouverte, et signale les refus', async () => {
    const result = await resolveAttachments({
      gateway: enabled,
      locked: ['Privé'],
      refs: [
        { relPath: 'Ouverte.md', name: 'Ouverte' },
        { relPath: 'Public.md', name: 'Public' },
        { relPath: 'Privé/x.md', name: 'Secret' },
        { relPath: 'Public.md', name: 'Public' },
      ],
      readFile: async (p) => {
        if (p === 'Public.md') return 'dragon visible';
        throw new Error('ne devrait pas lire une note refusée');
      },
      excludeRelPath: 'Ouverte.md',
    });
    expect(result.attached).toEqual([{ relPath: 'Public.md', name: 'Public' }]);
    expect(result.promptBlock).toContain('dragon visible');
    expect(result.promptBlock).toContain('Public.md');
    expect(result.promptBlock).toContain('verrouillé');
    expect(result.promptBlock).not.toContain('Ouverte');
    expect(result.denied).toHaveLength(1);
    expect(result.denied[0].reason).toMatch(/verrouillé/);
  });

  it('tronque quand le budget total est dépassé et avertit', async () => {
    const result = await resolveAttachments({
      gateway: enabled,
      locked: [],
      refs: [
        { relPath: 'Longue.md', name: 'Longue' },
        { relPath: 'Suite.md', name: 'Suite' },
      ],
      readFile: async (p) => (p === 'Longue.md' ? 'abcdefghij' : 'suite'),
      maxChars: 6,
    });
    expect(result.packed[0].truncated).toBe(true);
    expect(result.packed[0].content).toContain('… (tronqué)');
    expect(result.promptBlock).toContain('abcdef');
    expect(result.promptBlock).not.toContain('suite');
    expect(result.warnings.some((w) => /tronqué/i.test(w))).toBe(true);
    expect(result.warnings.some((w) => /Suite/.test(w))).toBe(true);
  });

  it('signale une note illisible sans faire échouer les autres', async () => {
    const result = await resolveAttachments({
      gateway: enabled,
      locked: [],
      refs: [
        { relPath: 'Manquante.md', name: 'Manquante' },
        { relPath: 'Ok.md', name: 'Ok' },
      ],
      readFile: async (p) => {
        if (p === 'Ok.md') return 'bonjour';
        throw new Error('missing');
      },
    });
    expect(result.attached.map((a) => a.name)).toEqual(['Ok']);
    expect(result.denied[0].reason).toMatch(/Impossible de lire/);
    expect(result.promptBlock).toContain('bonjour');
  });
});

describe('historique et raccourci [[', () => {
  it('ajoute une ligne de références lisible, y compris sans texte', () => {
    const refs = [
      { relPath: 'Roman/A.md', name: 'A' },
      { relPath: 'B.md', name: 'B' },
    ];
    expect(historyContentWithAttachments('Résume ça.', refs)).toContain('📎 Joint : « A » (Roman/A.md), « B » (B.md)');
    expect(historyContentWithAttachments('  ', refs)).toBe('📎 Joint : « A » (Roman/A.md), « B » (B.md)');
    expect(historyContentWithAttachments('hello', [])).toBe('hello');
  });

  it('détecte un [[ ouvert au curseur et insère le nom', () => {
    expect(findOpenWikilinkQuery('Voir [[Cha', 10)).toEqual({ start: 5, end: 10, query: 'Cha' });
    expect(findOpenWikilinkQuery('Voir [[A]] et [[', 16)?.query).toBe('');
    expect(findOpenWikilinkQuery('Voir [[A]] suite', 10)).toBeNull();
    expect(findOpenWikilinkQuery('Voir [[A\n', 9)).toBeNull();
    const applied = applyWikilinkPick('Voir [[Cha', 10, 'Chapitre 1');
    expect(applied).toEqual({ text: 'Voir [[Chapitre 1]]', cursor: 19 });
  });
});
