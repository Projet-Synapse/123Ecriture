import { describe, expect, it } from 'vitest';
import { themeShownBeforeMigration, vaultPreferencesPayload, withDeviceTheme } from './deviceTheme';

describe('thème propre à l’appareil', () => {
  it('le thème du coffre n’écrase pas celui de l’appareil', () => {
    const applied = withDeviceTheme({ themeMode: 'dark' as const, accentColor: '#abc' }, 'light');
    expect(applied.themeMode).toBe('light');
    expect(applied.accentColor).toBe('#abc');
  });
  it('migration : garde le thème affiché, celui du coffre s’il existe', () => {
    expect(themeShownBeforeMigration('dark', 'light')).toBe('dark');
    expect(themeShownBeforeMigration(undefined, 'system')).toBe('system');
  });
  it('la réplication conserve le thème déjà écrit dans le coffre', () => {
    const payload = vaultPreferencesPayload({ themeMode: 'light', themeDeviceMigrated: true, accentColor: '#fff' }, 'dark');
    expect(payload.themeMode).toBe('dark');
    expect(payload.accentColor).toBe('#fff');
    expect('themeDeviceMigrated' in payload).toBe(false);
  });
});
