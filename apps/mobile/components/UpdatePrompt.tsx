import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { solidColor } from '../lib/ui/popover';
import { fetchLatestRelease, installedAppVersion, isNewerVersion } from '../lib/updaterAndroid';
import {
  isUpdatePostponed,
  postponeUpdate,
  updatePromptView,
  type UpdatePromptPhase,
} from '../lib/updater/updatePromptCore';
import { usePreferences } from '../preferences/PreferencesContext';
import { loadReleaseNotes, normalizeVersion, summarizeRelease, type ReleaseNoteEntry } from '../lib/changelog/releaseNotes';

// ✒️ 123ECRITURE — components/UpdatePrompt.tsx — notification de mise à jour persistante
//////////////////////////////////////////////////////////////////////////////
//
// Demande du 30/12/2026 : quand une mise à jour est disponible, la
// notification ne disparaît pas seule et propose directement « Oui »
// (télécharger et installer) ou « Pas maintenant » (masquée jusqu'au
// prochain lancement). Desktop (electron-updater) et Android (release
// GitHub + APK dans le navigateur). Elle affiche aussi la progression, la
// fin ou l'erreur du téléchargement.
//
//////////////////////////////////////////////////////////////////////////////

type DesktopStatus = UpdaterStatus;

export function UpdatePrompt() {
  const { theme } = usePreferences();
  const { width } = useWindowDimensions();
  const wide = width >= 720;
  const [phase, setPhase] = useState<UpdatePromptPhase | null>(null);
  const [hidden, setHidden] = useState(false);
  const phaseRef = useRef<UpdatePromptPhase | null>(null);
  const acceptedRef = useRef(false);
  const versionRef = useRef<string | null>(null);
  const [notes, setNotes] = useState<ReleaseNoteEntry[]>([]);
  const [showNotes, setShowNotes] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void loadReleaseNotes().then((result) => { if (!cancelled) setNotes(result.entries); });
    return () => { cancelled = true; };
  }, []);

  const setPhaseBoth = useCallback((next: UpdatePromptPhase | null) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  // Desktop : suit electron-updater.
  useEffect(() => {
    const updater = typeof window !== 'undefined' ? window.updater : undefined;
    if (!updater?.onStatusChange) return;
    const apply = (status: DesktopStatus) => {
      const current = phaseRef.current;
      const postponed = (version: string | null | undefined) => Boolean(version && isUpdatePostponed(version));
      if (status.state === 'available') {
        versionRef.current = status.version;
        if (postponed(status.version)) return;
        if (!current || current.kind === 'offer') setPhaseBoth({ kind: 'offer', version: status.version });
      } else if (status.state === 'downloading') {
        if (status.version) versionRef.current = status.version;
        if (acceptedRef.current) {
          setPhaseBoth({ kind: 'downloading', version: status.version ?? versionRef.current, percent: status.percent });
          return;
        }
        // Téléchargement automatique en arrière-plan : la proposition reste
        // affichée, avec « Oui » / « Pas maintenant », tant qu'elle n'est pas reportée.
        if (postponed(versionRef.current)) return;
        if (!current || current.kind === 'offer') {
          setPhaseBoth({ kind: 'offer', version: versionRef.current ?? '' });
        }
      } else if (status.state === 'ready') {
        versionRef.current = status.version;
        if (acceptedRef.current) {
          // « Oui » : installation dès que le téléchargement est fini.
          void updater.quitAndInstall();
          setPhaseBoth({ kind: 'ready', version: status.version });
          return;
        }
        if (postponed(status.version)) return;
        // Déjà téléchargée en arrière-plan : on propose quand même Oui / Pas maintenant.
        setPhaseBoth({ kind: 'offer', version: status.version, downloaded: true });
      } else if (status.state === 'error') {
        if (acceptedRef.current) {
          setPhaseBoth({ kind: 'error', message: status.message });
        }
      }
    };
    void updater.getStatus().then(apply).catch(() => undefined);
    return updater.onStatusChange(apply);
  }, [setPhaseBoth]);

  // Android : dernière release GitHub comparée à la version installée.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    let alive = true;
    void (async () => {
      try {
        const release = await fetchLatestRelease();
        const installed = installedAppVersion();
        if (!alive || !installed || !isNewerVersion(release.version, installed)) return;
        versionRef.current = release.version;
        apkRef.current = release.apkUrl ?? release.url;
        if (!isUpdatePostponed(release.version)) setPhaseBoth({ kind: 'offer', version: release.version });
      } catch {
        // Réseau indisponible : pas de notification (l'échec de vérification
        // est déjà signalé par UpdateGate).
      }
    })();
    return () => {
      alive = false;
    };
  }, [setPhaseBoth]);

  const apkRef = useRef<string | null>(null);

  const onYes = useCallback(() => {
    const current = phaseRef.current;
    if (!current) return;
    const updater = typeof window !== 'undefined' ? window.updater : undefined;
    if (Platform.OS === 'android') {
      const url = apkRef.current;
      if (!url) {
        setPhaseBoth({ kind: 'error', message: 'Aucun fichier APK n’est joint à cette version.' });
        return;
      }
      setPhaseBoth({ kind: 'downloading', version: versionRef.current, percent: null });
      Linking.openURL(url)
        .then(() => setPhaseBoth({ kind: 'handed-off', version: versionRef.current ?? '' }))
        .catch((e: unknown) =>
          setPhaseBoth({ kind: 'error', message: 'Impossible d’ouvrir le téléchargement : ' + (e instanceof Error ? e.message : String(e)) }),
        );
      return;
    }
    if (!updater) return;
    acceptedRef.current = true;
    if (current.kind === 'ready' || (current.kind === 'offer' && current.downloaded)) {
      setPhaseBoth({ kind: 'ready', version: versionRef.current ?? '' });
      void updater.quitAndInstall();
      return;
    }
    setPhaseBoth({ kind: 'downloading', version: versionRef.current, percent: 0 });
    void updater
      .getStatus()
      .then((s) => {
        if (s.state === 'ready') {
          void updater.quitAndInstall();
          return;
        }
        if (s.state === 'downloading') return;
        void updater.download().then((res) => {
          if (res && res.ok === false) {
            setPhaseBoth({ kind: 'error', message: res.error || 'Le téléchargement a échoué.' });
          }
        });
      })
      .catch((e: unknown) => setPhaseBoth({ kind: 'error', message: e instanceof Error ? e.message : String(e) }));
  }, [setPhaseBoth]);

  const onLater = useCallback(() => {
    const current = phaseRef.current;
    if (current && (current.kind === 'offer' || current.kind === 'ready')) {
      postponeUpdate(current.version);
    } else if (versionRef.current) {
      postponeUpdate(versionRef.current);
    }
    setHidden(true);
  }, []);

  if (!phase || hidden) return null;
  const view = updatePromptView(phase);
  const background = solidColor(theme.surface, solidColor(theme.background, '#ffffff'));

  return (
    <View pointerEvents="box-none" style={[styles.host, wide ? styles.hostWide : styles.hostNarrow]}>
      <View
        accessibilityRole="alert"
        accessibilityLabel={view.title}
        style={[styles.card, { backgroundColor: background, borderColor: theme.border, borderLeftColor: theme.accent }]}
      >
        <Text style={[styles.title, { color: theme.text }]}>⬆️ {view.title}</Text>
        <Text style={[styles.detail, { color: theme.textMuted }]}>{view.detail}</Text>
        {view.progress !== null ? (
          <View style={[styles.track, { backgroundColor: theme.border }]}>
            <View style={[styles.fill, { width: (Math.round(view.progress) + '%') as never, backgroundColor: theme.accent }]} />
          </View>
        ) : view.busy ? (
          <View style={[styles.track, { backgroundColor: theme.border }]}>
            <View style={[styles.fill, { width: '35%', backgroundColor: theme.accent, opacity: 0.6 }]} />
          </View>
        ) : null}
        {phase.kind === 'offer' ? (
          <View style={{ marginTop: 6, gap: 2 }}>
            {summarizeRelease(notes.find((entry) => entry.version === normalizeVersion(phase.version))).map((item) => (
              <Text key={item} style={[styles.detail, { color: theme.textMuted }]} numberOfLines={showNotes ? undefined : 2}>• {item}</Text>
            ))}
            <Pressable onPress={() => setShowNotes((value) => !value)} accessibilityRole="button" accessibilityLabel="Voir les nouveautés">
              <Text style={{ color: theme.accent, fontWeight: '600' }}>{showNotes ? 'Masquer les nouveautés' : 'Voir les nouveautés'}</Text>
            </Pressable>
            {showNotes ? notes.slice(0, 3).map((entry) => (
              <View key={entry.version}>
                <Text style={{ color: theme.text, fontWeight: '600' }}>Version {entry.version}</Text>
                {entry.sections.flatMap((section) => section.items).map((item) => (
                  <Text key={item} style={[styles.detail, { color: theme.textMuted }]}>• {item}</Text>
                ))}
              </View>
            )) : null}
          </View>
        ) : null}
        <View style={styles.buttons}>
          {view.primaryLabel ? (
            <Pressable
              onPress={onYes}
              accessibilityRole="button"
              accessibilityLabel={view.primaryLabel}
              style={[styles.btn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
            >
              <Text style={styles.btnPrimaryText}>{view.primaryLabel}</Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={onLater}
            accessibilityRole="button"
            accessibilityLabel={view.secondaryLabel}
            style={[styles.btn, { borderColor: theme.border, backgroundColor: theme.surface }]}
          >
            <Text style={[styles.btnText, { color: theme.text }]}>{view.secondaryLabel}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: 'absolute', zIndex: 1100, elevation: 1100 },
  hostWide: { right: 16, top: 16, width: 360 },
  hostNarrow: { left: 12, right: 12, top: 48 },
  card: {
    borderWidth: 1,
    borderLeftWidth: 4,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    gap: 8,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  title: { fontSize: 15, fontWeight: '700' },
  detail: { fontSize: 13, lineHeight: 18 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
  buttons: { flexDirection: 'row', gap: 8, marginTop: 2 },
  btn: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 8, borderWidth: 1 },
  btnPrimaryText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  btnText: { fontWeight: '600', fontSize: 13 },
});
