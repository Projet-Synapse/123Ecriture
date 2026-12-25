import { describe, expect, it } from 'vitest';
import { AI_CONVERSATIONS_MAX } from '../ai/aiStore';
import { planConfigResolution, isStructuredConfigFile, mergeConfigJson } from './configMerge';
import { validateConfigText } from './configGuard';
import { AI_CONVERSATIONS_FILE, AI_MERGE_MAX, mergeAiConversationLists, mergeAiConversationsText } from './aiMerge';
import { isHashableRelPath, shouldWatchTrigger } from './syncRules';
import { DEFAULT_SYNC_SETTINGS, isSyncAllowed } from './syncSettings';

const msg = (id: string, content = id) => ({ id, role: 'user', content, at: '2026-12-02T10:00:00.000Z' });
const conv = (id: string, updatedAt: string, messages = [msg(`${id}-1`)], extra: Record<string, unknown> = {}) => ({
  id,
  title: id,
  createdAt: '2026-12-02T09:00:00.000Z',
  updatedAt,
  messages,
  ...extra,
});
const ids = (l: { id: string }[]) => l.map((c) => c.id);
const T1 = '2026-12-02T10:00:00.000Z';
const T2 = '2026-12-02T11:00:00.000Z';
const T3 = '2026-12-02T12:00:00.000Z';

describe('mergeAiConversationLists', () => {
  it('sans base : union des conversations des deux appareils', () => {
    const out = mergeAiConversationLists(null, [conv('a', T1)], [conv('b', T2)]);
    expect(ids(out)).toEqual(['b', 'a']);
  });

  it('modifiée d’un seul côté : ce côté gagne, même plus ancien en apparence', () => {
    const base = [conv('a', T2)];
    const local = [conv('a', T2)];
    const remote = [conv('a', T3, [msg('1'), msg('2')])];
    expect(mergeAiConversationLists(base, local, remote)[0].messages).toHaveLength(2);
    expect(mergeAiConversationLists(base, remote, local)[0].messages).toHaveLength(2);
  });

  it('modifiée des deux côtés : la dernière mise à jour gagne, par conversation', () => {
    const base = [conv('a', T1), conv('b', T1)];
    const local = [conv('a', T3, [msg('l')]), conv('b', T1)];
    const remote = [conv('a', T2, [msg('r')]), conv('b', T2, [msg('r2')])];
    const out = mergeAiConversationLists(base, local, remote);
    expect((out.find((c) => c.id === 'a')?.messages as unknown[])[0]).toMatchObject({ id: 'l' });
    expect((out.find((c) => c.id === 'b')?.messages as unknown[])[0]).toMatchObject({ id: 'r2' });
  });

  it('égalité d’horodatage : le plus de messages, puis le cloud', () => {
    const l = conv('a', T1, [msg('1'), msg('2')]);
    const r = conv('a', T1, [msg('x')]);
    expect(mergeAiConversationLists(null, [l], [r])[0].messages).toHaveLength(2);
    const r2 = conv('a', T1, [msg('y')], { title: 'cloud' });
    const l2 = conv('a', T1, [msg('z')], { title: 'local' });
    expect(mergeAiConversationLists(null, [l2], [r2])[0].title).toBe('cloud');
  });

  it('une suppression locale reste supprimée si le cloud n’a pas touché la conversation', () => {
    const base = [conv('a', T1), conv('b', T1)];
    const out = mergeAiConversationLists(base, [conv('a', T1)], base);
    expect(ids(out)).toEqual(['a']);
  });

  it('une suppression distante est appliquée ici', () => {
    const base = [conv('a', T1), conv('b', T1)];
    expect(ids(mergeAiConversationLists(base, base, [conv('b', T1)]))).toEqual(['b']);
  });

  it('une conversation supprimée d’un côté mais poursuivie de l’autre est conservée', () => {
    const base = [conv('a', T1)];
    const out = mergeAiConversationLists(base, [], [conv('a', T3, [msg('1'), msg('2')])]);
    expect(ids(out)).toEqual(['a']);
  });

  it('ajouts des deux côtés réunis, conversations non touchées intactes', () => {
    const base = [conv('a', T1)];
    const out = mergeAiConversationLists(base, [conv('a', T1), conv('n1', T2)], [conv('a', T1), conv('n2', T3)]);
    expect(ids(out)).toEqual(['n2', 'n1', 'a']);
  });

  it('borne le total et garde les plus récentes', () => {
    expect(AI_MERGE_MAX).toBe(AI_CONVERSATIONS_MAX);
    const many = (p: string, from: number) =>
      Array.from({ length: 40 }, (_, i) => conv(`${p}${i}`, new Date(Date.UTC(2026, 11, 2, 0, from + i)).toISOString()));
    const out = mergeAiConversationLists(null, many('l', 0), many('r', 100));
    expect(out).toHaveLength(AI_MERGE_MAX);
    expect(out[0].id).toBe('r39');
  });

  it('conserve les champs inconnus (version future) et ignore les entrées sans id', () => {
    const out = mergeAiConversationLists(null, [{ ...conv('a', T1), pinned: true }, { title: 'sans id' }, 7], []);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: 'a', pinned: true });
  });
});

