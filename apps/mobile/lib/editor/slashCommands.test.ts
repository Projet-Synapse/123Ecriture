import { describe, expect, it } from 'vitest';

import {
  applySlashCommand,
  availableSlashCommands,
  filterSlashCommands,
  findSlashTrigger,
  isSlashBlocked,
  normalizeForSlash,
  SLASH_COMMANDS,
  type SlashCommand,
} from './slashCommands';
import { NOTES_TOOLBAR_ACTIONS } from './notesToolbarActions';

const NOW = new Date(2026, 11, 12, 14, 5);
const command = (id: string): SlashCommand => {
  const found = SLASH_COMMANDS.find((candidate) => candidate.id === id);
  if (!found) throw new Error(id);
  return found;
};
// Applique `/requête` en « | » : le texte marqué contient le curseur après la requête.
function run(marked: string, id: string) {
  const cursor = marked.indexOf('|');
  const doc = marked.replace('|', '');
  const slash = doc.slice(0, cursor).lastIndexOf('/');
  const done = applySlashCommand(doc, { from: slash, to: cursor }, command(id), NOW);
  return { ...done, shown: done.text.slice(0, done.selection.start) + '|' + done.text.slice(done.selection.end) };
}

describe('findSlashTrigger', () => {
  it('« / » en début de ligne ou après une espace', () => {
    expect(findSlashTrigger('/')).toEqual({ index: 0, query: '' });
    expect(findSlashTrigger('/tit')).toEqual({ index: 0, query: 'tit' });
    expect(findSlashTrigger('Bonjour /ti')).toEqual({ index: 8, query: 'ti' });
    expect(findSlashTrigger('  - /liste')).toEqual({ index: 4, query: 'liste' });
    expect(findSlashTrigger('\t/x')).toEqual({ index: 1, query: 'x' });
  });
  it('la saisie peut contenir des espaces (« titre 1 »)', () => {
    expect(findSlashTrigger('/titre 1')).toEqual({ index: 0, query: 'titre 1' });
  });
  it('ne se déclenche pas collé à un mot, dans une URL, un chemin ou « 1 / 2 »', () => {
    expect(findSlashTrigger('et/ou')).toBeNull();
    expect(findSlashTrigger('https://exemple.fr/page')).toBeNull();
    expect(findSlashTrigger('/usr/bin')).toBeNull();
    expect(findSlashTrigger('1 / 2')).toBeNull();
    expect(findSlashTrigger('Bonjour')).toBeNull();
    expect(findSlashTrigger('')).toBeNull();
  });
});

describe('isSlashBlocked', () => {
  const blocked = (marked: string) => isSlashBlocked(marked.replace('|', ''), marked.indexOf('|'));
  it('texte courant : ouvert', () => {
    expect(blocked('Du texte |/')).toBe(false);
    expect(blocked('|/')).toBe(false);
    expect(blocked('- [ ] |/')).toBe(false);
    expect(blocked('[[Note]] |/')).toBe(false);
    expect(blocked('`code` |/')).toBe(false);
    expect(blocked('[lien](https://x.fr) |/')).toBe(false);
    expect(blocked('---\ntitre: a\n---\nCorps |/')).toBe(false);
    expect(blocked('```js\nx\n```\n|/')).toBe(false);
  });
  it('bloc de code (clôtures ``` et ~~~) : bloqué', () => {
    expect(blocked('```js\nlet a = 1; |/')).toBe(true);
    expect(blocked('texte\n```\n|/')).toBe(true);
    expect(blocked('~~~\n|/')).toBe(true);
    // Une clôture plus courte ne ferme pas une plus longue.
    expect(blocked('````\n```\n|/')).toBe(true);
  });
  it('code en ligne : bloqué', () => {
    expect(blocked('voir `a |/')).toBe(true);
  });
  it('lien interne, occurrence, texte et URL d’un lien : bloqués', () => {
    expect(blocked('[[Ma note |/')).toBe(true);
    expect(blocked('{{mot |/')).toBe(true);
    expect(blocked('[du texte |/')).toBe(true);
    expect(blocked('[lien](https://x.fr |/')).toBe(true);
    expect(blocked('<a href="x" |/')).toBe(true);
    expect(blocked('<https://x.fr |/')).toBe(true);
  });
  it('frontmatter : bloqué seulement jusqu’à sa clôture', () => {
    expect(blocked('---\ntitre: a |/\n---\nCorps')).toBe(true);
    expect(blocked('---\ntags: [a]\n---\nCorps |/')).toBe(false);
    // Pas de clôture : ce n'est pas un frontmatter.
    expect(blocked('---\nCorps |/')).toBe(false);
  });
});

