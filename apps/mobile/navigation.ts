// Liste des sections de l'app — chacune est rendue par son écran réel dans
// App.tsx (Notes/Tâches/Calendrier/Paramètres). Ancien champ `description`
// supprimé : il n'était lu que par PlaceholderScreen, écran d'attente devenu
// mort depuis que les 4 sections affichent toutes un vrai contenu.

export type Section = {
  id: string;
  label: string;
  icon: string;
};

// Canvas et Graphiques ne sont PAS des sections ici : ce sont des types de
// fichiers du vault (`.canvas`/`.chart`), ouverts depuis l'arborescence de
// "Notes" comme n'importe quel fichier (voir CanvasEditor.tsx/
// ChartEditor.tsx, NotesScreen.tsx) — révision du choix initial, documentée
// dans le plan/la mémoire du projet.
export const SECTIONS: Section[] = [
  { id: 'notes', label: 'Notes', icon: '📝' },
  { id: 'graph', label: 'Graphique', icon: '🔗' },
  { id: 'tables', label: 'Tables', icon: '🗂️' },
  { id: 'tasks', label: 'Tâches', icon: '✅' },
  { id: 'calendar', label: 'Calendrier', icon: '📅' },
  // Frise chronologique (supertags au rôle Chronologique) — après les 5
  // premières sections : les raccourcis Alt+1..5 ne bougent pas.
  { id: 'timeline', label: 'Frise', icon: '⏳' },
  // Dictionnaire des occurrences (avant : seulement un onglet de la barre
  // latérale droite de Notes, repliée par défaut → introuvable).
  { id: 'occurrences', label: 'Occurrences', icon: '🔤' },
  // Supertags (modèles de champs) : avant, seulement un onglet ＃ de la barre
  // latérale droite de Notes. Placé APRÈS Occurrences : Alt+1..7 ne bougent
  // pas ; Assistant passe à Alt+9 et Paramètres à Alt+0 (voir
  // sectionIndexFromKey).
  { id: 'supertags', label: 'Supertags', icon: '＃' },
  { id: 'ellie', label: 'Assistant', icon: '💬' },
  { id: 'settings', label: 'Paramètres', icon: '⚙️' },
];

// Raccourci Alt+chiffre → index de section : « 1 »..« 9 » = sections 1..9,
// « 0 » = la 10e (le menu compte maintenant plus de 9 sections : sans cela,
// Paramètres n'aurait plus aucun raccourci). Renvoie -1 si la touche n'est
// pas un chiffre.
export function sectionIndexFromKey(key: string): number {
  if (!/^[0-9]$/.test(key)) return -1;
  return key === '0' ? 9 : Number(key) - 1;
}

// Touche du raccourci d'une section (« 1 »..« 9 », « 0 »), ou null au-delà.
export function sectionShortcutKey(index: number): string | null {
  if (!Number.isInteger(index) || index < 0 || index > 9) return null;
  return index === 9 ? '0' : String(index + 1);
}
