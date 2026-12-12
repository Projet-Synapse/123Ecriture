import { beforeEach, describe, expect, it, vi } from 'vitest';

import { nativeTaskListsBridge, nativeTasksBridge } from './nativeTasksAdapter';

// Coffre en mémoire : le pont natif ne parle qu'à readNote/writeNote.
const files = new Map<string, string>();
const writes: string[] = [];
vi.mock('./vaultBackend', () => ({
  activeVaultAdapter: {
    readNote: async (relPath: string) => {
      const value = files.get(relPath);
      if (value === undefined) throw new Error('introuvable');
      return value;
    },
    writeNote: async (relPath: string, content: string) => {
      writes.push(relPath);
      files.set(relPath, content);
    },
  },
}));

const NOTE = 'Lore/Eden.md';
const tasksOf = () => JSON.parse(files.get('.123ecriture/tasks.json') ?? '[]') as Task[];
const listsOf = () => (JSON.parse(files.get('.123ecriture/tasklists.json') ?? '{"lists":[]}') as { lists: TaskList[]; activeListId: string | null });

beforeEach(() => {
  files.clear();
  writes.length = 0;
  files.set(NOTE, '# Éden\n\nTexte de la note.');
});

async function setup() {
  await nativeTaskListsBridge.create('Éden');
  const other = (await nativeTaskListsBridge.create('Autre')).at(-1)!;
  const eden = (await nativeTaskListsBridge.list()).find((l) => l.name === 'Éden')!;
  return { eden, other };
}

describe('pont natif : association liste ↔ note', () => {
  it('associe une liste à une note, sans jamais toucher la note', async () => {
    const { eden } = await setup();
    const before = files.get(NOTE);
    await nativeTaskListsBridge.setLinkedNotes(eden.id, [NOTE, NOTE.toLowerCase()]);
    expect(listsOf().lists.find((l) => l.id === eden.id)?.linkedNotes).toEqual([NOTE]);
    expect(files.get(NOTE)).toBe(before);
    expect(writes).not.toContain(NOTE);
  });

  it('refuse d’associer un dossier de listes', async () => {
    const folder = (await nativeTaskListsBridge.create('Dossier', true)).at(-1)!;
    await expect(nativeTaskListsBridge.setLinkedNotes(folder.id, [NOTE])).rejects.toThrow();
  });

  it('suit le renommage d’une note et le déplacement d’un dossier', async () => {
    const { eden } = await setup();
    await nativeTaskListsBridge.setLinkedNotes(eden.id, [NOTE]);
    await nativeTaskListsBridge.remapNotePath(NOTE, 'Lore/Éden.md');
    expect(listsOf().lists.find((l) => l.id === eden.id)?.linkedNotes).toEqual(['Lore/Éden.md']);
    await nativeTaskListsBridge.remapNotePath('Lore', 'Monde/Lore');
    expect(listsOf().lists.find((l) => l.id === eden.id)?.linkedNotes).toEqual(['Monde/Lore/Éden.md']);
  });

  it('n’écrit rien (ni fichier créé) quand aucune association n’est concernée', async () => {
    // Coffre sans aucune liste : un renommage ne doit pas créer tasklists.json.
    await nativeTaskListsBridge.remapNotePath('A.md', 'B.md');
    expect(files.has('.123ecriture/tasklists.json')).toBe(false);
    // Avec des listes mais sans association : aucune écriture non plus.
    await setup();
    writes.length = 0;
    await nativeTaskListsBridge.remapNotePath('A.md', 'B.md');
    expect(writes).toEqual([]);
  });

  it('suppression de la note : l’association est conservée', async () => {
    const { eden } = await setup();
    await nativeTaskListsBridge.setLinkedNotes(eden.id, [NOTE]);
    files.delete(NOTE);
    expect(listsOf().lists.find((l) => l.id === eden.id)?.linkedNotes).toEqual([NOTE]);
    // Un renommage sans rapport ne la perd pas.
    await nativeTaskListsBridge.remapNotePath('Autre.md', 'X.md');
    expect(listsOf().lists.find((l) => l.id === eden.id)?.linkedNotes).toEqual([NOTE]);
  });

  it('dissocier tout retire la clé du fichier', async () => {
    const { eden } = await setup();
    await nativeTaskListsBridge.setLinkedNotes(eden.id, [NOTE]);
    await nativeTaskListsBridge.setLinkedNotes(eden.id, []);
    expect('linkedNotes' in listsOf().lists.find((l) => l.id === eden.id)!).toBe(false);
  });
});

describe('pont natif : tâches depuis l’aperçu de la note', () => {
  it('ajoute dans la liste associée SANS changer la liste active', async () => {
    const { eden, other } = await setup();
    await nativeTaskListsBridge.switch(other.id);
    await nativeTasksBridge.add('Écrire la chronologie', eden.id);
    expect(tasksOf().filter((t) => t.listId === eden.id).map((t) => t.text)).toEqual(['Écrire la chronologie']);
    expect(listsOf().activeListId).toBe(other.id);
  });

  it('refuse d’ajouter dans une liste inconnue ou un dossier', async () => {
    await expect(nativeTasksBridge.add('x', 'inconnue')).rejects.toThrow();
    const folder = (await nativeTaskListsBridge.create('Dossier', true)).at(-1)!;
    await expect(nativeTasksBridge.add('x', folder.id)).rejects.toThrow();
  });

  it('cocher met réellement la tâche à jour (même fichier que l’écran Tâches)', async () => {
    const { eden } = await setup();
    await nativeTasksBridge.add('Dessiner la carte', eden.id);
    const id = tasksOf()[0].id;
    await nativeTasksBridge.toggle(id);
    expect(tasksOf().find((t) => t.id === id)?.done).toBe(true);
    await nativeTasksBridge.toggle(id);
    expect(tasksOf().find((t) => t.id === id)?.done).toBe(false);
  });

  it('sans listId, l’ajout reste dans la liste active (écran Tâches inchangé)', async () => {
    const { other } = await setup();
    await nativeTaskListsBridge.switch(other.id);
    const out = await nativeTasksBridge.add('Dans la liste active');
    expect(out.every((t) => t.listId === other.id)).toBe(true);
  });
});
