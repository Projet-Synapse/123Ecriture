import { describe, expect, it } from 'vitest';

import {
  compileMentionMatcher,
  countLinkedOccurrences,
  findMentions,
  linkMentions,
  noteReplacement,
  occurrenceReplacement,
  scanNote,
} from './mentionScan';

const occ = (name: string, keywords: string[] = [name]) => compileMentionMatcher({ id: 'x', name, keywords });
const texts = (content: string, matcher = occ('Enchanteresse')) => findMentions(content, matcher).map((m) => m.text);

describe('mentionScan — détection', () => {
  it('trouve le texte brut, casse ignorée, casse d\'origine gardée', () => {
    expect(texts('L\'Enchanteresse parle. ENCHANTERESSE rit. enchanteresse.')).toEqual(['Enchanteresse', 'ENCHANTERESSE', 'enchanteresse']);
  });

  it('mots entiers : jamais au milieu d\'un mot, ni pluriel / accent différent', () => {
    expect(texts('Enchanteresses, désenchanteresse, Enchantéresse, enchanteresse_2, Enchanteresse-Reine')).toEqual([]);
    expect(texts('(Enchanteresse), « Enchanteresse » ; Enchanteresse.')).toEqual(['Enchanteresse', 'Enchanteresse', 'Enchanteresse']);
  });

  it('accents français et expressions de plusieurs mots', () => {
    expect(texts('Un Élan sauvage. Un elan non.', occ('Élan'))).toEqual(['Élan']);
    expect(texts('Le Chevalier  noir et le chevalier Noir.', occ('Chevalier Noir'))).toEqual(['chevalier Noir']); // double espace : pas la même expression (limite du reconnaisseur de l'éditeur)
    expect(texts('Le Chevalier noir et le chevalier Noir.', occ('Chevalier Noir'))).toEqual(['Chevalier noir', 'chevalier Noir']);
    expect(texts('Texte NFD: e\u0301lan', occ('élan'))).toEqual(['e\u0301lan']);
  });

  it('plusieurs mots-clés : le plus long gagne', () => {
    const m = occ('Dragon', ['Dragon', 'Dragon des mers']);
    expect(texts('Le Dragon des mers et un Dragon.', m)).toEqual(['Dragon des mers', 'Dragon']);
  });

  it('exclut frontmatter, blocs de code, code en ligne, URL, HTML, commentaires', () => {
    const doc = [
      '---',
      'titre: Enchanteresse',
      '---',
      'Vraie Enchanteresse ici.',
      '```',
      'Enchanteresse dans un bloc',
      '```',
      '~~~js',
      'Enchanteresse',
      '~~~',
      'du `Enchanteresse` en ligne',
      'voir https://x.org/Enchanteresse et <span class="Enchanteresse">',
      '<!-- Enchanteresse -->',
      '![[Enchanteresse.png]] fin',
    ].join('\n');
    expect(texts(doc)).toEqual(['Enchanteresse']);
    expect(findMentions(doc, occ('Enchanteresse'))[0].line).toBe(3);
  });

  it('exclut ce qui est déjà lié : {{…}}, [[…]] (cible et texte affiché), [texte](url), #tags', () => {
    const doc = [
      '{{Enchanteresse}} et {{ enchanteresse }}',
      '[[Enchanteresse]] puis [[Autre|Enchanteresse]] puis [[Enchanteresse|la dame]]',
      '[Enchanteresse](x.md) et [la dame](Enchanteresse.md)',
      '#Enchanteresse et #lore/Enchanteresse',
      'Reste Enchanteresse.',
    ].join('\n');
    const found = findMentions(doc, occ('Enchanteresse'));
    expect(found.map((m) => [m.line, m.text])).toEqual([[4, 'Enchanteresse']]);
  });

  it('compte les {{nom}} déjà liés, hors code', () => {
    const doc = '{{Enchanteresse}} {{ENCHANTERESSE}} `{{Enchanteresse}}`\n```\n{{Enchanteresse}}\n```\n{{Autre}} {{ Enchanteresse }}';
    expect(countLinkedOccurrences(doc, 'enchanteresse')).toBe(3);
  });

  it('extraits : contexte, ordinal, position', () => {
    const doc = 'Une très longue phrase avant le mot Enchanteresse et une très longue phrase après le mot qui continue.';
    const scan = scanNote(doc, occ('Enchanteresse'), 'Enchanteresse');
    expect(scan.count).toBe(1);
    expect(scan.excerpts[0].match).toBe('Enchanteresse');
    expect(scan.excerpts[0].before.startsWith('…')).toBe(false);
    expect(scan.excerpts[0].after.endsWith('…')).toBe(true);
    expect(scan.linked).toBe(0);
  });

  it('CRLF : les positions restent justes', () => {
    const doc = 'a\r\nEnchanteresse\r\nb Enchanteresse';
    const found = findMentions(doc, occ('Enchanteresse'));
    expect(found.map((m) => doc.slice(m.start, m.end))).toEqual(['Enchanteresse', 'Enchanteresse']);
  });
});

