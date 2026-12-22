import { describe, expect, it } from 'vitest';

import {
  AI_JOURNAL_MAX,
  appendAiJournal,
  decideAiAction,
  DEFAULT_AI_GATEWAY,
  generateAiToken,
  isVisibleToAi,
  addAlwaysAllowedFile,
  isFileAlwaysAllowed,
  normalizeAiGateway,
  removeAlwaysAllowedFile,
  parseAiJournal,
  isIpAllowedForLan,
  isVaultAllowedForAi,
  normalizeIpAddress,
  sameTokenHash,
  shouldBindLan,
  type AiGatewaySettings,
} from './aiPolicy';

const on: AiGatewaySettings = { ...DEFAULT_AI_GATEWAY, enabled: true };
const locked = ['Privé', 'Journal/Santé.md'];

describe('decideAiAction', () => {
  it('activée par défaut sur le coffre actif, et refuse tout si explicitement désactivée', () => {
    expect(decideAiAction(DEFAULT_AI_GATEWAY, [], { action: 'read', path: 'a.md' }).decision).toBe('allow');
    expect(decideAiAction({ ...DEFAULT_AI_GATEWAY, enabled: false }, [], { action: 'read', path: 'a.md' }).decision).toBe('deny');
  });

  it('lecture autorisée et écritures avec confirmation (ask) par défaut', () => {
    expect(decideAiAction(on, [], { action: 'read', path: 'a.md' }).decision).toBe('allow');
    expect(decideAiAction(on, [], { action: 'search', path: '' }).decision).toBe('allow');
    expect(decideAiAction(on, [], { action: 'create', path: 'a.md' }).decision).toBe('ask');
    expect(decideAiAction(on, [], { action: 'edit', path: 'a.md' }).decision).toBe('ask');
    expect(decideAiAction(on, [], { action: 'move', path: 'a.md', destPath: 'b.md' }).decision).toBe('ask');
    expect(decideAiAction(on, [], { action: 'delete', path: 'a.md' }).decision).toBe('ask');
  });

  it('verrouillé : toujours refusé, même tout autorisé, source ou destination', () => {
    const all: AiGatewaySettings = { ...on, permissions: { ...on.permissions, edit: 'allow', move: 'allow' } };
    expect(decideAiAction(all, locked, { action: 'read', path: 'Privé/x/y.md' })).toEqual({
      decision: 'deny',
      reason: '« Privé/x/y.md » est verrouillé pour l’IA.',
    });
    expect(decideAiAction(all, locked, { action: 'edit', path: 'journal/santé.md' }).decision).toBe('deny');
    expect(decideAiAction(all, locked, { action: 'move', path: 'a.md', destPath: 'Privé/a.md' }).decision).toBe('deny');
    expect(decideAiAction(all, locked, { action: 'move', path: 'a.md', destPath: 'B/a.md' }).decision).toBe('allow');
  });

  it('chemins invalides ou internes refusés', () => {
    for (const path of ['../x.md', 'a/../../b', '/etc/passwd', 'C:/x', '.123ecriture/preferences.json', '.trash/a.md', 'a/.git/config']) {
      expect(decideAiAction(on, [], { action: 'read', path }).decision).toBe('deny');
    }
    expect(decideAiAction(on, [], { action: 'edit', path: '' }).decision).toBe('deny');
  });

  it('dossiers verrouillés (liste noire)', () => {
    const s: AiGatewaySettings = { ...on, lockedFolders: ['Perso'] };
    expect(decideAiAction(s, [], { action: 'read', path: 'Projets/a.md' }).decision).toBe('allow');
    expect(decideAiAction(s, [], { action: 'read', path: 'Perso/a.md' }).decision).toBe('deny');
    expect(decideAiAction(s, [], { action: 'read', path: 'Perso/Sous/b.md' }).decision).toBe('deny');
    expect(isVisibleToAi(s, [], 'Projets/a.md')).toBe(true);
    expect(isVisibleToAi(s, [], 'Perso/a.md')).toBe(false);
    expect(isVisibleToAi(s, ['Projets/Secret'], 'Projets/Secret/a.md')).toBe(false);
  });

  it('Demander', () => {
    const s: AiGatewaySettings = { ...on, permissions: { ...on.permissions, create: 'ask' } };
    expect(decideAiAction(s, [], { action: 'create', path: 'Nouveau.md' }).decision).toBe('ask');
  });
});

