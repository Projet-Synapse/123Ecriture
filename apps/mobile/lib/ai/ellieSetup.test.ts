import { describe, expect, it } from 'vitest';

import { DEFAULT_AI_GATEWAY, type AiGatewaySettings } from './aiPolicy';
import { ELLIE_TOOLS } from './ellieChat';
import {
  BUILTIN_HARNESSES,
  ELLIE_TOOL_UNITS,
  ELLIE_TOOL_UNIT_IDS,
  applySetupToChatSettings,
  disabledToolNames,
  editEllieSetup,
  findHarness,
  harnessFromSetup,
  isEmptySetup,
  normalizeEllieSetup,
  normalizeHarness,
  normalizeSkillsFolder,
  sameSetupContent,
  setToolUnitEnabled,
  setupFromHarness,
  setupPills,
  toggleSetupSkill,
  toolUnavailableReason,
} from './ellieSetup';
import { ELLIE_SOURCES } from './ellieSources';
import { DEFAULT_AI_CHAT } from './ellieSettings';

const gateway: AiGatewaySettings = { ...DEFAULT_AI_GATEWAY, enabled: true };

describe('liste des outils réglables', () => {
  it('correspond aux outils réellement enregistrés (aucun oubli, aucun nom inventé)', () => {
    const real = new Set([...ELLIE_TOOLS.map((t) => t.name), 'web_search', ...ELLIE_SOURCES.flatMap((s) => s.tools)]);
    const listed = ELLIE_TOOL_UNITS.flatMap((u) => u.tools);
    expect(new Set(listed)).toEqual(real);
    expect(new Set(ELLIE_TOOL_UNIT_IDS).size).toBe(ELLIE_TOOL_UNITS.length);
  });

  it('les unités « source » portent l’id de la source (réutilisé pour disabledSources)', () => {
    for (const source of ELLIE_SOURCES) {
      const unit = ELLIE_TOOL_UNITS.find((u) => u.id === source.id);
      expect(unit?.tools).toEqual([...source.tools]);
    }
  });
});

describe('normalizeEllieSetup', () => {
  it('ne garde que ce qui est reconnu, sans doublon', () => {
    expect(
      normalizeEllieSetup({ disabledTools: ['web_search', 'web_search', 'inconnu', 3], skills: ['Skills/A.md', 'Skills/A.md', '../hors.md', ''], instructions: '  Sois brève.  ', harnessId: 'h1', autre: 1 }),
    ).toEqual({ disabledTools: ['web_search'], skills: ['Skills/A.md'], instructions: 'Sois brève.', harnessId: 'h1' });
  });
  it('tolère n’importe quoi', () => {
    for (const raw of [null, undefined, 3, 'x', [], { disabledTools: 'oui' }]) expect(normalizeEllieSetup(raw)).toEqual({});
  });
  it('plafonne les consignes et le nombre de skills', () => {
    const s = normalizeEllieSetup({ instructions: 'a'.repeat(5000), skills: Array.from({ length: 20 }, (_, i) => `S/${i}.md`) });
    expect(s.instructions).toHaveLength(2000);
    expect(s.skills).toHaveLength(8);
  });
});

describe('modifier un réglage', () => {
  it('couper / rétablir un outil, dans l’ordre canonique', () => {
    let s = setToolUnitEnabled({}, 'graph', false);
    s = setToolUnitEnabled(s, 'web_search', false);
    expect(s.disabledTools).toEqual(['web_search', 'graph']);
    s = setToolUnitEnabled(s, 'graph', true);
    s = setToolUnitEnabled(s, 'web_search', true);
    expect(isEmptySetup(s)).toBe(true);
  });
  it('une modification efface le harnais appliqué', () => {
    const s = setupFromHarness(BUILTIN_HARNESSES[1]);
    expect(s.harnessId).toBe('builtin:coffre');
    expect(setToolUnitEnabled(s, 'tasks', true).harnessId).toBeUndefined();
    expect(editEllieSetup(s, { instructions: 'x' }).harnessId).toBeUndefined();
    expect(toggleSetupSkill(s, 'Skills/A.md').harnessId).toBeUndefined();
  });
  it('active / retire une skill', () => {
    const on = toggleSetupSkill({}, 'Skills/A.md');
    expect(on.skills).toEqual(['Skills/A.md']);
    expect(toggleSetupSkill(on, 'Skills/A.md').skills).toBeUndefined();
  });
  it('sameSetupContent ignore le harnais et l’ordre des outils', () => {
    expect(sameSetupContent({ disabledTools: ['graph', 'tasks'], harnessId: 'a' }, { disabledTools: ['tasks', 'graph'] })).toBe(true);
    expect(sameSetupContent({ disabledTools: ['graph'] }, {})).toBe(false);
  });
});

describe('effet sur un tour', () => {
  it('noms d’outils coupés (le graphe en coupe cinq)', () => {
    expect([...disabledToolNames({ disabledTools: ['graph', 'search'] })].sort()).toEqual(
      ['graph_group', 'graph_links', 'graph_neighbors', 'graph_orphans', 'graph_top', 'search'],
    );
    expect(disabledToolNames(undefined).size).toBe(0);
  });
  it('ajoute aux sources coupées des réglages, sans rien réactiver', () => {
    const settings = { ...DEFAULT_AI_CHAT, webSearch: 'duckduckgo' as const, disabledSources: ['calendar' as const] };
    const next = applySetupToChatSettings(settings, { disabledTools: ['tasks', 'web_search'] });
    expect(next.disabledSources).toEqual(['calendar', 'tasks']);
    expect(next.webSearch).toBeUndefined();
    // rien de coupé : le même objet, intact
    expect(applySetupToChatSettings(settings, {})).toBe(settings);
    expect(settings.webSearch).toBe('duckduckgo');
  });
});

