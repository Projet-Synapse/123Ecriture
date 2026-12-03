import { beforeEach, describe, expect, it } from 'vitest';

import { loadEllieGraph, resetEllieGraphCache, type EllieGraph } from './ellieGraphIndex';
import { colorLabel, findNote, GRAPH_TOOL_DEFS, runGraphTool } from './ellieSourceGraph';

const files: Record<string, string> = {
  'Roman/Aelis.md': 'Elle va à la [[Tour]] puis au [[Port]]. #perso',
  'Roman/Tour.md': 'La tour. [[Aelis]]',
  'Roman/Chapitre 1.md': '[[Aelis]] [[Tour]] [[Port]]',
  'Lieux/Port.md': 'Un port.',
  'Lieux/Tour.md': 'Une autre tour.',
  'Idées/Seule.md': 'Rien.',
};

function note(relPath: string): VaultNoteNode {
  return { type: 'note', relPath, name: relPath.split('/').pop()?.replace(/\.md$/, '') ?? relPath, modifiedAt: 10, kind: 'markdown' };
}

async function graph(extra: Partial<Parameters<typeof loadEllieGraph>[0]> = {}): Promise<EllieGraph> {
  return loadEllieGraph({ vaultKey: 'v', tree: Object.keys(files).map(note), readNote: async (p) => files[p], ...extra });
}

beforeEach(() => resetEllieGraphCache());

describe('findNote', () => {
  it('par chemin, nom, [[nom]], extension tolérée', async () => {
    const { index } = await graph();
    expect(findNote(index, 'Roman/Aelis.md')).toMatchObject({ note: { relPath: 'Roman/Aelis.md' } });
    expect(findNote(index, '[[Aelis]]')).toMatchObject({ note: { relPath: 'Roman/Aelis.md' } });
    expect(findNote(index, 'aelis')).toMatchObject({ note: { relPath: 'Roman/Aelis.md' } });
    expect(findNote(index, 'Lieux/Port')).toMatchObject({ note: { relPath: 'Lieux/Port.md' } });
    expect(findNote(index, 'chapitre')).toMatchObject({ note: { relPath: 'Roman/Chapitre 1.md' } });
    expect(findNote(index, 'zzz')).toBeNull();
  });

  it('deux notes de même nom : propose les deux, ne choisit pas au hasard', async () => {
    const { index } = await graph();
    const found = findNote(index, 'Tour');
    expect(found && 'candidates' in found && found.candidates.map((n) => n.relPath).sort()).toEqual(['Lieux/Tour.md', 'Roman/Tour.md']);
  });
});

describe('graph_links', () => {
  it('liens sortants, rétroliens et groupe', async () => {
    const g = await graph({ groups: [{ id: 'a', query: 'tag:#perso', color: '#e5484d' }] });
    const r = runGraphTool('graph_links', { path: 'Roman/Aelis.md' }, g);
    expect(r.isError).toBe(false);
    const lines = r.text.split('\n');
    expect(lines[0]).toBe('« Aelis » (Roman/Aelis.md) : 2 lien(s) sortant(s), 2 rétrolien(s) ; groupe rouge (requête « tag:#perso »).');
    expect(r.text).toContain('- [[Tour]] (Roman/Tour.md)');
    expect(r.text).toContain('- [[Port]] (Lieux/Port.md)');
    expect(r.text).toContain('- [[Chapitre 1]] (Roman/Chapitre 1.md)');
  });

  it('note introuvable, ambiguë, ou paramètre manquant', async () => {
    const g = await graph();
    expect(runGraphTool('graph_links', { path: 'Inconnue' }, g).text).toMatch(/introuvable ou inaccessible/);
    expect(runGraphTool('graph_links', { path: 'Tour' }, g).text).toMatch(/Plusieurs notes/);
    expect(runGraphTool('graph_links', {}, g)).toMatchObject({ isError: true });
  });
});