describe('mentionScan — remplacement', () => {
  const m = occ('Enchanteresse');
  const rep = (mention: { text: string }) => occurrenceReplacement('Enchanteresse', mention.text);

  it('occurrence : {{texte}} en gardant la casse, {{Nom}} si le texte diffère du nom', () => {
    expect(linkMentions('Une enchanteresse et ENCHANTERESSE.', m, rep).content).toBe('Une {{enchanteresse}} et {{ENCHANTERESSE}}.');
    const k = occ('Elfe', ['Elfe', 'Elfes']);
    expect(linkMentions('Des Elfes.', k, (x) => occurrenceReplacement('Elfe', x.text)).content).toBe('Des {{Elfe}}.');
  });

  it('ne touche ni code, ni liens existants, et renvoie le même texte sans mention', () => {
    const doc = '`Enchanteresse` [[Enchanteresse]] {{Enchanteresse}}';
    const out = linkMentions(doc, m, rep);
    expect(out).toEqual({ content: doc, count: 0 });
  });

  it('une seule mention désignée ; périmée → rien', () => {
    const doc = 'Enchanteresse puis Enchanteresse';
    const all = findMentions(doc, m);
    const one = linkMentions(doc, m, rep, { ordinal: 1, start: all[1].start, text: 'Enchanteresse' });
    expect(one).toEqual({ content: 'Enchanteresse puis {{Enchanteresse}}', count: 1 });
    expect(linkMentions('Autre texte', m, rep, { ordinal: 0, start: 0, text: 'Enchanteresse' }).count).toBe(0);
  });

  it('idempotent : relancer après avoir lié ne trouve plus rien', () => {
    const once = linkMentions('Une Enchanteresse.', m, rep).content;
    expect(linkMentions(once, m, rep).count).toBe(0);
  });

  it('note : [[Titre]] si exact, [[Titre|texte]] sinon ; \\| dans un tableau ; chemin si homonymes', () => {
    const note = compileMentionMatcher({ id: 'n', name: 'Château', keywords: ['Château', 'forteresse'] });
    const doc = 'Le Château, le château et la forteresse.\n| Lieu | Château |';
    const out = linkMentions(doc, note, (x) => noteReplacement('Château', 'Château', x.text, x.inTable)).content;
    expect(out).toBe('Le [[Château]], le [[Château|château]] et la [[Château|forteresse]].\n| Lieu | [[Château]] |');
    const table = linkMentions('| a | forteresse |', note, (x) => noteReplacement('Château', 'Château', x.text, x.inTable)).content;
    expect(table).toBe('| a | [[Château\\|forteresse]] |');
    expect(noteReplacement('lieux/Château', 'Château', 'Château', false)).toBe('[[lieux/Château|Château]]');
  });
});
