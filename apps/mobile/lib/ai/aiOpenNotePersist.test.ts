import { describe, expect, it } from 'vitest';
import { parseAiConversations, serializeAiConversations } from './aiStore';

describe('note ouverte jointe', () => {
  it('conserve la note ouverte du message utilisateur après relecture', () => {
    const text = serializeAiConversations([
      {
        id: 'c1',
        title: 'Test',
        createdAt: '1',
        updatedAt: '1',
        messages: [
          {
            id: 'm1',
            role: 'user',
            content: 'Résume',
            at: '1',
            openNote: { relPath: 'Notes/Alice.mdx', name: 'Alice' },
          },
        ],
      },
    ]);
    const parsed = parseAiConversations(text);
    expect(parsed[0].messages[0].openNote).toEqual({ relPath: 'Notes/Alice.mdx', name: 'Alice' });
  });

  it('ignore une note ouverte mal formée', () => {
    const parsed = parseAiConversations(JSON.stringify([
      { id: 'c1', title: 'T', createdAt: '1', updatedAt: '1', messages: [{ id: 'm1', role: 'user', content: 'x', at: '1', openNote: { name: 'sans chemin' } }] },
    ]));
    expect(parsed[0].messages[0].openNote).toBeUndefined();
  });
});
