// ✒️ Thème propre à l'appareil (31/12/2026).
//
// Le mode clair / sombre / système n'est plus synchronisé : chaque appareil
// garde le sien. La couleur d'accent reste synchronisée via le fichier du
// coffre. Le thème de l'appareil vit dans le stockage local des préférences.
//
// Migration : au premier chargement du fichier du coffre après la mise à
// jour, l'appareil adopte le thème qu'il AFFICHAIT, c'est-à-dire celui du
// coffre s'il en avait un (il prévalait), sinon le thème local.

type ThemeMode = 'system' | 'light' | 'dark';

export const THEME_MIGRATION_KEY = '123ecriture.theme-device.v1';

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'light' || value === 'dark' || value === 'system';
}

/** Préférences du coffre appliquées sans laisser son thème écraser celui de l'appareil. */
export function withDeviceTheme<T extends { themeMode: ThemeMode }>(fromVault: T, deviceTheme: ThemeMode): T {
  return { ...fromVault, themeMode: deviceTheme };
}

/** Thème affiché avant migration : celui du coffre s'il est défini, sinon le local. */
export function themeShownBeforeMigration(vaultTheme: unknown, localTheme: ThemeMode): ThemeMode {
  return isThemeMode(vaultTheme) ? vaultTheme : localTheme;
}

/**
 * Contenu écrit dans preferences.json du coffre : le thème qui y était déjà
 * est conservé (un appareil n'impose pas le sien), et le marqueur local de
 * migration n'y entre jamais.
 */
export function vaultPreferencesPayload(
  preferences: Record<string, unknown>,
  existingVaultTheme: unknown,
): Record<string, unknown> {
  const { themeDeviceMigrated: _local, ...rest } = preferences;
  if (isThemeMode(existingVaultTheme)) rest.themeMode = existingVaultTheme;
  return rest;
}
