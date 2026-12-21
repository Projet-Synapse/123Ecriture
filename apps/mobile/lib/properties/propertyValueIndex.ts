// ✒️ 123ECRITURE — lib/properties/propertyValueIndex.ts — index des valeurs de propriétés du coffre
//////////////////////////////////////////////////////////////////////////////
//
// Valeurs déjà utilisées par propriété, pour l'autocomplétion
// (propertyValueSuggestions.ts).
//
// Dérivé DIRECTEMENT de l'index des liens en mémoire (vaultLinkIndex), qui
// mémorise déjà le frontmatter (`entry.data`) de chaque note Markdown et se
// met à jour de façon incrémentale (édition, synchro, renommage, suppression) :
//   • ZERO lecture disque et ZERO `vault.listTree()` à l'ouverture d'un champ ;
//   • toujours à jour dès qu'une note change ;
//   • une valeur validée dans l'éditeur (`rememberPropertyValue`) est ajoutée
//     en surcouche immédiate avant même la prochaine sauvegarde.
//
//////////////////////////////////////////////////////////////////////////////

import { useSyncExternalStore } from 'react';

import { vaultLinkIndex } from '../linkIndex';
import type { LinkIndexSnapshot } from '../linkIndex/vaultLinkIndex';
import { absorbFrontmatterValues, flattenPropertyValue, type PropertyValueIndex } from './propertyValueSuggestions';

let cachedVaultKey: string | null = null;
let cachedVersion = -1;
let index: PropertyValueIndex | null = null;
let rememberedFor: string | null = null;
let remembered = new Map<string, Set<string>>();
let subscribed = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

// Dérive l'index complet des valeurs depuis un instantané de vaultLinkIndex
// (fonction pure, sans accès disque, testable isolément).
export function buildPropertyValueIndexFromSnapshot(snapshot: Pick<LinkIndexSnapshot, 'entries'>): PropertyValueIndex {
  const next: PropertyValueIndex = new Map();
  for (const entry of snapshot.entries.values()) {
    if (entry.data && Object.keys(entry.data).length > 0) {
      absorbFrontmatterValues(next, entry.data);
    }
  }
  return next;
}

function applyRemembered(baseIndex: PropertyValueIndex): PropertyValueIndex {
  if (remembered.size === 0) return baseIndex;
  for (const [key, values] of remembered) {
    let counts = baseIndex.get(key);
    if (!counts) {
      counts = new Map();
      baseIndex.set(key, counts);
    }
    for (const item of values) {
      if (!counts.has(item)) counts.set(item, 1);
    }
  }
  return baseIndex;
}

function syncFromLinkIndex(): void {
  const snap = vaultLinkIndex.getSnapshot();
  if (snap.vaultKey !== rememberedFor) {
    rememberedFor = snap.vaultKey;
    remembered = new Map();
  }
  if (index !== null && cachedVaultKey === snap.vaultKey && cachedVersion === snap.version) return;
  cachedVaultKey = snap.vaultKey;
  cachedVersion = snap.version;
  index = applyRemembered(buildPropertyValueIndexFromSnapshot(snap));
  emit();
}

function ensureSubscribed(): void {
  if (subscribed) return;
  subscribed = true;
  vaultLinkIndex.subscribe(syncFromLinkIndex);
}

// S'assure que l'index est synchronisé avec vaultLinkIndex (0 lecture disque).
export function ensurePropertyValueIndex(): void {
  ensureSubscribed();
  syncFromLinkIndex();
}

// Une valeur validée devient suggérable tout de suite (sans relire le coffre).
export function rememberPropertyValue(name: string, value: unknown): void {
  const values = flattenPropertyValue(value);
  if (values.length === 0) return;
  ensureSubscribed();
  const snap = vaultLinkIndex.getSnapshot();
  if (snap.vaultKey !== rememberedFor) {
    rememberedFor = snap.vaultKey;
    remembered = new Map();
  }
  const key = name.toLowerCase();
  let set = remembered.get(key);
  if (!set) {
    set = new Set();
    remembered.set(key, set);
  }
  let added = false;
  for (const item of values) {
    if (!set.has(item)) {
      set.add(item);
      added = true;
    }
  }
  if (!added && index !== null) return;
  const baseIndex = index ? new Map(index) : buildPropertyValueIndexFromSnapshot(snap);
  const counts = new Map(baseIndex.get(key) ?? []);
  for (const item of values) if (!counts.has(item)) counts.set(item, 1);
  baseIndex.set(key, counts);
  index = baseIndex;
  cachedVaultKey = snap.vaultKey;
  cachedVersion = snap.version;
  emit();
}

function subscribe(listener: () => void): () => void {
  ensureSubscribed();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): PropertyValueIndex | null {
  ensureSubscribed();
  const snap = vaultLinkIndex.getSnapshot();
  if (index === null || cachedVaultKey !== snap.vaultKey || cachedVersion !== snap.version) {
    if (snap.vaultKey !== rememberedFor) {
      rememberedFor = snap.vaultKey;
      remembered = new Map();
    }
    cachedVaultKey = snap.vaultKey;
    cachedVersion = snap.version;
    index = applyRemembered(buildPropertyValueIndexFromSnapshot(snap));
  }
  return index;
}

export function usePropertyValueIndex(): PropertyValueIndex | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
