import { describe, expect, it } from 'vitest';

import { makeJournalEntry, planCycleJournalEntries, type SyncJournalEntry } from './journal';

const GUARD_217 =
  "Garde-fou : 217 suppression(s) d'un coup (seuil 20) — confirmation requise. Les suppressions sont SUSPENDUES (rien n'est effacé, ni ici ni dans le cloud) ; les fichiers manquants sont rapatriés. Valide depuis Paramètres → Journal de synchronisation si c'est volontaire.";
const GUARD_LIFTED = 'Garde-fou : plus aucune suppression massive en attente — alerte levée.';
const FOLDERS = 'Dossiers : 12 ici, 12 dans le cloud — plan : rien';

const info = (detail: string): SyncJournalEntry => makeJournalEntry('info', { detail });
const end = (detail = '0 envoyé(s), 0 reçu(s), 0 supprimé(s), 0 conflit(s), 0 modification(s)'): SyncJournalEntry =>
  makeJournalEntry('cycle-end', { detail });
const details = (entries: SyncJournalEntry[]) => entries.map((e) => e.detail ?? e.type);

describe('planCycleJournalEntries — journal allégé', () => {
  it('cycle vide (sans connexion annoncée) : rien n’est écrit, même avec la ligne « Dossiers »', () => {
    const plan = planCycleJournalEntries([info(FOLDERS)], [info(FOLDERS), end()], false);
    expect(plan.dropCycleStart).toBe(true);
    expect(plan.append).toEqual([]);
  });

  it('cycle vide (connexion annoncée au début) : la connexion est retirée, rien n’est écrit', () => {
    const plan = planCycleJournalEntries([info(FOLDERS)], [makeJournalEntry('connexion'), info(FOLDERS), end()], false);
    expect(plan.dropCycleStart).toBe(true);
    expect(plan.append).toEqual([]);
  });

  it('cycle avec activité : journalisé, avec la première entrée réelle et « Synchronisé »', () => {
    const pushed = makeJournalEntry('modification', { path: 'a.md' });
    const plan = planCycleJournalEntries(
      [info(FOLDERS)],
      [info(FOLDERS), pushed, end('1 envoyé(s), 0 reçu(s), 0 supprimé(s), 0 conflit(s), 1 modification(s)')],
      true,
    );
    expect(plan.dropCycleStart).toBe(false);
    expect(plan.append.map((e) => e.type)).toEqual(['modification', 'cycle-end']);
  });

  it('cycle avec une erreur : toujours journalisé', () => {
    const plan = planCycleJournalEntries([info(FOLDERS)], [info(FOLDERS), makeJournalEntry('error', { detail: 'x' }), end()], false);
    expect(plan.append.map((e) => e.type)).toEqual(['error', 'cycle-end']);
  });

  it('réception d’un dossier (non comptée dans le résumé) : journalisée', () => {
    const plan = planCycleJournalEntries([], [makeJournalEntry('modification-reçue', { path: 'D', detail: 'dossier reçu' }), end()], false);
    expect(plan.append.map((e) => e.type)).toEqual(['modification-reçue', 'cycle-end']);
  });

  it('garde-fou : écrit à son arrivée, puis silencieux tant qu’il persiste', () => {
    const first = planCycleJournalEntries([info(FOLDERS)], [info(FOLDERS), info(GUARD_217), end()], false);
    expect(details(first.append)).toEqual([GUARD_217]);
    expect(first.dropCycleStart).toBe(true);
    const history = [info(FOLDERS), ...first.append];
    const second = planCycleJournalEntries(history, [info(FOLDERS), info(GUARD_217), end()], false);
    expect(second.append).toEqual([]);
    const third = planCycleJournalEntries(history, [makeJournalEntry('connexion'), info(FOLDERS), info(GUARD_217), end()], false);
    expect(third.append).toEqual([]);
  });

  it('garde-fou : réécrit si le nombre de suppressions change', () => {
    const guard200 = GUARD_217.replace('217', '200');
    const plan = planCycleJournalEntries([info(FOLDERS), info(GUARD_217)], [info(FOLDERS), info(guard200), end()], false);
    expect(details(plan.append)).toEqual([guard200]);
  });

  it('garde-fou : « alerte levée » écrite une fois, puis le garde-fou revenu est réécrit', () => {
    const lifted = planCycleJournalEntries([info(FOLDERS), info(GUARD_217)], [info(FOLDERS), info(GUARD_LIFTED), end()], false);
    expect(details(lifted.append)).toEqual([GUARD_LIFTED]);
    const again = planCycleJournalEntries([info(FOLDERS), info(GUARD_217), info(GUARD_LIFTED)], [info(FOLDERS), info(GUARD_217), end()], false);
    expect(details(again.append)).toEqual([GUARD_217]);
  });

  it('garde-fou persistant pendant un cycle actif : le cycle est journalisé sans répéter le garde-fou', () => {
    const plan = planCycleJournalEntries(
      [info(FOLDERS), info(GUARD_217)],
      [info(FOLDERS), info(GUARD_217), makeJournalEntry('pull', { path: 'b.md' }), end('0 envoyé(s), 1 reçu(s), 0 supprimé(s), 0 conflit(s), 1 modification(s)')],
      true,
    );
    expect(plan.append.map((e) => e.type)).toEqual(['pull', 'cycle-end']);
  });

  it('autres messages répétés : accents / édition différée écrits seulement s’ils changent', () => {
    const accents = 'Accents (graphies Unicode NFC/NFD) : 2 fichier(s) local(aux) relu(s) sous le nom du cloud, 0 ligne(s) cloud en double ignorée(s), 0 doublon(s) réel(s) sur le disque';
    const edit = "1 fichier(s) en cours d'édition — synchronisation différée (silence requis : 5 s pour les tâches/réglages, 60 s sinon) : a.md";
    const same = planCycleJournalEntries([info(FOLDERS), info(accents), info(edit)], [info(accents), info(edit), info(FOLDERS), end()], false);
    expect(same.append).toEqual([]);
    const changed = planCycleJournalEntries([info(FOLDERS), info(accents)], [info(accents.replace(': 2 ', ': 3 ')), info(FOLDERS), end()], false);
    expect(changed.append).toHaveLength(1);
  });

  it('une information ponctuelle reste journalisée', () => {
    const plan = planCycleJournalEntries([], [info("Migration de l'état : 1 dossier(s) du cloud absent(s) ici seront recréés (jamais supprimés du cloud)."), end()], false);
    expect(plan.append.map((e) => e.type)).toEqual(['info', 'cycle-end']);
  });
});