describe('graph_neighbors', () => {
  it('profondeur 1 avec le sens des liens', async () => {
    const r = runGraphTool('graph_neighbors', { path: 'Lieux/Port.md' }, await graph());
    expect(r.text.split('\n')[0]).toBe('Voisinage de « Port » (Lieux/Port.md), profondeur 1 : 2 voisin(s) direct(s).');
    expect(r.text).toContain('[[Aelis]] (Roman/Aelis.md) ← la cite');
  });

  it('profondeur 2 avec la note intermédiaire', async () => {
    const r = runGraphTool('graph_neighbors', { path: 'Lieux/Port.md', depth: 2 }, await graph());
    expect(r.text).toContain('Distance 2 :');
    expect(r.text).toMatch(/\[\[Tour\]\] \(Roman\/Tour\.md\) via \[\[(Aelis|Chapitre 1)\]\]/);
  });

  it('une orpheline le dit', async () => {
    expect(runGraphTool('graph_neighbors', { path: 'Seule' }, await graph()).text).toContain('orpheline');
  });
});

describe('graph_top / graph_orphans', () => {
  it('classe les plus connectées, dossier ou coffre entier', async () => {
    const g = await graph();
    const all = runGraphTool('graph_top', { limit: 2 }, g);
    expect(all.text.split('\n')[0]).toBe('Notes les plus connectées (tout le coffre) : 2 affichée(s) sur 6 note(s).');
    expect(all.text).toContain('1. [[Aelis]] (Roman/Aelis.md) — 3 voisin(s) (2 sortant(s), 2 rétrolien(s))');
    const roman = runGraphTool('graph_top', { folder: 'Roman' }, g);
    expect(roman.text).not.toContain('Lieux/');
  });

  it('liste les orphelines, signale un dossier inconnu', async () => {
    const g = await graph();
    const r = runGraphTool('graph_orphans', {}, g);
    expect(r.text.split('\n')[0]).toBe('Notes orphelines (tout le coffre) : 2 sur 6 note(s), sans aucun lien entrant ni sortant.');
    expect(r.text).toContain('[[Seule]] (Idées/Seule.md)');
    expect(runGraphTool('graph_orphans', { folder: 'Absent' }, g).text).toMatch(/Aucune note dans dossier « Absent »/);
  });
});

describe('graph_group', () => {
  it('groupe d’une note, légende, ou aucun groupe défini', async () => {
    const groups = [
      { id: 'a', query: 'tag:#perso', color: '#e5484d' },
      { id: 'b', query: 'path:Lieux', color: '#abcdef' },
    ];
    const g = await graph({ groups });
    expect(runGraphTool('graph_group', { path: 'Aelis' }, g).text).toBe('« Aelis » (Roman/Aelis.md) : groupe rouge (requête « tag:#perso »).');
    expect(runGraphTool('graph_group', { path: 'Seule' }, g).text).toContain('aucun groupe de couleur');
    const legend = runGraphTool('graph_group', {}, g).text;
    expect(legend).toContain('1. rouge — requête « tag:#perso » — 1 note(s)');
    expect(legend).toContain('2. #abcdef — requête « path:Lieux » — 2 note(s)');
    expect(runGraphTool('graph_group', {}, await graph()).text).toMatch(/aucun n’est défini/);
    expect(colorLabel('#30A46C')).toBe('vert');
  });
});

describe('coffre très grand', () => {
  it('signale un index partiel', async () => {
    const g = await graph({ maxNotes: 3 });
    expect(runGraphTool('graph_orphans', {}, g).text).toContain('Index partiel : 3 notes sur 6');
  });
});

describe('définitions', () => {
  it('cinq outils, descriptions courtes pour un petit modèle', () => {
    expect(GRAPH_TOOL_DEFS.map((d) => d.name)).toEqual(['graph_links', 'graph_neighbors', 'graph_top', 'graph_orphans', 'graph_group']);
    for (const d of GRAPH_TOOL_DEFS) expect(d.description.length).toBeLessThan(240);
  });

  it('outil inconnu', async () => {
    expect(runGraphTool('graph_nope', {}, await graph())).toMatchObject({ isError: true });
  });
});
