import { describe, expect, it, vi } from 'vitest';

import {
  awaitWithTimeout,
  canWriteOwnedSave,
  emptyActiveNoteBuffer,
  openActiveNoteBuffer,
  readOwnedBufferContent,
  remapActiveNoteBuffer,
  updateOwnedBufferContent,
  type ActiveNoteBuffer,
} from './activeNoteBuffer';
import { applyOptimisticMove, applyOptimisticRename } from '../explorer/dragDrop';
import { createSequentialTaskQueue } from '../explorer/linkRewriteQueue';
import { convertNoteFormat, formatConversionBetween } from './renameTarget';

type MiniNote = { relPath: string; name: string; kind: 'markdown' };

describe('activeNoteBuffer — tampon atomique & anti-mélange lors des renommages', () => {
  it('ouvre et ferme une note de façon atomique avec son propriétaire', () => {
    const noteA: MiniNote = { relPath: 'A.md', name: 'A', kind: 'markdown' };
    const opened = openActiveNoteBuffer(noteA, 'Contenu de A');
    expect(opened.note).toEqual(noteA);
    expect(opened.ownerPath).toBe('A.md');
    expect(readOwnedBufferContent(opened, 'A.md')).toBe('Contenu de A');
    expect(readOwnedBufferContent(opened, 'B.md')).toBeNull();

    const cleared = emptyActiveNoteBuffer<MiniNote>();
    expect(cleared.note).toBeNull();
    expect(cleared.ownerPath).toBeNull();
    expect(cleared.content).toBe('');
  });

  it('clic sur la note B pendant la réécriture des liens de A → A′ : zéro mélange dans les deux sens', () => {
    const noteA: MiniNote = { relPath: 'A.md', name: 'A', kind: 'markdown' };
    const noteB: MiniNote = { relPath: 'B.md', name: 'B', kind: 'markdown' };

    // 1. A est ouverte puis renommée en A′
    let buf: ActiveNoteBuffer<MiniNote> = openActiveNoteBuffer(noteA, 'Texte original de A [[A]]');
    buf = remapActiveNoteBuffer(buf, 'A.md', 'A-prime.md', 'A-prime').buffer;
    expect(buf.note?.relPath).toBe('A-prime.md');
    expect(buf.ownerPath).toBe('A-prime.md');

    // 2. Pendant que updateLinksAfterRename tourne en arrière-plan, l'utilisateur clique sur B
    buf = openActiveNoteBuffer(noteB, 'Texte confidentiel de B');
    expect(buf.note?.relPath).toBe('B.md');
    expect(buf.ownerPath).toBe('B.md');

    // 3. Un lot tardif de updateLinksAfterRename qui vise A-prime.md NE lit PAS le tampon de B
    expect(readOwnedBufferContent(buf, 'A-prime.md')).toBeNull();
    expect(readOwnedBufferContent(buf, 'A.md')).toBeNull();

    // 4. Et s'il tente d'injecter le résultat réécrit de A-prime dans l'éditeur, c'est refusé
    const attempt = updateOwnedBufferContent(buf, 'A-prime.md', 'Texte réécrit de A [[A-prime]]');
    expect(attempt.accepted).toBe(false);
    expect(attempt.buffer.content).toBe('Texte confidentiel de B');
    expect(attempt.buffer.ownerPath).toBe('B.md');
  });

  it('saisie pendant un renommage : les sauvegardes sont bloquées tant que le chemin change, puis autorisées sur le nouveau chemin', () => {
    const noteA: MiniNote = { relPath: 'Note.md', name: 'Note', kind: 'markdown' };
    let buf = openActiveNoteBuffer(noteA, 'Début');
    const changing = new Set<string>(['Note.md', 'Note-renommee.md']);

    // Renommage optimiste en cours
    buf = remapActiveNoteBuffer(buf, 'Note.md', 'Note-renommee.md', 'Note-renommee').buffer;
    const edited = updateOwnedBufferContent(buf, 'Note-renommee.md', 'Début + frappe');
    expect(edited.accepted).toBe(true);
    buf = edited.buffer;

    // Pendant le renommage disque : ni l'ancien ni le nouveau chemin ne peuvent écrire
    expect(
      canWriteOwnedSave({
        targetPath: 'Note.md',
        activePath: buf.note?.relPath,
        ownerPath: buf.ownerPath,
        changing,
      }),
    ).toBe(false);
    expect(
      canWriteOwnedSave({
        targetPath: 'Note-renommee.md',
        activePath: buf.note?.relPath,
        ownerPath: buf.ownerPath,
        changing,
      }),
    ).toBe(false);

    // Une fois le renommage disque terminé : la sauvegarde cible bien le nouveau chemin
    changing.clear();
    expect(
      canWriteOwnedSave({
        targetPath: 'Note-renommee.md',
        activePath: buf.note?.relPath,
        ownerPath: buf.ownerPath,
        changing,
      }),
    ).toBe(true);
    // Et un vieux timer qui visait encore Note.md est toujours rejeté
    expect(
      canWriteOwnedSave({
        targetPath: 'Note.md',
        activePath: buf.note?.relPath,
        ownerPath: buf.ownerPath,
        changing,
      }),
    ).toBe(false);
  });

  it('renommage d’un dossier parent contenant la note active : garde la note ouverte et met à jour son propriétaire', () => {
    const note: MiniNote = { relPath: 'Projets/Roman/Chapitre 1.md', name: 'Chapitre 1', kind: 'markdown' };
    const buf = openActiveNoteBuffer(note, 'Il était une fois');

    const { buffer: remapped, changed, closed } = remapActiveNoteBuffer(
      buf,
      'Projets/Roman',
      'Projets/Trilogie',
      'Trilogie',
    );
    expect(changed).toBe(true);
    expect(closed).toBe(false);
    expect(remapped.note?.relPath).toBe('Projets/Trilogie/Chapitre 1.md');
    expect(remapped.note?.name).toBe('Chapitre 1');
    expect(remapped.ownerPath).toBe('Projets/Trilogie/Chapitre 1.md');
    expect(remapped.content).toBe('Il était une fois');
  });

  it('conversion .md ⇄ .mdx sur la note active : le tampon converti reste attaché au nouveau chemin', () => {
    const note: MiniNote = { relPath: 'Fiche.md', name: 'Fiche', kind: 'markdown' };
    let buf = openActiveNoteBuffer(note, 'Texte {accolade}');
    buf = remapActiveNoteBuffer(buf, 'Fiche.md', 'Fiche.mdx', 'Fiche').buffer;

    const conv = formatConversionBetween('Fiche.md', 'Fiche.mdx');
    expect(conv).toEqual({ from: '.md', to: '.mdx' });
    const converted = convertNoteFormat(readOwnedBufferContent(buf, 'Fiche.mdx') ?? '', conv!);
    const res = updateOwnedBufferContent(buf, 'Fiche.mdx', converted);
    expect(res.accepted).toBe(true);
    expect(res.buffer.ownerPath).toBe('Fiche.mdx');
    expect(res.buffer.content).toContain('\\{accolade\\}');
  });

  it('enchaînement rapide renommage puis déplacement : arbre optimiste + file FIFO cohérents', async () => {
    const initialTree: VaultTreeNode[] = [
      { type: 'folder', name: 'Archives', relPath: 'Archives', children: [] },
      { type: 'note', name: 'Brouillon', relPath: 'Brouillon.md', kind: 'markdown', modifiedAt: 0 },
    ];

    // 1. Renommage optimiste Brouillon.md -> Chapitre.md
    const renamed = applyOptimisticRename(initialTree, 'Brouillon.md', 'Chapitre');
    expect(renamed).not.toBeNull();
    expect(renamed!.renamedRelPath).toBe('Chapitre.md');

    let buf = openActiveNoteBuffer<MiniNote>(
      { relPath: 'Brouillon.md', name: 'Brouillon', kind: 'markdown' },
      'Texte du chapitre',
    );
    buf = remapActiveNoteBuffer(buf, 'Brouillon.md', renamed!.renamedRelPath, renamed!.renamedName).buffer;

    // 2. Déplacement optimiste immédiat Chapitre.md -> Archives/Chapitre.md
    const moved = applyOptimisticMove(renamed!.tree, 'Chapitre.md', 'Archives');
    expect(moved).not.toBeNull();
    expect(moved!.movedRelPath).toBe('Archives/Chapitre.md');

    buf = remapActiveNoteBuffer(buf, 'Chapitre.md', moved!.movedRelPath).buffer;
    expect(buf.note?.relPath).toBe('Archives/Chapitre.md');
    expect(buf.ownerPath).toBe('Archives/Chapitre.md');
    expect(readOwnedBufferContent(buf, 'Archives/Chapitre.md')).toBe('Texte du chapitre');

    // 3. La file FIFO exécute les réécritures de liens dans l'ordre strict
    const queue = createSequentialTaskQueue();
    const order: string[] = [];
    await Promise.all([
      queue.enqueue(async () => {
        await Promise.resolve();
        order.push('rename:Brouillon.md->Chapitre.md');
      }),
      queue.enqueue(async () => {
        order.push('move:Chapitre.md->Archives/Chapitre.md');
      }),
    ]);
    expect(order).toEqual([
      'rename:Brouillon.md->Chapitre.md',
      'move:Chapitre.md->Archives/Chapitre.md',
    ]);
  });

  it('awaitWithTimeout ne bloque jamais sur une sauvegarde figée et résout immédiatement sinon', async () => {
    expect(await awaitWithTimeout(Promise.resolve(), 1000)).toBe('resolved');
    expect(await awaitWithTimeout(Promise.reject(new Error('disk')), 1000)).toBe('resolved');

    vi.useFakeTimers();
    try {
      const never = new Promise<void>(() => {});
      const pending = awaitWithTimeout(never, 5000);
      vi.advanceTimersByTime(5000);
      expect(await pending).toBe('timeout');
    } finally {
      vi.useRealTimers();
    }
  });
});
