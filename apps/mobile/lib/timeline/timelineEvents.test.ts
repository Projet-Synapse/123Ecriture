import { describe, expect, it } from 'vitest';

import { mergeConfigJson } from '../sync/configMerge';
import { mergeSupertagsWithoutBase } from '../supertags/supertagsMerge';
import { chronoFields, normalizeSupertagsFile, resolveRole, serializeSupertags, setSupertagRole, SUPERTAGS_PATH, type SupertagsFile } from '../supertags/supertags';
import { extractTimelineEvents, extractTimelineEventsAsync } from './timelineEvents';

const NOW = '2026-12-12T00:00:00.000Z';

function file(): SupertagsFile {
  return normalizeSupertagsFile({
    version: 1,
    supertags: [
      { id: 'ev', name: 'evenement', color: '#e5484d', fields: [{ id: 'f-deb', name: 'Début', type: 'flexdate' }, { id: 'f-fin', name: 'Fin', type: 'flexdate' }, { id: 'f-lieu', name: 'Lieu', type: 'text' }], roles: { chronological: { start: 'f-deb', end: 'f-fin' } } },
      { id: 'bat', name: 'bataille', extends: 'ev', fields: [{ id: 'f-camp', name: 'Camp', type: 'text' }] },
      { id: 'perso', name: 'personnage', fields: [{ id: 'f-nai', name: 'Naissance', type: 'date' }] },
    ],
  });
}

describe('rôles des supertags', () => {
  it('rétrocompatible : pas de champ roles = aucun rôle, rien d’ajouté à la sérialisation', () => {
    const f = normalizeSupertagsFile({ version: 1, supertags: [{ id: 'a', name: 'a', fields: [] }] });
    expect(f.supertags[0].roles).toBeUndefined();
    expect(serializeSupertags(f)).not.toContain('roles');
    expect(resolveRole(f.supertags, 'a', 'chronological')).toBeNull();
  });
  it('rôle inconnu conservé, valeurs non texte ignorées', () => {
    const f = normalizeSupertagsFile({ supertags: [{ id: 'a', name: 'a', fields: [], roles: { genealogique: { pere: 'x', n: 3 }, chronological: 'oops' } }] });
    expect(f.supertags[0].roles).toEqual({ genealogique: { pere: 'x' } });
  });
  it('héritage du rôle et des champs associés', () => {
    const f = file();
    expect(resolveRole(f.supertags, 'bat', 'chronological')?.from.id).toBe('ev');
    const cf = chronoFields(f.supertags, 'bat')!;
    expect(cf.start?.name).toBe('Début');
    expect(cf.end?.name).toBe('Fin');
    expect(chronoFields(f.supertags, 'perso')).toBeNull();
  });
  it('activer / désactiver ; repli sur un champ date évident', () => {
    let f = setSupertagRole(file(), 'perso', 'chronological', {}, NOW);
    expect(chronoFields(f.supertags, 'perso')!.start?.name).toBe('Naissance');
    f = setSupertagRole(f, 'perso', 'chronological', null, NOW);
    expect(f.supertags.find((t) => t.id === 'perso')!.roles).toBeUndefined();
    f = setSupertagRole(f, 'perso', 'cartographic', {}, NOW);
    expect(f.supertags.find((t) => t.id === 'perso')!.roles).toEqual({ cartographic: {} });
  });
  it('fusion synchro par entrée : rôle activé d’un côté, couleur changée de l’autre', () => {
    const base = serializeSupertags(file());
    const local = serializeSupertags(setSupertagRole(file(), 'perso', 'chronological', { start: 'f-nai' }, NOW));
    const r = file();
    r.supertags[2] = { ...r.supertags[2], color: '#22a06b' };
    const remote = serializeSupertags(r);
    const res = mergeConfigJson(base, local, remote, 'remote', SUPERTAGS_PATH);
    expect(res.kind).toBe('merged');
    const merged = normalizeSupertagsFile(res.kind === 'merged' ? res.value : null).supertags[2];
    expect(merged.color).toBe('#22a06b');
    expect(merged.roles).toEqual({ chronological: { start: 'f-nai' } });
    const nobase = normalizeSupertagsFile(JSON.parse(mergeSupertagsWithoutBase(local, base, 'local')!)).supertags[2];
    expect(nobase.roles).toEqual({ chronological: { start: 'f-nai' } });
  });
});

describe('événements de la frise', () => {
  const entries: [string, { tags: string[]; data: Record<string, unknown> }][] = [
    ['Monde/Bataille des Cendres.md', { tags: ['bataille'], data: { Début: 'vers 1200', Fin: '1203', Camp: 'Nord' } }],
    ['Monde/Couronnement.md', { tags: ['evenement'], data: { début: '1180-05-14' } }],
    ['Monde/Guerre.md', { tags: ['evenement'], data: { Début: '1150–1170' } }],
    ['Monde/Sans date.md', { tags: ['evenement'], data: { Lieu: 'x' } }],
    ['Monde/Illisible.md', { tags: ['evenement'], data: { Début: 'un jour' } }],
    ['Monde/Aelis.md', { tags: ['personnage'], data: { Naissance: '1175' } }],
  ];
  it('héritage, périodes, approximations, dates illisibles ignorées', () => {
    const ev = extractTimelineEvents(file().supertags, entries);
    expect(ev.map((e) => e.title)).toEqual(['Guerre', 'Couronnement', 'Bataille des Cendres']);
    const bat = ev[2];
    expect(bat).toMatchObject({ tagId: 'bat', color: '#e5484d', point: false, startApprox: true, start: 1200, end: 1204, label: 'vers 1200 – 1203' });
    expect(bat.preview).toContainEqual({ name: 'Camp', value: 'Nord' });
    expect(ev[1]).toMatchObject({ point: true, label: '14 mai 1180' });
    expect(ev[0]).toMatchObject({ point: false, start: 1150, end: 1171 });
  });
  it('version asynchrone identique', async () => {
    const a = extractTimelineEvents(file().supertags, entries);
    const b = await extractTimelineEventsAsync(file().supertags, entries);
    expect(b).toEqual(a);
  });
});