describe('mergeAiConversationsText / moteur', () => {
  const j = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

  it('texte illisible ou non tableau : null', () => {
    expect(mergeAiConversationsText(null, 'nope', '[]')).toBeNull();
    expect(mergeAiConversationsText(null, '[]', '{}')).toBeNull();
  });

  it('une base illisible équivaut à « pas de base »', () => {
    const out = mergeAiConversationsText('pas du json', j([conv('a', T1)]), j([conv('b', T2)]));
    expect(ids(JSON.parse(out as string))).toEqual(['b', 'a']);
  });

  it('mergeConfigJson : le chemin Assistant fusionne même sans base (pas de side-wins)', () => {
    const r = mergeConfigJson(null, j([conv('a', T1)]), j([conv('b', T2)]), 'remote', AI_CONVERSATIONS_FILE);
    expect(r.kind).toBe('merged');
  });

  it('planConfigResolution : envoie le résultat fusionné, sans écraser l’autre appareil', () => {
    const base = j([conv('a', T1)]);
    const local = j([conv('a', T1), conv('l', T2)]);
    const remote = j([conv('a', T1), conv('r', T3)]);
    const plan = planConfigResolution(base, local, remote, 'remote', AI_CONVERSATIONS_FILE);
    expect(plan.reason).toBe('merged');
    expect(plan.push).toBe(true);
    expect(ids(JSON.parse(plan.final))).toEqual(['r', 'l', 'a']);
  });

  it('un côté déjà égal au résultat est réutilisé tel quel (pas de réécriture)', () => {
    const base = j([conv('a', T1)]);
    const remote = j([conv('a', T2, [msg('1'), msg('2')])]);
    const plan = planConfigResolution(base, base, remote, 'remote', AI_CONVERSATIONS_FILE);
    expect(plan.final).toBe(remote);
    expect(plan.push).toBe(false);
  });
});

describe('périmètre de synchro du fichier Assistant', () => {
  it('est synchronisé, surveillé, fusionné et gardé', () => {
    expect(isHashableRelPath(AI_CONVERSATIONS_FILE)).toBe(true);
    expect(shouldWatchTrigger(AI_CONVERSATIONS_FILE)).toBe(true);
    expect(isSyncAllowed(AI_CONVERSATIONS_FILE, DEFAULT_SYNC_SETTINGS)).toBe(true);
    expect(isStructuredConfigFile(AI_CONVERSATIONS_FILE)).toBe(true);
  });

  it('les sauvegardes de conflit et le journal IA restent locaux', () => {
    for (const p of [
      '.123ecriture/ai-conversations.conflict-2026-12-02T10-00-00-000Z.json',
      '.123ecriture/ai-conversations.conflict-cloud-2026-12-02T10-00-00-000Z.json',
      '.123ecriture/ai-journal.json',
    ]) {
      expect(isHashableRelPath(p), p).toBe(false);
      expect(shouldWatchTrigger(p), p).toBe(false);
    }
  });

  it('la garde refuse un fichier abîmé et accepte un historique valide', () => {
    expect(validateConfigText(AI_CONVERSATIONS_FILE, '[]').ok).toBe(true);
    expect(validateConfigText(AI_CONVERSATIONS_FILE, JSON.stringify([conv('a', T1)])).ok).toBe(true);
    expect(validateConfigText(AI_CONVERSATIONS_FILE, '{}').ok).toBe(false);
    expect(validateConfigText(AI_CONVERSATIONS_FILE, '[{"title":"x","messages":[]}]').ok).toBe(false);
    expect(validateConfigText(AI_CONVERSATIONS_FILE, '[{"id":"a"}]').ok).toBe(false);
  });
});

describe('titre personnalisé des conversations', () => {
  const titled = (extra: Record<string, unknown>) => ({ id: 'c1', title: 'Auto', createdAt: 'a', updatedAt: '2026-12-01T10:00:00.000Z', messages: [{ id: 'm1' }], ...extra });

  it('synchro : un message écrit ailleurs depuis l’ancien titre ne fait pas perdre le renommage', () => {
    const renamed = titled({ title: 'Titre à moi', titleCustom: true, titleUpdatedAt: '2026-12-25T09:00:00.000Z', updatedAt: '2026-12-25T09:00:00.000Z' });
    const laterElsewhere = titled({ updatedAt: '2026-12-25T09:10:00.000Z', messages: [{ id: 'm1' }, { id: 'm2' }] });
    const merged = mergeAiConversationLists(null, [renamed], [laterElsewhere]);
    expect(merged[0].messages).toHaveLength(2);
    expect(merged[0].title).toBe('Titre à moi');
    expect(merged[0].titleCustom).toBe(true);
  });

  it('synchro : entre deux renommages, le plus récent gagne', () => {
    const a = titled({ title: 'Nom A', titleCustom: true, titleUpdatedAt: '2026-12-25T09:00:00.000Z', updatedAt: '2026-12-25T09:00:00.000Z' });
    const b = titled({ title: 'Nom B', titleCustom: true, titleUpdatedAt: '2026-12-25T09:30:00.000Z', updatedAt: '2026-12-25T09:05:00.000Z', messages: [{ id: 'm1' }, { id: 'm2' }] });
    expect(mergeAiConversationLists(null, [a], [b])[0].title).toBe('Nom B');
    const c = titled({ title: 'Nom C', titleCustom: true, titleUpdatedAt: '2026-12-25T11:00:00.000Z', updatedAt: '2026-12-25T11:00:00.000Z' });
    expect(mergeAiConversationLists(null, [c], [b])[0].title).toBe('Nom C');
  });

  it('synchro : sans renommage, comportement inchangé', () => {
    const old = titled({});
    const fresh = titled({ title: 'Nouveau', updatedAt: '2026-12-02T10:00:00.000Z' });
    expect(mergeAiConversationLists(null, [old], [fresh])[0]).toEqual(fresh);
  });
});
