// ✒️ 123ECRITURE — lib/ai/aiFilePicker.ts — sélection / ingestion de fichiers externes
//////////////////////////////////////////////////////////////////////////////
//
// Pont léger entre le sélecteur système (web/Electron <input>, Android
// expo-document-picker), le collage / glisser-déposer web, l'extraction pure
// (aiFileExtract.ts) et le stockage privé (aiFileStorage.ts).
//
//////////////////////////////////////////////////////////////////////////////

import { Platform } from 'react-native';

import {
  AI_FILE_ACCEPT_WEB,
  base64ToBytes,
  extractExternalFile,
  isImageFile,
} from './aiFileExtract';
import { newAiFileId, saveAiExternalFile } from './aiFileStorage';
import type { AiExternalAttachmentRef } from './aiAttachments';

export type RawPickedFile = {
  name: string;
  mimeType?: string | null;
  bytes: Uint8Array;
};

export type IngestResult = {
  added: AiExternalAttachmentRef[];
  errors: string[];
};

const MAX_IMAGE_DIM = 1600;
const RESIZE_THRESHOLD_BYTES = 700 * 1024;

// Sur web / Electron, réduit les captures/photos très lourdes avant stockage
// privé pour garder des échanges rapides avec les modèles vision.
async function maybeShrinkWebImage(file: RawPickedFile): Promise<RawPickedFile> {
  if (Platform.OS !== 'web' || typeof document === 'undefined' || typeof Image === 'undefined') {
    return file;
  }
  if (!isImageFile(file.name, file.mimeType) || file.bytes.byteLength <= RESIZE_THRESHOLD_BYTES) {
    return file;
  }
  try {
    const blob = new Blob([file.bytes as unknown as BlobPart], { type: file.mimeType || 'image/png' });
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new window.Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('load'));
        el.src = url;
      });
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h) return file;
      const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(w, h));
      const tw = Math.max(1, Math.round(w * scale));
      const th = Math.max(1, Math.round(h * scale));
      const canvas = document.createElement('canvas');
      canvas.width = tw;
      canvas.height = th;
      const ctx = canvas.getContext('2d');
      if (!ctx) return file;
      ctx.drawImage(img, 0, 0, tw, th);
      const outMime = (file.mimeType || '').toLowerCase() === 'image/png' && file.bytes.byteLength < 1_500_000
        ? 'image/png'
        : 'image/jpeg';
      const outBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, outMime, 0.85));
      if (!outBlob || outBlob.size >= file.bytes.byteLength) return file;
      const buf = await outBlob.arrayBuffer();
      return { name: file.name, mimeType: outMime, bytes: new Uint8Array(buf) };
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return file;
  }
}

export async function ingestRawExternalFiles(files: readonly RawPickedFile[]): Promise<IngestResult> {
  const added: AiExternalAttachmentRef[] = [];
  const errors: string[] = [];
  for (const raw of files) {
    const prepared = await maybeShrinkWebImage(raw);
    const extracted = extractExternalFile(prepared);
    if (!extracted.ok) {
      errors.push(extracted.error);
      continue;
    }
    const id = newAiFileId();
    await saveAiExternalFile(
      extracted.kind === 'image'
        ? {
            id,
            kind: 'image',
            name: extracted.name,
            mimeType: extracted.mimeType,
            size: extracted.size,
            dataUrl: extracted.dataUrl,
          }
        : {
            id,
            kind: 'file',
            name: extracted.name,
            mimeType: extracted.mimeType,
            size: extracted.size,
            extractedText: extracted.extractedText,
          },
    );
    added.push({
      kind: extracted.kind,
      id,
      name: extracted.name,
      mimeType: extracted.mimeType,
      size: extracted.size,
    });
  }
  return { added, errors };
}

export async function browserFilesToRaw(fileList: FileList | readonly File[]): Promise<RawPickedFile[]> {
  const list = Array.from(fileList);
  const out: RawPickedFile[] = [];
  for (const f of list) {
    const buf = await f.arrayBuffer();
    const fallbackName = f.type.startsWith('image/') ? `capture-${Date.now()}.${(f.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '')}` : 'fichier';
    out.push({
      name: f.name && f.name.trim() ? f.name : fallbackName,
      mimeType: f.type || undefined,
      bytes: new Uint8Array(buf),
    });
  }
  return out;
}

export async function pickExternalFiles(): Promise<RawPickedFile[]> {
  if (Platform.OS === 'web') {
    if (typeof document === 'undefined') return [];
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.accept = AI_FILE_ACCEPT_WEB;
      input.style.display = 'none';
      const cleanup = () => {
        if (input.parentNode) input.parentNode.removeChild(input);
      };
      input.onchange = async () => {
        try {
          const files = input.files ? await browserFilesToRaw(input.files) : [];
          resolve(files);
        } catch {
          resolve([]);
        } finally {
          cleanup();
        }
      };
      input.oncancel = () => {
        cleanup();
        resolve([]);
      };
      document.body.appendChild(input);
      input.click();
    });
  }

  // Android / iOS natif : expo-document-picker + expo-file-system/legacy
  const DocumentPicker = await import('expo-document-picker');
  const FileSystem = await import('expo-file-system/legacy');
  const res = await DocumentPicker.getDocumentAsync({
    type: '*/*',
    multiple: true,
    copyToCacheDirectory: true,
  });
  if (res.canceled || !res.assets?.length) return [];
  const out: RawPickedFile[] = [];
  for (const asset of res.assets) {
    const b64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: 'base64' });
    out.push({
      name: asset.name ?? 'fichier',
      mimeType: asset.mimeType ?? undefined,
      bytes: base64ToBytes(b64),
    });
  }
  return out;
}
