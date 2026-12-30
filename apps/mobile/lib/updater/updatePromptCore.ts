// ✒️ 123ECRITURE — lib/updater/updatePromptCore.ts — notification de mise à jour persistante (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Demande du 30/12/2026 : la notification de mise à jour ne disparaît plus
// seule ; elle propose « Oui » (télécharger et installer) et « Pas maintenant »
// (masquée jusqu'au prochain lancement). Ce module calcule ce que la
// notification affiche à partir de l'état, sans React.
//
//////////////////////////////////////////////////////////////////////////////

export type UpdatePromptPhase =
  | { kind: 'offer'; version: string; downloaded?: boolean }
  | { kind: 'downloading'; version: string | null; percent: number | null }
  | { kind: 'ready'; version: string }
  | { kind: 'handed-off'; version: string }
  | { kind: 'error'; message: string };

export type UpdatePromptView = {
  title: string;
  detail: string;
  primaryLabel: string | null;
  secondaryLabel: string;
  busy: boolean;
  progress: number | null;
};

export function updatePromptView(phase: UpdatePromptPhase): UpdatePromptView {
  switch (phase.kind) {
    case 'offer':
      return {
        title: 'Mise à jour disponible',
        detail:
          (phase.version ? 'La version ' + phase.version + ' est disponible.' : 'Une nouvelle version est disponible.') +
          (phase.downloaded ? ' Elle est déjà téléchargée.' : '') +
          ' L’installer maintenant ?',
        primaryLabel: 'Oui',
        secondaryLabel: 'Pas maintenant',
        busy: false,
        progress: null,
      };
    case 'downloading':
      return {
        title: 'Téléchargement de la mise à jour',
        detail:
          (phase.version ? 'Version ' + phase.version + ' — ' : '') +
          (phase.percent === null ? 'téléchargement en cours…' : Math.max(0, Math.min(100, Math.round(phase.percent))) + ' %'),
        primaryLabel: null,
        secondaryLabel: 'Masquer',
        busy: true,
        progress: phase.percent === null ? null : Math.max(0, Math.min(100, phase.percent)),
      };
    case 'ready':
      return {
        title: 'Mise à jour prête',
        detail: 'La version ' + phase.version + ' est téléchargée. L’application redémarre pour l’installer.',
        primaryLabel: null,
        secondaryLabel: 'Pas maintenant',
        busy: false,
        progress: 100,
      };
    case 'handed-off':
      return {
        title: 'Téléchargement lancé',
        detail:
          'Le téléchargement de la version ' +
          phase.version +
          ' s’est ouvert dans ton navigateur. Une fois terminé, ouvre le fichier APK téléchargé et confirme l’installation.',
        primaryLabel: 'Rouvrir le téléchargement',
        secondaryLabel: 'Fermer',
        busy: false,
        progress: null,
      };
    case 'error':
      return {
        title: 'Échec de la mise à jour',
        detail: phase.message,
        primaryLabel: 'Réessayer',
        secondaryLabel: 'Fermer',
        busy: false,
        progress: null,
      };
  }
}

// « Pas maintenant » : mémorisé pour la durée du lancement seulement (en
// mémoire, jamais sur disque) → la notification revient au prochain lancement.
const postponed = new Set<string>();
export function postponeUpdate(version: string): void {
  postponed.add(version);
}
export function isUpdatePostponed(version: string): boolean {
  return postponed.has(version);
}
export function resetPostponedUpdates(): void {
  postponed.clear();
}
