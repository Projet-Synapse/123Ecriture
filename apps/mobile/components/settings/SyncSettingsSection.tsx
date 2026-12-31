import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { useVaults } from '../../lib/sync/VaultsContext';
import {
  SYNC_CATEGORY_LABELS,
  loadSyncSettings,
  resumeSyncAfterUpdate,
  saveSyncSettings,
  setSkipPauseAfterUpdate,
  subscribeSyncSettings,
  type SyncFileCategory,
  type SyncSettings,
} from '../../lib/sync/syncSettings';
import { usePreferences } from '../../preferences/PreferencesContext';
import { SettingsToggle } from './SettingsToggle';
import { CONFLICT_RESOLUTION_OPTIONS } from '../../lib/sync/conflictResolution';
import { ConflictResolutionPicker } from './ConflictResolutionPicker';
import { VaultSwitcherSection } from './VaultSwitcherSection';
import { settingsStyles as s } from './settingsStyles';

// ✒️ 123ECRITURE — components/settings/SyncSettingsSection.tsx — les VRAIS paramètres de synchronisation
//////////////////////////////////////////////////////////////////////////////
//
// Remplace l'ancienne section « Coffres actifs ». Chaque interrupteur est
// LU par le moteur (syncEngine.ts → syncSettings.ts) à chaque cycle :
//   • sync globale / par coffre (désactivée = l'app reste 100 % locale) ;
//   • par type de fichier (Markdown, images, PDF, audio, vidéo, canvas/base,
//     autres, configuration) — un type désactivé n'est NI envoyé NI reçu NI
//     supprimé, et sa base est conservée (le réactiver ne supprime rien) ;
//   • dossiers vides ; Wi-Fi uniquement (Android).
// Le journal de synchronisation reste dans sa section dédiée.
//
//////////////////////////////////////////////////////////////////////////////

const CATEGORIES: SyncFileCategory[] = ['markdown', 'images', 'pdf', 'audio', 'video', 'canvas', 'other', 'config'];

export function SyncSettingsSection() {
  const { theme } = usePreferences();
  const { vaults } = useVaults();
  const [settings, setSettings] = useState<SyncSettings>(() => loadSyncSettings());
  useEffect(() => subscribeSyncSettings(setSettings), []);

  const update = (patch: Partial<SyncSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveSyncSettings(next);
  };

  // « Reprendre » après une mise à jour : plus de question « comment
  // réunir les fichiers ? » (dialogue de fusion). La reprise est directe et
  // le premier cycle applique le réglage persistant « Résolution des
  // conflits ». Rien n'est supprimé : le garde-fou anti-suppression massive
  // et la revue des suppressions distantes restent actifs, et une version
  // écartée par un conflit est toujours conservée (fusion, archivage ou
  // fichier de conflit à côté). Aucune priorité (linkPreference) n'est
  // enregistrée : comportement « Fusionner » de l'ancien dialogue.
  const cardStyle = [s.card, { backgroundColor: theme.surface, borderColor: theme.border }];
  const linked = vaults.filter((v) => v.cloudLinked && v.remoteVaultId);

  return (
    <>
      <View style={cardStyle}>
        <Text style={[s.cardTitle, { color: theme.text }]}>🔄 Synchronisation</Text>
        <Text style={[s.hint, { color: theme.textMuted }]}>
          Vos fichiers vivent sur cet appareil ; le cloud n’en est qu’une copie. Désactiver la synchronisation ne supprime rien.
        </Text>
        {settings.pausedAfterUpdate && (
          <View style={{ gap: 8 }}>
            <Text style={[s.hint, { color: theme.text }]}>
              ⏸️ L’app vient d’être mise à jour : la synchronisation est en pause, rien n’est envoyé au cloud. Vos fichiers locaux (ou le cache de l’appareil) restent affichés.
              Confirmez la reprise : les conflits seront traités selon le réglage « Résolution des conflits » ci-dessous.
            </Text>
            <Pressable style={[s.button, { borderColor: theme.accent }]} onPress={resumeSyncAfterUpdate}>
              <Text style={[s.buttonText, { color: theme.accent }]}>Reprendre la synchronisation</Text>
            </Pressable>
          </View>
        )}
        <SettingsToggle label="Synchronisation activée" value={settings.enabled} onChange={(v) => update({ enabled: v })} theme={theme} />
        <View style={{ gap: 2 }}>
          <SettingsToggle
            label="Ne pas mettre en pause la synchronisation après une mise à jour"
            value={settings.skipPauseAfterUpdate}
            onChange={setSkipPauseAfterUpdate}
            theme={theme}
          />
          <Text style={[s.hint, { color: theme.textMuted, paddingLeft: 28 }]}>
            Décochée (par défaut), la synchro attend votre confirmation après chaque mise à jour. Cochée, elle reprend seule : une nouvelle version qui lirait mal vos fichiers pourrait alors les synchroniser avant que vous l’ayez vérifié.
          </Text>
        </View>
        <View style={{ gap: 2 }}>
          <SettingsToggle
            label="Supprimer automatiquement les fichiers et dossiers supprimés sur un autre appareil"
            value={settings.autoTrashRemoteDeletions}
            onChange={(v) => update({ autoTrashRemoteDeletions: v })}
            theme={theme}
          />
          <Text style={[s.hint, { color: theme.textMuted, paddingLeft: 28 }]}>
            ⚠️ Risque : cochée, un fichier supprimé ailleurs part dans la corbeille de cet appareil sans vous demander (jamais définitivement). Au-delà de 20 fichiers ou de 10 % du coffre, la confirmation reste demandée.
          </Text>
        </View>
        <SettingsToggle label="Uniquement en Wi-Fi (Android)" value={settings.wifiOnly} onChange={(v) => update({ wifiOnly: v })} theme={theme} />
        <SettingsToggle label="Synchroniser les dossiers vides" value={settings.emptyFolders} onChange={(v) => update({ emptyFolders: v })} theme={theme} />
        <ConflictResolutionPicker
          theme={theme}
          value={settings.conflictResolution}
          options={CONFLICT_RESOLUTION_OPTIONS}
          onChange={(v) => update({ conflictResolution: v })}
        />
      </View>

      <View style={cardStyle}>
        <Text style={[s.cardTitle, { color: theme.text }]}>📄 Types de fichiers synchronisés</Text>
        {CATEGORIES.map((c) => (
          <SettingsToggle
            key={c}
            label={SYNC_CATEGORY_LABELS[c]}
            value={settings.types[c]}
            onChange={(v) => update({ types: { ...settings.types, [c]: v } })}
            theme={theme}
          />
        ))}
      </View>

      {linked.length > 0 && (
        <View style={cardStyle}>
          <Text style={[s.cardTitle, { color: theme.text }]}>📚 Coffres synchronisés</Text>
          {linked.map((v) => (
            <SettingsToggle
              key={v.id}
              label={v.name}
              value={settings.perVault[v.remoteVaultId as string] !== false}
              onChange={(on) => update({ perVault: { ...settings.perVault, [v.remoteVaultId as string]: on } })}
              theme={theme}
            />
          ))}
        </View>
      )}

      <VaultSwitcherSection />
    </>
  );
}
