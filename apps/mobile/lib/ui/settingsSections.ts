// ✒️ 123ECRITURE — lib/ui/settingsSections.ts — registre canonique des sections Paramètres
//////////////////////////////////////////////////////////////////////////////
//
// Source de vérité unique des sections de l'écran Paramètres (ordre par
// défaut, libellé, icône), partagée entre SettingsScreen.tsx et le panneau
// de personnalisation (NavigationCustomizationSection.tsx) sans dépendance
// circulaire.
//
//////////////////////////////////////////////////////////////////////////////

export type SettingsSectionId =
  | 'personalization'
  | 'coffres'
  | 'account'
  | 'journal'
  | 'files'
  | 'templates'
  | 'formatting'
  | 'ai'
  | 'editor'
  | 'properties'
  | 'notifications'
  | 'privacy'
  | 'shortcuts'
  | 'about';

export type SettingsSectionDef = {
  id: SettingsSectionId;
  label: string;
  icon: string;
};

export const SETTINGS_SECTIONS: SettingsSectionDef[] = [
  { id: 'personalization', label: 'Personnalisation de l’UI', icon: '🎨' },
  // Les VRAIS paramètres de synchronisation (types, coffres, dossiers vides,
  // Wi-Fi) + la bascule entre coffres.
  { id: 'coffres', label: 'Synchronisation', icon: '🔄' },
  { id: 'account', label: 'Compte et synchronisation', icon: '👤' },
  { id: 'journal', label: 'Journal de synchronisation', icon: '🔄' },
  { id: 'files', label: 'Gestion des fichiers et des liens', icon: '🗂️' },
  { id: 'templates', label: 'Templates', icon: '🧩' },
  { id: 'formatting', label: 'Formatage', icon: '✨' },
  { id: 'ai', label: 'IA / Passerelle', icon: '🤖' },
  { id: 'editor', label: 'Éditeur', icon: '✍️' },
  { id: 'properties', label: 'Gestion des propriétés', icon: '🏷️' },
  { id: 'notifications', label: 'Notifications', icon: '🔔' },
  { id: 'privacy', label: 'Confidentialité et données', icon: '🔒' },
  { id: 'shortcuts', label: 'Raccourcis', icon: '⌨️' },
  { id: 'about', label: 'À propos', icon: 'ℹ️' },
];
