// ✒️ 123ECRITURE — lib/linkIndex/linkIndexStorage.ts — cache LOCAL de l'index des liens (hors coffre)
//////////////////////////////////////////////////////////////////////////////
//
// Où l'index des liens est gardé d'une session à l'autre, PAR COFFRE :
//   • web et desktop (Electron, même moteur de rendu) : IndexedDB de l'app
//     (base « 123ecriture », magasin « meta », clé « link-index:<coffre> »),
//     dans le profil de l'application ;
//   • Android/iOS : fichier `link-index-<empreinte>.json` dans le dossier
//     privé de l'app (documentDirectory), comme le cache d'arborescence.
//
// Invariants du fichier :
//   • JAMAIS dans le coffre : rien de visible dans l'explorateur, rien que
//     la synchro puisse envoyer, rien à supprimer côté coffre.
//   • Un échec de lecture = pas de cache (on reconstruit) ; un échec
//     d'écriture est journalisé par l'appelant, sans effet sur l'app.
//
//////////////////////////////////////////////////////////////////////////////

import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';

import { idbGet, idbPut, META_STORE } from '../storage/webIdb';
import type { LinkIndexStorage } from './vaultLinkIndex';

function hashKey(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// `prefix` : un autre cache hors coffre peut réutiliser le même stockage
// (ex. positions du graphe, components/editors/GraphView.tsx).
export function createLinkIndexStorage(prefix = 'link-index'): LinkIndexStorage {
  if (Platform.OS === 'web') {
    return {
      load: async (vaultKey) => {
        if (typeof indexedDB === 'undefined') return null;
        const value = await idbGet<string>(META_STORE, `${prefix}:${vaultKey}`);
        return typeof value === 'string' ? value : null;
      },
      save: async (vaultKey, json) => {
        if (typeof indexedDB === 'undefined') return;
        await idbPut(META_STORE, json, `${prefix}:${vaultKey}`);
      },
    };
  }
  const pathOf = (vaultKey: string) => `${FileSystem.documentDirectory}${prefix}-${hashKey(vaultKey)}.json`;
  return {
    load: async (vaultKey) => {
      const path = pathOf(vaultKey);
      const info = await FileSystem.getInfoAsync(path);
      return info.exists ? FileSystem.readAsStringAsync(path) : null;
    },
    save: (vaultKey, json) => FileSystem.writeAsStringAsync(pathOf(vaultKey), json),
  };
}
