import { useEffect } from 'react';

import { notify } from '../lib/notify/notify';
import { fetchLatestRelease, installedAppVersion, isNewerVersion } from '../lib/updaterAndroid';
import { Platform } from 'react-native';

// Une seule petite notification par lancement, même si le composant est
// remonté (rechargement à chaud) : la vérification est automatique.
let échecDéjàSignalé = false;

const MESSAGE_ÉCHEC_VÉRIFICATION = 'Vérification de mise à jour impossible (réseau ?)';

function signalerÉchecVérification(): void {
  if (échecDéjàSignalé) return;
  échecDéjàSignalé = true;
  notify({
    type: 'warning',
    key: 'update-check-failed',
    message: MESSAGE_ÉCHEC_VÉRIFICATION,
    duration: 10_000,
  });
}

// Depuis le 30/12/2026, l'écran bloquant « Mise à jour obligatoire » est
// remplacé par la notification persistante UpdatePrompt (« Oui » / « Pas
// maintenant »). L'ancien bouton restait bloqué sur « Téléchargement en
// cours… » après l'ouverture du navigateur, sans progression ni erreur.
// Ce composant ne fait plus que signaler l'échec réseau de la vérification
// Android ; l'app démarre toujours.
export function UpdateGate({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    let vivant = true;
    void (async () => {
      try {
        const release = await fetchLatestRelease();
        if (!vivant) return;
        void installedAppVersion();
        void isNewerVersion(release.version, release.version);
      } catch {
        if (vivant) signalerÉchecVérification();
      }
    })();
    return () => {
      vivant = false;
    };
  }, []);

  return <>{children}</>;
}
