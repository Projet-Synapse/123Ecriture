import { describe, expect, it } from 'vitest';

import { normalizeSupertagsFile, setSupertagRole, ROLE_LABELS } from '../supertags/supertags';
import { cartoSpecs, cartoTagOf, unplacedNotes } from './mapTags';

const file = () =>
  normalizeSupertagsFile({ version: 1, supertags: [
    { id: 'lieu', name: 'lieu', color: '#22a06b', icon: '🏰', fields: [], roles: { cartographic: {} } },
    { id: 'ville', name: 'ville', extends: 'lieu', fields: [] },
    { id: 'perso', name: 'personnage', fields: [] },
  ] });

describe('rôle Cartographique', () => {
  it('est disponible et se règle comme les autres rôles (héritage compris)', () => {
    expect(ROLE_LABELS.cartographic.available).toBe(true);
    const specs = cartoSpecs(file().supertags);
    expect([...specs.keys()].sort()).toEqual(['lieu', 'ville']);
    expect(specs.get('ville')?.color).toBe('#22a06b');
    const off = setSupertagRole(file(), 'lieu', 'cartographic', null, '2026-12-12T00:00:00Z');
    expect(cartoSpecs(off.supertags).size).toBe(0);
    const on = setSupertagRole(off, 'perso', 'cartographic', {}, '2026-12-12T00:00:00Z');
    expect(on.supertags.find((t) => t.id === 'perso')?.roles?.cartographic).toEqual({});
  });
  it('couleur de la note et liste « À placer » depuis l’index (sans frontmatter)', () => {
    const specs = cartoSpecs(file().supertags);
    expect(cartoTagOf(['personnage', 'Ville'], specs)?.id).toBe('ville');
    expect(cartoTagOf(['personnage'], specs)).toBeNull();
    const entries: [string, { tags: string[] }][] = [['b.md', { tags: ['lieu'] }], ['a.md', { tags: ['ville'] }], ['c.md', { tags: ['personnage'] }], ['d.md', { tags: ['lieu'] }]];
    expect(unplacedNotes(entries, specs, new Set(['d.md'])).map((x) => x.relPath)).toEqual(['a.md', 'b.md']);
  });
});