describe('réglage, jeton, journal', () => {
  it('normalisation tolérante', () => {
    const n = normalizeAiGateway({ enabled: 'oui', permissions: { edit: 'allow', read: 'n’importe' }, tokenHash: 'abc' });
    expect(n.enabled).toBe(true);
    expect(normalizeAiGateway({ enabled: false }).enabled).toBe(false);
    expect(n.permissions.edit).toBe('allow');
    expect(n.permissions.read).toBe('allow');
    expect(n.tokenHash).toBeUndefined();
    expect(normalizeAiGateway(null)).toEqual(DEFAULT_AI_GATEWAY);
  });

  it('jeton aléatoire, comparaison', () => {
    const a = generateAiToken();
    const b = generateAiToken();
    expect(a).toMatch(/^ecr_[A-Za-z0-9_-]{40,}$/);
    expect(a).not.toBe(b);
    expect(sameTokenHash('ab', 'ab')).toBe(true);
    expect(sameTokenHash('ab', 'ac')).toBe(false);
  });

  it('journal borné, plus récent en premier', () => {
    let j = parseAiJournal('pas du json');
    for (let i = 0; i < AI_JOURNAL_MAX + 5; i += 1) {
      j = appendAiJournal(j, { at: String(i), action: 'read', path: 'a', decision: 'allow', reason: '' });
    }
    expect(j).toHaveLength(AI_JOURNAL_MAX);
    expect(j[0].at).toBe(String(AI_JOURNAL_MAX + 4));
    expect(parseAiJournal(JSON.stringify(j.slice(0, 2)))).toHaveLength(2);
  });
});

describe('multi-coffres et sécurité LAN (aiPolicy)', () => {
  const validHash = 'a'.repeat(64);

  it('autorisation coffre par coffre (coffre actif inclus par défaut sauf exclusion explicite)', () => {
    expect(isVaultAllowedForAi('v1', 'v1', on)).toBe(true);
    expect(isVaultAllowedForAi('v2', 'v1', on)).toBe(false);
    const withOther: AiGatewaySettings = { ...on, allowedVaultIds: ['v2'] };
    expect(isVaultAllowedForAi('v1', 'v1', withOther)).toBe(true);
    expect(isVaultAllowedForAi('v2', 'v1', withOther)).toBe(true);
    const excluded: AiGatewaySettings = { ...on, excludedVaultIds: ['v1'] };
    expect(isVaultAllowedForAi('v1', 'v1', excluded)).toBe(false);
  });

  it('fichiers toujours autorisés par coffre (sans jamais contourner un verrou)', () => {
    const s1 = addAlwaysAllowedFile(on, 'v1', 'Projets/Plan.md');
    expect(isFileAlwaysAllowed('Projets/Plan.md', s1, 'v1')).toBe(true);
    expect(isFileAlwaysAllowed('Projets/Plan.md', s1, 'v2')).toBe(false);
    expect(decideAiAction(s1, [], { action: 'edit', path: 'Projets/Plan.md' }, 'v1').decision).toBe('allow');
    expect(decideAiAction(s1, [], { action: 'edit', path: 'Projets/Autre.md' }, 'v1').decision).toBe('ask');
    expect(decideAiAction(s1, ['Projets/Plan.md'], { action: 'edit', path: 'Projets/Plan.md' }, 'v1').decision).toBe('deny');
    const s2 = removeAlwaysAllowedFile(s1, 'v1', 'Projets/Plan.md');
    expect(decideAiAction(s2, [], { action: 'edit', path: 'Projets/Plan.md' }, 'v1').decision).toBe('ask');
  });

  it('normalise les IP IPv4, IPv6 et ::ffff:IPv4', () => {
    expect(normalizeIpAddress('192.168.1.45')).toBe('192.168.1.45');
    expect(normalizeIpAddress('::ffff:192.168.1.45')).toBe('192.168.1.45');
    expect(normalizeIpAddress('::1')).toBe('::1');
    expect(normalizeIpAddress('999.1.1.1')).toBeNull();
    expect(normalizeIpAddress('not-an-ip')).toBeNull();
  });

  it('refuse le LAN sans jeton ou sans IP autorisée, accepte Murphy (192.168.1.45) avec jeton', () => {
    const noToken: AiGatewaySettings = { ...on, lanEnabled: true, lanAllowedIps: ['192.168.1.45'] };
    expect(shouldBindLan(noToken)).toBe(false);
    expect(isIpAllowedForLan('192.168.1.45', noToken)).toBe(false);
    expect(isIpAllowedForLan('127.0.0.1', noToken)).toBe(true);

    const noIps: AiGatewaySettings = { ...on, tokenHash: validHash, lanEnabled: true, lanAllowedIps: [] };
    expect(shouldBindLan(noIps)).toBe(false);
    expect(isIpAllowedForLan('192.168.1.45', noIps)).toBe(false);

    const lanOk: AiGatewaySettings = { ...on, tokenHash: validHash, lanEnabled: true, lanAllowedIps: ['192.168.1.45'] };
    expect(shouldBindLan(lanOk)).toBe(true);
    expect(isIpAllowedForLan('192.168.1.45', lanOk)).toBe(true);
    expect(isIpAllowedForLan('::ffff:192.168.1.45', lanOk)).toBe(true);
    expect(isIpAllowedForLan('192.168.1.99', lanOk)).toBe(false);
    expect(isIpAllowedForLan('::1', lanOk)).toBe(true);
  });
});
