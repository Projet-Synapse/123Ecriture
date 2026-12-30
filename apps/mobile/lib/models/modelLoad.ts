// ✒️ 123ECRITURE — lib/models/modelLoad.ts — lecture d'un modèle et de ses textures
import {
  base64OfDataUrl,
  dataUrlByteLength,
  isModelFile,
  modelDirOf,
  modelFormatOf,
  modelSizeLimitBytes,
  referencedMtlTextures,
  referencedResources,
  resolveModelResource,
  tooLargeMessage,
  type ModelFormat,
} from './modelFormats';

export type ModelPayload = {
  format: ModelFormat;
  path: string;
  base64: string;
  resources: Record<string, string>;
};

type VaultReader = {
  readAttachmentDataUrl?: (relPath: string) => Promise<string>;
};

type FileLister = {
  listFiles?: () => Promise<{ relPath: string }[]>;
};

export async function loadModelPayload(relPath: string, platform: string): Promise<ModelPayload> {
  const format = modelFormatOf(relPath);
  if (!format || !isModelFile(relPath)) throw new Error('Ce fichier n’est pas un modèle 3D reconnu.');
  const vault = (typeof window !== 'undefined' ? window.vault : undefined) as VaultReader | undefined;
  if (!vault?.readAttachmentDataUrl) throw new Error('Lecture du fichier impossible sur cette plateforme.');
  const dataUrl = await vault.readAttachmentDataUrl(relPath);
  const bytes = dataUrlByteLength(dataUrl);
  const limit = modelSizeLimitBytes(platform);
  if (bytes > limit) throw new Error(tooLargeMessage(bytes, limit));
  const base64 = base64OfDataUrl(dataUrl);
  const resources: Record<string, string> = {};

  const wanted = new Set<string>();
  for (const ref of referencedResources(format, base64)) {
    const resolved = resolveModelResource(relPath, ref);
    if (resolved) wanted.add(resolved);
  }

  // FBX / GLB peuvent citer des textures sans liste fiable : on ajoute les
  // fichiers voisins utiles, dans la limite de taille.
  if (format === 'fbx' || format === 'glb' || format === 'gltf' || format === 'dae' || format === 'obj') {
    const search = (typeof window !== 'undefined' ? window.search : undefined) as FileLister | undefined;
    if (search?.listFiles) {
      const dir = modelDirOf(relPath);
      const files = await search.listFiles().catch(() => [] as { relPath: string }[]);
      for (const f of files) {
        if (f.relPath === relPath) continue;
        const parent = modelDirOf(f.relPath);
        if (parent !== dir && !parent.startsWith(dir ? dir + '/' : '')) continue;
        if (/\.(png|jpe?g|webp|bmp|gif|tga|bin|mtl)$/i.test(f.relPath)) wanted.add(f.relPath);
      }
    }
  }

  let extra = 0;
  const extraLimit = platform === 'android' ? 8 * 1024 * 1024 : 24 * 1024 * 1024;
  for (const res of wanted) {
    try {
      const url = await vault.readAttachmentDataUrl(res);
      const size = dataUrlByteLength(url);
      if (extra + size > extraLimit) continue;
      extra += size;
      resources[res] = url;
      if (res.toLowerCase().endsWith('.mtl')) {
        for (const tex of referencedMtlTextures(base64OfDataUrl(url))) {
          const resolved = resolveModelResource(res, tex);
          if (!resolved || resources[resolved]) continue;
          try {
            const texUrl = await vault.readAttachmentDataUrl(resolved);
            const texSize = dataUrlByteLength(texUrl);
            if (extra + texSize > extraLimit) continue;
            extra += texSize;
            resources[resolved] = texUrl;
          } catch {
            // texture absente : repli dans l'aperçu
          }
        }
      }
    } catch {
      // ressource absente
    }
  }

  return { format, path: relPath, base64, resources };
}