describe('filtrage', () => {
  const labels = (query: string) => filterSlashCommands(SLASH_COMMANDS, query).map((c) => c.label);
  it('saisie vide : tout le catalogue dans son ordre', () => {
    expect(filterSlashCommands(SLASH_COMMANDS, '')).toBe(SLASH_COMMANDS);
  });
  it('accents et casse ignorés', () => {
    expect(labels('ÉTIQUETTE')).toContain('Tag');
    expect(labels('numerote')).toContain('Liste numérotée');
    expect(labels('NUMÉROTÉE')).toContain('Liste numérotée');
    expect(labels('barre')).toContain('Barré');
    expect(normalizeForSlash('Œuvre À Çà')).toBe('oeuvre a ca');
  });
  it('le préfixe du nom passe devant, puis les mots-clés', () => {
    expect(labels('titre').slice(0, 3)).toEqual(['Titre 1', 'Titre 2', 'Titre 3']);
    expect(labels('tab')[0]).toBe('Tableau');
    expect(labels('puces')[0]).toBe('Liste à puces');
    expect(labels('todo')[0]).toBe('Case à cocher');
  });
  it('plusieurs mots : tous doivent correspondre', () => {
    expect(labels('titre 2')[0]).toBe('Titre 2');
    expect(labels('titre 2')).not.toContain('Titre 1');
    expect(labels('callout danger')).toEqual(['Callout : danger']);
  });
  it('aucune correspondance : liste vide', () => {
    expect(labels('zzzz')).toEqual([]);
  });
  it('couvre la demande : titres, listes, case, citation, code, tableau, séparateur, [[, {{, tag, date, callout, pièce jointe', () => {
    const wanted = ['h1', 'h2', 'h3', 'bullet', 'numbered', 'checkbox', 'quote', 'code-block', 'table', 'separator', 'wikilink', 'occurrence', 'tag', 'date', 'callout-note', 'attach'];
    for (const id of wanted) expect(SLASH_COMMANDS.some((c) => c.id === id), id).toBe(true);
  });
  it('ids uniques ; chaque commande a une action (run ou app)', () => {
    expect(new Set(SLASH_COMMANDS.map((c) => c.id)).size).toBe(SLASH_COMMANDS.length);
    for (const c of SLASH_COMMANDS) expect(Boolean(c.run) !== Boolean(c.app), c.id).toBe(true);
  });
  it('réutilise le registre de la barre d’outils (même fonction que le bouton)', () => {
    const bold = NOTES_TOOLBAR_ACTIONS.find((a) => a.id === 'bold');
    expect(command('bold').run).toBe(bold?.run);
    expect(command('h2').run).toBe(NOTES_TOOLBAR_ACTIONS.find((a) => a.id === 'h2')?.run);
  });
  it('sans pont d’actions de l’appli : pièce jointe, modèle et formatage disparaissent', () => {
    const ids = availableSlashCommands(false).map((c) => c.id);
    expect(ids).not.toContain('attach');
    expect(ids).not.toContain('template');
    expect(ids).not.toContain('lint');
    expect(availableSlashCommands(true)).toBe(SLASH_COMMANDS);
  });
});

describe('applySlashCommand — insertion', () => {
  it('titres : retire le /xxx puis applique le niveau', () => {
    expect(run('/tit|', 'h1').shown).toBe('# |');
    expect(run('Mon titre /h2|', 'h2').shown).toBe('## Mon titre|');
    expect(run('Avant\n/titre|\nAprès', 'h3').shown).toBe('Avant\n### |\nAprès');
  });
  it('titre sur une première ligne vide suivie de texte : la 2e ligne n’est pas touchée', () => {
    expect(run('/titre|\nSuite', 'h1').text).toBe('# \nSuite');
  });
  it('titre déjà présent remplacé, jamais empilé', () => {
    expect(run('# Déjà /x|', 'h2').text).toBe('## Déjà');
  });
  it('listes, citation, case à cocher', () => {
    expect(run('/liste|', 'bullet').shown).toBe('- |');
    expect(run('/num|', 'numbered').shown).toBe('1. |');
    expect(run('/cit|', 'quote').shown).toBe('> |');
    expect(run('/case|', 'checkbox').shown).toBe('- [ ] |');
    expect(run('- /case|', 'checkbox').text).toBe('- [ ] ');
  });
  it('blocs : code, tableau, séparateur, callout', () => {
    expect(run('/code|', 'code-block').shown).toBe('```\n|\n```\n');
    expect(run('Intro\n/tab|', 'table').text).toBe('Intro\n\n| Colonne 1 | Colonne 2 |\n| --- | --- |\n| Valeur | Valeur |\n');
    expect(run('Texte\n/sep|', 'separator').text).toBe('Texte\n\n---\n');
    const callout = run('/call|', 'callout-tip');
    expect(callout.text).toBe('> [!tip] Titre\n> Texte\n');
    expect(callout.text.slice(callout.selection.start, callout.selection.end)).toBe('Titre');
  });
  it('éléments en ligne : [[, {{, tag, date, heure', () => {
    expect(run('Voir /lien|', 'wikilink')).toMatchObject({ shown: 'Voir [[|]]', thenComplete: true });
    expect(run('/occ|', 'occurrence')).toMatchObject({ shown: '{{|}}', thenComplete: true });
    expect(run('/tag|', 'tag').text).toBe('#tag');
    expect(run('Le /date|', 'date').text).toBe('Le 2026-12-12');
    expect(run('à /heure|', 'time').text).toBe('à 14:05');
  });
  it('mise en forme du registre : gras, alignement', () => {
    expect(run('Un /gras|', 'bold').shown).toBe('Un ****'.replace('****', '**|**'));
    expect(run('Texte /centrer|', 'align-center').text).toBe('<p align="center">Texte</p>');
  });
  it('actions de l’appli : /xxx retiré, action rendue à l’appelant', () => {
    expect(run('Image /img|', 'attach')).toMatchObject({ text: 'Image ', app: 'attach' });
    expect(run('/modele|', 'template')).toMatchObject({ text: '', app: 'template' });
    expect(run('/format|', 'lint')).toMatchObject({ text: '', app: 'lint' });
  });
  it('commande de ligne : espaces de fin laissés par le retrait supprimés', () => {
    expect(run('Mon texte   /liste|', 'bullet').text).toBe('- Mon texte');
  });
});
