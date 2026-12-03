// ✒️ 123ECRITURE — lib/ai/ellieSourceSteps.ts — démarche d'Ellie : étapes tâches / calendrier / graphe
//////////////////////////////////////////////////////////////////////////////
//
// Libellé (avec icône) d'un appel d'outil-source, et résumé de son résultat,
// pour la « démarche » visible (ellieProcess.ts) :
//   ✅ Tâches · 📅 Calendrier · 🕸 Graphe
// Module PUR. Le résumé est la PREMIÈRE ligne de la réponse de l'outil (déjà
// un résumé chiffré, voir ellieSourceTasks / ellieSourceGraph) : jamais le
// détail des tâches, évènements ou notes.
//
//////////////////////////////////////////////////////////////////////////////

import { registerStepPresenter } from './ellieProcess';

export type SourceStepKind = 'tasks' | 'calendar' | 'graph';

const KIND_OF: Record<string, SourceStepKind> = {
  list_tasks: 'tasks',
  list_events: 'calendar',
  graph_links: 'graph',
  graph_neighbors: 'graph',
  graph_top: 'graph',
  graph_orphans: 'graph',
  graph_group: 'graph',
};

export function sourceStepKind(name: string): SourceStepKind | null {
  return KIND_OF[name] ?? null;
}

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

function arg(args: Record<string, unknown>, key: string): string {
  const v = args[key];
  return typeof v === 'string' ? v.trim() : '';
}

const PERIODS: Record<string, string> = {
  today: 'aujourd’hui',
  tomorrow: 'demain',
  week: 'cette semaine',
  next_week: 'la semaine prochaine',
  month: 'ce mois-ci',
  next_7_days: 'les 7 prochains jours',
};

const DUES: Record<string, string> = {
  overdue: 'en retard',
  today: 'aujourd’hui',
  tomorrow: 'demain',
  week: '7 prochains jours',
  none: 'sans échéance',
};

const STATUSES: Record<string, string> = { open: 'à faire', done: 'terminées', all: 'toutes' };

// Libellé de l'étape en cours (null : pas un outil-source).
export function sourceStepLabel(name: string, args: Record<string, unknown>): string | null {
  switch (name) {
    case 'list_tasks': {
      const bits: string[] = [];
      if (arg(args, 'list')) bits.push(`liste « ${clip(arg(args, 'list'), 40)} »`);
      const status = STATUSES[arg(args, 'status').toLowerCase()];
      if (status) bits.push(status);
      const due = arg(args, 'due');
      if (due) bits.push(DUES[due.toLowerCase()] ?? `échéance ${clip(due, 20)}`);
      if (arg(args, 'note')) bits.push(`note « ${clip(arg(args, 'note'), 40)} »`);
      if (arg(args, 'query')) bits.push(`« ${clip(arg(args, 'query'), 40)} »`);
      return `✅ Tâches${bits.length ? ` : ${bits.join(', ')}` : ''}`;
    }
    case 'list_events': {
      const from = arg(args, 'from');
      const to = arg(args, 'to');
      const when = from || to ? (from && to && to !== from ? `du ${clip(from, 12)} au ${clip(to, 12)}` : clip(from || to, 12)) : (PERIODS[arg(args, 'period').toLowerCase()] ?? 'les 7 prochains jours');
      return `📅 Calendrier : ${when}`;
    }
    case 'graph_links':
      return `🕸 Liens de « ${clip(arg(args, 'path'), 80)} »`;
    case 'graph_neighbors':
      return `🕸 Voisins de « ${clip(arg(args, 'path'), 80)} » (profondeur ${Number(args.depth) >= 2 ? 2 : 1})`;
    case 'graph_top':
      return arg(args, 'folder') ? `🕸 Notes les plus connectées de « ${clip(arg(args, 'folder'), 80)} »` : '🕸 Notes les plus connectées du coffre';
    case 'graph_orphans':
      return arg(args, 'folder') ? `🕸 Notes orphelines de « ${clip(arg(args, 'folder'), 80)} »` : '🕸 Notes orphelines du coffre';
    case 'graph_group':
      return arg(args, 'path') ? `🕸 Groupe de couleur de « ${clip(arg(args, 'path'), 80)} »` : '🕸 Groupes de couleur du graphe';
    default:
      return null;
  }
}

// Résumé d'un résultat réussi : première ligne, sans la date du jour.
export function sourceResultDetail(text: string, max: number): string {
  const first = text.split('\n')[0] ?? '';
  return clip(first.replace(/\s*Aujourd’hui : .*$/, ''), max);
}

// Enregistre les présentateurs dans la démarche (registre de ellieProcess.ts) :
// libellé avec icône pendant l'appel, résumé chiffré à la fin. Les refus et
// erreurs passent par le résumé générique (statut « refusé » / « erreur »).
for (const name of Object.keys(KIND_OF)) {
  registerStepPresenter(name, {
    start: (args) => ({ kind: KIND_OF[name], label: sourceStepLabel(name, args) ?? name }),
    finish: (outcome) => ({ status: 'done', detail: sourceResultDetail(outcome.text, 120) }),
  });
}
