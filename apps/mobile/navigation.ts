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
  // Cartographie (cartes du monde imaginaire + épingles, lib/maps) : juste
  // après Frise (décision du 12/12). Les sections suivantes reculent d'un
  // cran ; l'Assistant, 10e sur 11, n'a plus de chiffre (Alt+0 = Paramètres).
  { id: 'maps', label: 'Cartographie', icon: '🗺️' },
  // Dictionnaire des occurrences (avant : seulement un onglet de la barre
  // latérale droite de Notes, repliée par défaut → introuvable).
  { id: 'occurrences', label: 'Occurrences', icon: '🔤' },
  // Supertags (modèles de champs) : avant, seulement un onglet ＃ de la barre
  // latérale droite de Notes. Placé APRÈS Occurrences : Alt+1..7 ne bougent
  // pas ; Assistant passe à Alt+9 et Paramètres à Alt+0 (voir
  // sectionIndexFromKey).
  { id: 'supertags', label: 'Supertags', icon: '＃' },
  { id: 'assistant', label: 'Assistant', icon: '💬' },
  { id: 'guide', label: 'Guide', icon: '📖' },
  { id: 'settings', label: 'Paramètres', icon: '⚙️' },
];

// Raccourcis Alt+chiffre : « 1 »..« 9 » = les 9 premières sections, « 0 » =
// TOUJOURS la dernière (Paramètres), quel que soit le nombre de sections.
// Avec plus de 10 sections, celles entre la 9e et la dernière n'ont pas de
// chiffre (aujourd'hui : Assistant) — elles restent joignables au clic et
// par la palette Ctrl/Cmd+K. Renvoie -1 si la touche n'est pas un chiffre
// ou ne correspond à aucune section.
export function sectionIndexFromKey(key: string, count: number = SECTIONS.length): number {
  if (!/^[0-9]$/.test(key) || count <= 0) return -1;
  if (key === '0') return count - 1;
  const index = Number(key) - 1;
  return index < count - 1 ? index : -1;
}

// Touche du raccourci d'une section (« 1 »..« 9 », « 0 » pour la dernière),
// ou null si la section n'a pas de chiffre.
export function sectionShortcutKey(index: number, count: number = SECTIONS.length): string | null {
  if (!Number.isInteger(index) || index < 0 || index >= count) return null;
  if (index === count - 1) return '0';
  return index < 9 ? String(index + 1) : null;
}
