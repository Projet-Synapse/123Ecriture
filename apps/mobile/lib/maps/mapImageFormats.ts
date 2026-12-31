// ✒️ 123ECRITURE — lib/maps/mapImageFormats.ts — formats proposés pour « Nouvelle carte ▸ À partir d'une image »
//////////////////////////////////////////////////////////////////////////////
//
// Demande (31/12/2026, père de Marianne, sur PC) : au clic sur « À partir
// d'une image », proposer d'abord le format, pour que le sélecteur de
// fichiers du système s'ouvre DÉJÀ filtré sur ce format.
//
// Module PUR (testé dans mapImageFormats.test.ts) : liste des choix,
// extensions et types MIME de chacun, et prise en charge de l'affichage.
//   • SVG : affiché par Chromium (Electron, web) ;
//   • GIF, BMP : affichés partout ;
//   • TIFF : PAS décodé par Chromium (seulement Safari) → masqué sur PC et
//     navigateur, proposé seulement si le moteur sait l'afficher.
//
//////////////////////////////////////////////////////////////////////////////

export type MapImageFormatId = 'png' | 'jpeg' | 'webp' | 'svg' | 'gif' | 'bmp' | 'tiff' | 'all';

export type MapImageFormatChoice = {
  id: MapImageFormatId;
  label: string;
  // Extensions sans point (filtre Electron : dialog filters).
  extensions: string[];
  // Types MIME (Android : DocumentPicker `type` ; web : showOpenFilePicker accept).
  mimes: string[];
};

const ALL_EXTENSIONS = ['png', 'jpg', 'jpeg', 'jfif', 'webp', 'svg', 'gif', 'bmp', 'avif', 'tif', 'tiff', 'heic'];

export const MAP_IMAGE_FORMAT_CHOICES: readonly MapImageFormatChoice[] = [
  { id: 'png', label: 'PNG', extensions: ['png'], mimes: ['image/png'] },
  { id: 'jpeg', label: 'JPG / JPEG', extensions: ['jpg', 'jpeg', 'jfif'], mimes: ['image/jpeg'] },
  { id: 'webp', label: 'WebP', extensions: ['webp'], mimes: ['image/webp'] },
  { id: 'svg', label: 'SVG', extensions: ['svg'], mimes: ['image/svg+xml'] },
  { id: 'gif', label: 'GIF', extensions: ['gif'], mimes: ['image/gif'] },
  { id: 'bmp', label: 'BMP', extensions: ['bmp'], mimes: ['image/bmp'] },
  { id: 'tiff', label: 'TIFF', extensions: ['tif', 'tiff'], mimes: ['image/tiff'] },
  {
    id: 'all',
    label: 'Tous les formats d’image',
    extensions: ALL_EXTENSIONS,
    mimes: ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'image/gif', 'image/bmp', 'image/avif', 'image/tiff', 'image/heic'],
  },
];

export function mapImageFormatChoice(id: MapImageFormatId): MapImageFormatChoice {
  return MAP_IMAGE_FORMAT_CHOICES.find((c) => c.id === id) ?? MAP_IMAGE_FORMAT_CHOICES[MAP_IMAGE_FORMAT_CHOICES.length - 1];
}

// Choix affichés selon ce que le moteur sait afficher.
export function visibleMapImageFormats(support: { svg: boolean; tiff: boolean }): MapImageFormatChoice[] {
  return MAP_IMAGE_FORMAT_CHOICES.filter((c) => (c.id === 'svg' ? support.svg : c.id === 'tiff' ? support.tiff : true));
}

// Le fichier choisi correspond-il au format demandé ? (Android ignore
// parfois le filtre : on vérifie après coup.)
export function matchesMapImageFormat(name: string, id: MapImageFormatId): boolean {
  const lower = name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot < 0) return false;
  const ext = lower.slice(dot + 1);
  const c = mapImageFormatChoice(id as MapImageFormatId);
  if (c.id === 'all') return ALL_EXTENSIONS.includes(ext);
  return c.extensions.includes(ext);
}

// Accept web (showOpenFilePicker `types`).
export function webAcceptFor(id: string): Record<string, string[]> {
  const c = mapImageFormatChoice(id as MapImageFormatId);
  const accept: Record<string, string[]> = {};
  for (const mime of c.mimes) accept[mime] = c.extensions.map((e) => '.' + e);
  return accept;
}

// Types Android (expo-document-picker `type`).
export function androidTypesFor(id: string): string[] {
  const c = MAP_IMAGE_FORMAT_CHOICES.find((x) => x.id === id);
  return c ? [...c.mimes] : ['image/*'];
}