describe('disponibilité', () => {
  const unit = (id: string) => ELLIE_TOOL_UNITS.find((u) => u.id === id)!;
  it('web : indisponible tant qu’elle est désactivée dans les réglages', () => {
    expect(toolUnavailableReason(unit('web_search'), DEFAULT_AI_CHAT, gateway)).toMatch(/Désactivée/);
    expect(toolUnavailableReason(unit('web_search'), { ...DEFAULT_AI_CHAT, webSearch: 'duckduckgo' }, gateway)).toBeNull();
  });
  it('source coupée dans les réglages, permission refusée, IA éteinte', () => {
    expect(toolUnavailableReason(unit('tasks'), { ...DEFAULT_AI_CHAT, disabledSources: ['tasks'] }, gateway)).toMatch(/Désactivée/);
    expect(toolUnavailableReason(unit('search'), DEFAULT_AI_CHAT, { ...gateway, permissions: { ...gateway.permissions, search: 'ask' } })).toMatch(/Chercher/);
    expect(toolUnavailableReason(unit('read_file'), DEFAULT_AI_CHAT, { ...gateway, permissions: { ...gateway.permissions, read: 'deny' } })).toMatch(/Lire/);
    expect(toolUnavailableReason(unit('read_file'), DEFAULT_AI_CHAT, DEFAULT_AI_GATEWAY)).toMatch(/désactivée/);
    expect(toolUnavailableReason(unit('tasks'), DEFAULT_AI_CHAT, { ...gateway, allowedFolders: ['Roman'] })).toMatch(/dossiers autorisés/);
    expect(toolUnavailableReason(unit('graph'), DEFAULT_AI_CHAT, { ...gateway, allowedFolders: ['Roman'] })).toBeNull();
    expect(toolUnavailableReason(unit('read_file'), DEFAULT_AI_CHAT, gateway)).toBeNull();
  });
});

describe('harnais', () => {
  it('trois harnais intégrés, aux ids stables', () => {
    expect(BUILTIN_HARNESSES.map((h) => h.id)).toEqual(['builtin:standard', 'builtin:coffre', 'builtin:sans-outils']);
    expect(setupFromHarness(BUILTIN_HARNESSES[2]).disabledTools).toEqual(ELLIE_TOOL_UNIT_IDS);
    expect(setupFromHarness(BUILTIN_HARNESSES[0])).toEqual({ harnessId: 'builtin:standard' });
  });
  it('enregistre la configuration courante, puis la relit', () => {
    const now = new Date('2026-12-12T12:00:00Z');
    const h = harnessFromSetup('  Relecture  ', { disabledTools: ['web_search'], skills: ['Skills/Relecture.md'], instructions: 'Concise.' }, { id: 'h-1', model: 'gemma3:4b', now });
    expect(h).toEqual({ id: 'h-1', name: 'Relecture', updatedAt: now.toISOString(), disabledTools: ['web_search'], skills: ['Skills/Relecture.md'], instructions: 'Concise.', model: 'gemma3:4b' });
    expect(normalizeHarness(JSON.parse(JSON.stringify(h)))).toEqual(h);
    expect(setupFromHarness(h)).toEqual({ disabledTools: ['web_search'], skills: ['Skills/Relecture.md'], instructions: 'Concise.', harnessId: 'h-1' });
    expect(findHarness([h], 'h-1')).toEqual(h);
    expect(findHarness([h], 'builtin:coffre')?.name).toBe('Coffre seul');
  });
  it('refuse un harnais sans nom, sans id ou qui usurpe un id intégré', () => {
    expect(normalizeHarness({ id: 'x' })).toBeNull();
    expect(normalizeHarness({ name: 'x' })).toBeNull();
    expect(normalizeHarness({ id: 'builtin:coffre', name: 'Pirate' })).toBeNull();
  });
});

describe('pastilles', () => {
  it('rien d’actif : aucune pastille', () => {
    expect(setupPills({}, [])).toEqual([]);
  });
  it('harnais, outils coupés, skills et consignes', () => {
    const pills = setupPills({ ...setupFromHarness(BUILTIN_HARNESSES[1]), skills: ['Skills/Relecture.md'], instructions: 'x' }, []);
    expect(pills.map((p) => [p.kind, p.label])).toEqual([
      ['harness', 'Coffre seul'],
      ['tools', '3/7 outils'],
      ['skill', 'Relecture'],
      ['instructions', 'Consignes'],
    ]);
    expect(setupPills({ disabledTools: [...ELLIE_TOOL_UNIT_IDS] }, [])[0].label).toBe('Aucun outil');
  });
});

describe('dossier des skills', () => {
  it('normalise, refuse « .. » et les dossiers cachés', () => {
    expect(normalizeSkillsFolder(' Fiches // méthodes/ ')).toBe('Fiches/méthodes');
    expect(normalizeSkillsFolder('..\\x')).toBe('Skills');
    expect(normalizeSkillsFolder('.123ecriture/skills')).toBe('Skills');
    expect(normalizeSkillsFolder('')).toBe('Skills');
    expect(normalizeSkillsFolder(4)).toBe('Skills');
  });
});
