// ✒️ 123ECRITURE — lib/models/modelFormats.ts — fichiers 3D reconnus (pur)
//////////////////////////////////////////////////////////////////////////////
//
// Demande du 30/12/2026 : aperçu des fichiers 3D du coffre (Blendertree).
// DAE, FBX, OBJ, GLB/GLTF, STL, et DXF en aperçu 2D.
//
//////////////////////////////////////////////////////////////////////////////

export const MODEL_EXTENSIONS = ['.dae', '.fbx', '.obj', '.glb', '.gltf', '.stl', '.dxf'] as const;
export type ModelFormat = 'dae' | 'fbx' | 'obj' | 'glb' | 'gltf' | 'stl' | 'dxf';

export function modelExtensionOf(relPath: string): string {
  const name = relPath.slice(relPath.lastIndexOf('/') + 1).toLowerCase();
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot) : '';
}

export function isModelFile(relPath: string): boolean {
  return (MODEL_EXTENSIONS as readonly string[]).includes(modelExtensionOf(relPath));
}

export function modelFormatOf(relPath: string): ModelFormat | null {
  const ext = modelExtensionOf(relPath);
  if (!(MODEL_EXTENSIONS as readonly string[]).includes(ext)) return null;
  return ext.slice(1) as ModelFormat;
}

export function modelDirOf(relPath: string): string {
  const i = relPath.lastIndexOf('/');
  return i >= 0 ? relPath.slice(0, i) : '';
}

/** Limite de taille du fichier principal. Android 32 bits : plus bas. */
export function modelSizeLimitBytes(platform: string): number {
  return platform === 'android' ? 12 * 1024 * 1024 : 40 * 1024 * 1024;
}

export function formatBytes(n: number): string {
  if (n < 1024) return n + ' o';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1).replace('.', ',') + ' Ko';
  return (n / (1024 * 1024)).toFixed(1).replace('.', ',') + ' Mo';
}

export function tooLargeMessage(bytes: number, limit: number): string {
  return (
    'Ce fichier 3D est trop volumineux pour l’aperçu (' +
    formatBytes(bytes) +
    ', limite ' +
    formatBytes(limit) +
    '). Ouvre-le dans Blender.'
  );
}

/** Taille approximative d'une data URL base64. */
export function dataUrlByteLength(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

export function base64OfDataUrl(dataUrl: string): string {
  const comma = dataUrl.indexOf(',');
  return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
}

const TEXTURE_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.tga'];
const SIDE_EXT = ['.bin', '.mtl', ...TEXTURE_EXT];

export function isModelSideFile(relPath: string): boolean {
  const ext = modelExtensionOf(relPath);
  return SIDE_EXT.includes(ext);
}

/** Résout une référence relative (texture, .bin, .mtl) depuis le dossier du modèle. */
export function resolveModelResource(modelPath: string, ref: string): string | null {
  let clean = ref.trim().replace(/\\/g, '/');
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // référence non encodée
  }
  clean = clean.split('?')[0].split('#')[0];
  if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean) || clean.startsWith('//')) return null;
  const base = modelDirOf(modelPath);
  const parts = (clean.startsWith('/') ? [] : base ? base.split('/') : []).concat(clean.replace(/^\/+/, '').split('/'));
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (out.length === 0) return null;
      out.pop();
      continue;
    }
    out.push(part);
  }
  return out.join('/');
}

function decodeBase64Text(b64: string): string {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}

/** Références externes citées par le fichier (chemins relatifs bruts). */
export function referencedResources(format: ModelFormat, base64: string): string[] {
  const refs = new Set<string>();
  const add = (value: string | undefined) => {
    if (!value) return;
    const v = value.trim();
    if (!v || v.startsWith('data:')) return;
    refs.add(v);
  };
  try {
    if (format === 'gltf') {
      const json = JSON.parse(decodeBase64Text(base64)) as {
        buffers?: { uri?: string }[];
        images?: { uri?: string }[];
      };
      for (const b of json.buffers ?? []) add(b.uri);
      for (const im of json.images ?? []) add(im.uri);
    } else if (format === 'obj') {
      const text = decodeBase64Text(base64);
      for (const m of text.matchAll(/^mtllib\s+(.+)$/gm)) {
        for (const name of m[1].trim().split(/\s+/)) add(name);
      }
    } else if (format === 'dae') {
      const text = decodeBase64Text(base64);
      for (const m of text.matchAll(/<init_from>\s*(?:<!\[CDATA\[)?([^<\]]+)/g)) add(m[1]);
    }
  } catch {
    // fichier illisible : l'aperçu affichera l'erreur du chargeur
  }
  return [...refs];
}

export function referencedMtlTextures(mtlBase64: string): string[] {
  const refs = new Set<string>();
  try {
    const text = decodeBase64Text(mtlBase64);
    for (const m of text.matchAll(/^map_\w+\s+(.+)$/gm)) {
      const tokens = m[1].trim().split(/\s+/);
      const last = tokens[tokens.length - 1];
      if (last && !last.startsWith('-')) refs.add(last);
    }
  } catch {
    // ignore
  }
  return [...refs];
}
