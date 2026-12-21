//////////////////////////////////////////////////////////////////////////////
//                              occurences.ts                               //  
//////////////////////////////////////////////////////////////////////////////

import { ipcMain } from 'electron';
import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import crypto from 'crypto';

import { invalidateCachedNote, loadCachedNote, mapNotesBatched } from './noteCache';
import * as vaults from './ponts-desktop/vaults';
import type { OccurrenceEntry, OccurrencePatch } from './types';
import { normalizeRelPath } from '../../mobile/lib/sync/relPath';
import {
  applyOccurrencePatch,
  createOccurrenceRecord,
  normalizeOccurrenceRecords,
  serializeOccurrences,
} from '../../mobile/lib/occurrences/occurrenceModel';

// Module "Occurrences" (voir docs/ARCHITECTURE.md §4/§8, panneau
// OccurrencesPanel.tsx dans la barre latérale) : dictionnaire personnel de
// mots `{{mot}}` — mélange lien interne/mot-clé, voir la description de
// l'utilisatrice. Un seul fichier plat `.123ecriture/occurrences.json` par
// coffre, même schéma que properties.js (pas de notion de "liste active").
//
// Particularité par rapport à properties.js : renommer un mot DOIT rester
// cohérent avec tout le texte déjà écrit (contrairement à une propriété,
// dont le nom ne vit que dans le frontmatter d'une note à la fois) — donc
// `occurrences:update` réécrit `{{ancien}}` → `{{nouveau}}` dans tous les
// `.mdx` du coffre AVANT de persister le renommage, plutôt que de laisser
// les occurrences déjà tapées devenir orphelines.

function getVaultPath(): string | null {
  return vaults.getActiveVaultPath();
}

function getOccurrencesFilePath(vaultPath: string): string {
  return path.join(vaultPath, '.123ecriture', 'occurrences.json');
}

function readOccurrences(vaultPath: string): OccurrenceEntry[] {
  try {
    // Lecture tolérante (occurrenceModel.ts) : champs facultatifs (mots-clés,
    // note liée, couleur) validés, entrées invalides ignorées.
    return normalizeOccurrenceRecords(JSON.parse(fsSync.readFileSync(getOccurrencesFilePath(vaultPath), 'utf8')));
  } catch {
    return [];
  }
}

async function writeOccurrences(vaultPath: string, occurrences: OccurrenceEntry[]): Promise<OccurrenceEntry[]> {
  const filePath = getOccurrencesFilePath(vaultPath);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const text = serializeOccurrences(occurrences);
  // Fichier synchronisé : jamais réécrit à l'identique (mtime → faux conflit).
  try {
    if ((await fs.readFile(filePath, 'utf8')) === text) return occurrences;
  } catch {
    // absent : on écrit
  }
  await fs.writeFile(filePath, text, 'utf8');
  return occurrences;
}

// Échappe les caractères spéciaux regex d'un mot avant de l'utiliser dans
// un pattern — les mots du dictionnaire sont du texte libre, pas des
// fragments de regex.
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function walkMdxFiles(root: string, out: string[] = []): Promise<string[]> {
  // Contention anti-traversée : le point d'entrée vient d'IPC (chemin du
  // coffre transmis par le renderer). readdir récursif renvoie des chemins
  // construits par Node à partir de la racine résolue ; on borne en plus
  // explicitement chaque répertoire et chaque chemin au coffre : rien ne
  // peut en sortir, et aucun chemin n'est jamais reconstruit dynamiquement.
  const rootAbs = path.resolve(root) + path.sep;
  const entries = await fs.readdir(path.resolve(root), {
    recursive: true,
    withFileTypes: true,
  });
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const parentAbs = path.resolve(entry.parentPath);
    if (!parentAbs.startsWith(rootAbs)) continue;
    const fullPath = parentAbs + path.sep + entry.name;
    if (entry.isFile() && entry.name.endsWith('.mdx')) {
      out.push(fullPath);
    }
  }
  return out;
}

// Parcourt tous les `.mdx` du coffre et remplace `{{ancien}}` par
// `{{nouveau}}` (comparaison EXACTE du mot entre les accolades, espaces
// superflus tolérés comme à l'affichage) — n'écrit que les fichiers
// réellement modifiés.
async function renameOccurrenceEverywhere(vaultPath: string, oldWord: string, newWord: string): Promise<void> {
  const escaped = escapeRegExp(oldWord);
  const files = await walkMdxFiles(vaultPath);
  await mapNotesBatched(files, async (fullPath) => {
    const cached = await loadCachedNote(fullPath);
    if (!cached) return;
    const pattern = new RegExp(`\\{\\{\\s*${escaped}\\s*\\}\\}`, 'g');
    if (!pattern.test(cached.raw)) return;
    pattern.lastIndex = 0;
    const updated = cached.raw.replace(pattern, `{{${newWord}}}`);
    if (updated !== cached.raw) {
      await fs.writeFile(fullPath, updated, 'utf8');
      invalidateCachedNote(fullPath);
    }
  });
}

// Renvoie les `.mdx` (chemins relatifs au coffre) qui mentionnent
// littéralement `{{word}}` — utilise le cache mtime/size partagé et des
// lectures parallèles bornées pour éviter toute relecture disque inutile.
async function findNotesContaining(vaultPath: string, word: string): Promise<string[]> {
  const pattern = new RegExp(`\\{\\{\\s*${escapeRegExp(word)}\\s*\\}\\}`);
  const files = await walkMdxFiles(vaultPath);
  const loaded = await mapNotesBatched(files, (fullPath) => loadCachedNote(fullPath));
  const matches: string[] = [];
  for (let i = 0; i < files.length; i++) {
    const note = loaded[i];
    if (note && pattern.test(note.raw)) {
      matches.push(normalizeRelPath(path.relative(vaultPath, files[i])));
    }
  }
  return matches;
}

export function registerOccurrencesHandlers(): void {
  ipcMain.handle('occurrences:list', () => {
    const vaultPath = getVaultPath();
    if (!vaultPath) return [];
    return readOccurrences(vaultPath);
  });

  ipcMain.handle('occurrences:create', async (_event, word: string, description: string | undefined) => {
    const vaultPath = getVaultPath();
    if (!vaultPath) throw new Error('Aucun vault sélectionné');
    return writeOccurrences(vaultPath, createOccurrenceRecord(readOccurrences(vaultPath), word, description, crypto.randomUUID()));
  });

  ipcMain.handle('occurrences:update', async (_event, id: string, patch: OccurrencePatch | undefined) => {
    const vaultPath = getVaultPath();
    if (!vaultPath) throw new Error('Aucun vault sélectionné');
    const { entries, renamed } = applyOccurrencePatch(readOccurrences(vaultPath), id, patch);
    // Syntaxe historique {{mot}} : réécrite AVANT de persister le renommage.
    if (renamed) await renameOccurrenceEverywhere(vaultPath, renamed.from, renamed.to);
    return writeOccurrences(vaultPath, entries);
  });

  ipcMain.handle('occurrences:remove', async (_event, id: string) => {
    const vaultPath = getVaultPath();
    if (!vaultPath) throw new Error('Aucun vault sélectionné');
    const occurrences = readOccurrences(vaultPath).filter((o) => o.id !== id);
    return writeOccurrences(vaultPath, occurrences);
  });

  ipcMain.handle('occurrences:find-notes', async (_event, word: string | undefined) => {
    const vaultPath = getVaultPath();
    if (!vaultPath) return [];
    return findNotesContaining(vaultPath, word ?? '');
  });
}
