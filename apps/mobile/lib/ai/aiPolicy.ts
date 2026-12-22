// ✒️ 123ECRITURE — lib/ai/aiPolicy.ts — politique de la passerelle IA (décision unique)
//////////////////////////////////////////////////////////////////////////////
//
// Passerelle IA : TOUTE demande d'une IA (Assistant intégré, serveur MCP
// local ou réseau local sécurisé) passe par `decideAiAction` — une seule
// fonction, testée (aiPolicy.test.ts), qui répond « allow », « ask »
// (demander confirmation à l'utilisatrice) ou « deny », avec une raison.
//
// Ordre des règles (le premier refus gagne) :
//   1. passerelle désactivée → refus ;
//   2. chemin invalide (`..`, absolu) ou interne (dossier caché :
//      .123ecriture, .trash, .git…) → refus ;
//   3. élément VERROUILLÉ (lib/ai/aiLock.ts), source OU destination →
//      refus, TOUJOURS, quelles que soient les autorisations ;
//   4. dossier verrouillé dans la passerelle (lockedFolders) →
//      refus ;
//   5. autorisation du type d'action : Interdit / Demander / Toujours.
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN/Node) — partagé renderer / Electron.
//   • Défauts PRUDENTS : passerelle désactivée, lecture et recherche
//     autorisées, toute écriture sur « Demander » (confirmation requise).
//   • Réseau local (LAN) désactivé par défaut ; jamais actif sans jeton
//     valide ET liste d'IP autorisées non vide.
//   • Le jeton n'est JAMAIS stocké en clair : seulement son SHA-256.
//
//////////////////////////////////////////////////////////////////////////////

import { foldPathKey, isAiLocked, normalizeLockPath, normalizeLockedPaths } from './aiLock';

export type AiAction = 'read' | 'search' | 'create' | 'edit' | 'move' | 'delete' | 'template' | 'format';
export type AiPermission = 'deny' | 'ask' | 'allow';
export type AiDecision = { decision: AiPermission; reason: string };

export type AiGatewaySettings = {
  enabled: boolean;
  permissions: Record<AiAction, AiPermission>;
  // Dossiers verrouillés pour l'IA (coffre actif) — vide = tout le coffre actif est accessible
  // (moins les éléments verrouillés 🔒 et les dossiers internes).
  lockedFolders: string[];
  // Autorisation coffre par coffre (IDs des coffres supplémentaires autorisés).
  // Le coffre actif est autorisé par défaut, sauf s'il figure dans excludedVaultIds.
  allowedVaultIds?: string[];
  // Coffres explicitement retirés par l'utilisatrice (y compris le coffre actif).
  excludedVaultIds?: string[];
  // Fichiers « toujours autorisés » par coffre (vaultId -> chemins relatifs normalisés).
  alwaysAllowedFiles?: Record<string, string[]>;
  // Pont réseau local sécurisé (ex. Murphy) — désactivé par défaut.
  lanEnabled?: boolean;
  // Adresses IP autorisées sur le LAN (ex. ['192.168.1.45']). 127.0.0.1 / ::1
  // restent toujours autorisées localement.
  lanAllowedIps?: string[];
  // SHA-256 hexadécimal du jeton (jamais le jeton lui-même).
  tokenHash?: string;
  // 4 derniers caractères, pour reconnaître le jeton affiché ailleurs.
  tokenHint?: string;
  tokenCreatedAt?: string;
};

export const AI_ACTIONS: { id: AiAction; label: string; write: boolean }[] = [
  { id: 'read', label: 'Lire (lister les fichiers, ouvrir une note)', write: false },
  { id: 'search', label: 'Chercher dans le coffre', write: false },
  { id: 'create', label: 'Créer un fichier', write: true },
  { id: 'edit', label: 'Modifier un fichier', write: true },
  { id: 'move', label: 'Renommer / déplacer', write: true },
  { id: 'delete', label: 'Supprimer (vers la corbeille)', write: true },
  { id: 'template', label: 'Appliquer un template', write: true },
  { id: 'format', label: 'Formater un fichier', write: true },
];

export const AI_PERMISSION_LABELS: Record<AiPermission, string> = {
  deny: 'Interdit',
  ask: 'Demander',
  allow: 'Toujours autoriser',
};

export const DEFAULT_AI_GATEWAY: AiGatewaySettings = {
  enabled: true,
  permissions: {
    read: 'allow',
    search: 'allow',
    create: 'ask',
    edit: 'ask',
    move: 'ask',
    delete: 'ask',
    template: 'ask',
    format: 'ask',
  },
  lockedFolders: [],
  lanEnabled: false,
  lanAllowedIps: [],
};

const PERMISSIONS: AiPermission[] = ['deny', 'ask', 'allow'];

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const IPV6_RE = /^[0-9a-f:]+$/i;

// Normalise une adresse IP (IPv4, IPv6, ou IPv4 mappée IPv6 `::ffff:192.168.1.45`).
// Renvoie null si la chaîne n'est pas une adresse IP valide.
export function normalizeIpAddress(raw: string | undefined | null): string | null {
  if (typeof raw !== 'string') return null;
  let s = raw.trim().toLowerCase();
  if (!s) return null;
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  // Supprime l'identifiant de zone IPv6 éventuel (ex. fe80::1%eth0).
  const zoneIdx = s.indexOf('%');
  if (zoneIdx !== -1) s = s.slice(0, zoneIdx);
  if (s.startsWith('::ffff:')) {
    const mapped = s.slice(7);
    if (IPV4_RE.test(mapped)) s = mapped;
  }
  const v4 = IPV4_RE.exec(s);
  if (v4) {
    const octets = [Number(v4[1]), Number(v4[2]), Number(v4[3]), Number(v4[4])];
    if (octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return null;
    return octets.join('.');
  }
  if (s.includes(':') && IPV6_RE.test(s) && s.split(':').length >= 3) {
    return s;
  }
  return null;
}

export function normalizeAllowedIps(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const norm = normalizeIpAddress(item);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

export function normalizeAllowedVaultIds(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

export function isLoopbackIp(raw: string | undefined | null): boolean {
  if (!raw) return false;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === 'localhost') return true;
  const norm = normalizeIpAddress(trimmed);
  return norm === '127.0.0.1' || norm === '::1';
}

export function shouldBindLan(settings: AiGatewaySettings): boolean {
  return (
    settings.enabled === true &&
    typeof settings.tokenHash === 'string' &&
    /^[0-9a-f]{64}$/.test(settings.tokenHash) &&
    settings.lanEnabled === true &&
    Array.isArray(settings.lanAllowedIps) &&
    settings.lanAllowedIps.length > 0
  );
}

export function isIpAllowedForLan(remoteIp: string | undefined | null, settings: AiGatewaySettings): boolean {
  if (isLoopbackIp(remoteIp)) return true;
  if (!shouldBindLan(settings)) return false;
  const norm = normalizeIpAddress(remoteIp);
  if (!norm) return false;
  return (settings.lanAllowedIps ?? []).some((allowed) => normalizeIpAddress(allowed) === norm);
}

export function normalizeAlwaysAllowedFiles(raw: unknown): Record<string, string[]> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, string[]> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const vaultKey = key.trim();
    if (!vaultKey) continue;
    const paths = normalizeLockedPaths(val);
    if (paths.length > 0) out[vaultKey] = paths;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function isFileAlwaysAllowed(
  relPath: string,
  settings: AiGatewaySettings,
  vaultId?: string | null,
): boolean {
  const map = settings.alwaysAllowedFiles;
  if (!map) return false;
  const target = foldPathKey(normalizeLockPath(relPath));
  if (!target) return false;
  const keys = vaultId ? [vaultId, 'default'] : ['default'];
  for (const key of keys) {
    const list = map[key];
    if (!list) continue;
    if (list.some((p) => foldPathKey(normalizeLockPath(p)) === target)) return true;
  }
  return false;
}

export function addAlwaysAllowedFile(
  settings: AiGatewaySettings,
  vaultId: string,
  relPath: string,
): AiGatewaySettings {
  const key = vaultId.trim() || 'default';
  const norm = normalizeLockPath(relPath);
  if (!norm) return settings;
  const prev = settings.alwaysAllowedFiles ?? {};
  const existing = prev[key] ?? [];
  const folded = foldPathKey(norm);
  if (existing.some((p) => foldPathKey(normalizeLockPath(p)) === folded)) return settings;
  return {
    ...settings,
    alwaysAllowedFiles: {
      ...prev,
      [key]: [...existing, norm],
    },
  };
}

export function removeAlwaysAllowedFile(
  settings: AiGatewaySettings,
  vaultId: string,
  relPath: string,
): AiGatewaySettings {
  const key = vaultId.trim() || 'default';
  const prev = settings.alwaysAllowedFiles;
  if (!prev || !prev[key]) return settings;
  const folded = foldPathKey(normalizeLockPath(relPath));
  const nextList = prev[key].filter((p) => foldPathKey(normalizeLockPath(p)) !== folded);
  const nextMap: Record<string, string[]> = { ...prev };
  if (nextList.length > 0) nextMap[key] = nextList;
  else delete nextMap[key];
  return {
    ...settings,
    alwaysAllowedFiles: Object.keys(nextMap).length > 0 ? nextMap : undefined,
  };
}

export function isVaultAllowedForAi(
  vaultId: string,
  activeVaultId: string | null,
  settings: AiGatewaySettings,
): boolean {
  if (!vaultId) return false;
  if (settings.excludedVaultIds?.includes(vaultId)) return false;
  if (activeVaultId && vaultId === activeVaultId) return true;
  return Boolean(settings.allowedVaultIds?.includes(vaultId));
}

// Lecture tolérante du réglage stocké (valeurs inconnues → défaut).
export function normalizeAiGateway(raw: unknown): AiGatewaySettings {
  const r = raw && typeof raw === 'object' ? (raw as Partial<AiGatewaySettings>) : {};
  const permissions = { ...DEFAULT_AI_GATEWAY.permissions };
  if (r.permissions && typeof r.permissions === 'object') {
    for (const { id } of AI_ACTIONS) {
      const v = (r.permissions as Record<string, unknown>)[id];
      if (PERMISSIONS.includes(v as AiPermission)) permissions[id] = v as AiPermission;
    }
  }
  const out: AiGatewaySettings = {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : DEFAULT_AI_GATEWAY.enabled,
    permissions,
    // Migration : les anciens `allowedFolders` ne bloquent plus le coffre actif.
    lockedFolders: normalizeLockedPaths(r.lockedFolders),
    lanEnabled: r.lanEnabled === true,
    lanAllowedIps: normalizeAllowedIps(r.lanAllowedIps),
  };
  const allowedVaultIds = normalizeAllowedVaultIds(r.allowedVaultIds);
  if (allowedVaultIds !== undefined) out.allowedVaultIds = allowedVaultIds;
  const excludedVaultIds = normalizeAllowedVaultIds(r.excludedVaultIds);
  if (excludedVaultIds !== undefined && excludedVaultIds.length > 0) out.excludedVaultIds = excludedVaultIds;
  const alwaysAllowedFiles = normalizeAlwaysAllowedFiles(r.alwaysAllowedFiles);
  if (alwaysAllowedFiles !== undefined) out.alwaysAllowedFiles = alwaysAllowedFiles;
  if (typeof r.tokenHash === 'string' && /^[0-9a-f]{64}$/.test(r.tokenHash)) {
    out.tokenHash = r.tokenHash;
    if (typeof r.tokenHint === 'string') out.tokenHint = r.tokenHint.slice(-4);
    if (typeof r.tokenCreatedAt === 'string') out.tokenCreatedAt = r.tokenCreatedAt;
  }
  return out;
}

function isInvalidOrInternal(path: string): boolean {
  if (/^([a-z]:|\/|\\)/i.test(path.trim())) return true;
  // Clé repliée : un segment caché derrière un caractère invisible (« \uFE0F.git ») reste interne.
  const segments = foldPathKey(normalizeLockPath(path)).split('/');
  return segments.some((s) => s === '..' || s === '.' || s.startsWith('.'));
}

function remapPathList(list: readonly string[], oldRelPath: string, newRelPath: string): { next: string[]; changed: boolean } {
  const oldNorm = normalizeLockPath(oldRelPath);
  const newNorm = normalizeLockPath(newRelPath);
  if (!oldNorm || !newNorm || foldPathKey(oldNorm) === foldPathKey(newNorm)) {
    return { next: [...list], changed: false };
  }
  const oldSegs = oldNorm.split('/').filter(Boolean);
  const oldFolded = oldSegs.map((s) => foldPathKey(s));
  let changed = false;
  const mapped = list.map((raw) => {
    const norm = normalizeLockPath(raw);
    if (!norm) return raw;
    const segs = norm.split('/').filter(Boolean);
    if (segs.length < oldSegs.length) return raw;
    const matches = oldFolded.every((seg, i) => foldPathKey(segs[i]) === seg);
    if (!matches) return raw;
    changed = true;
    const tail = segs.slice(oldSegs.length);
    return tail.length === 0 ? newNorm : `${newNorm}/${tail.join('/')}`;
  });
  return changed ? { next: normalizeLockedPaths(mapped), changed: true } : { next: [...list], changed: false };
}

// Met à jour automatiquement `lockedFolders` et `alwaysAllowedFiles` après
// renommage ou déplacement d'un dossier (ou d'un fichier). Renvoie la même
// référence d'objet si rien ne change (évite une écriture inutile).
export function remapGatewayFolderPaths(
  settings: AiGatewaySettings,
  oldRelPath: string,
  newRelPath: string,
  vaultId?: string | null,
): AiGatewaySettings {
  const oldNorm = normalizeLockPath(oldRelPath);
  const newNorm = normalizeLockPath(newRelPath);
  if (!oldNorm || !newNorm || foldPathKey(oldNorm) === foldPathKey(newNorm)) return settings;

  const foldersRes = remapPathList(settings.lockedFolders, oldNorm, newNorm);
  let alwaysChanged = false;
  let nextAlways = settings.alwaysAllowedFiles;

  if (settings.alwaysAllowedFiles) {
    const targetKeys = vaultId
      ? new Set([vaultId.trim(), 'default'].filter(Boolean))
      : new Set(Object.keys(settings.alwaysAllowedFiles));
    const updatedMap: Record<string, string[]> = { ...settings.alwaysAllowedFiles };
    for (const [key, paths] of Object.entries(settings.alwaysAllowedFiles)) {
      if (!targetKeys.has(key)) continue;
      const res = remapPathList(paths, oldNorm, newNorm);
      if (res.changed) {
        alwaysChanged = true;
        updatedMap[key] = res.next;
      }
    }
    if (alwaysChanged) nextAlways = updatedMap;
  }

  if (!foldersRes.changed && !alwaysChanged) return settings;
  return {
    ...settings,
    ...(foldersRes.changed ? { lockedFolders: foldersRes.next } : {}),
    ...(alwaysChanged ? { alwaysAllowedFiles: nextAlways } : {}),
  };
}

export type AiRequest = {
  action: AiAction;
  // Chemin relatif au coffre ; '' = racine (liste / recherche globale :
  // chaque résultat doit ENSUITE passer par isVisibleToAi).
  path: string;
  // Destination d'un renommage / déplacement.
  destPath?: string;
};

export function decideAiAction(
  settings: AiGatewaySettings,
  lockedPaths: readonly string[],
  request: AiRequest,
  vaultId?: string | null,
): AiDecision {
  if (!settings.enabled) return { decision: 'deny', reason: 'Passerelle IA désactivée.' };
  const paths = [request.path, ...(request.destPath !== undefined ? [request.destPath] : [])];
  for (const raw of paths) {
    const p = normalizeLockPath(raw);
    const isRoot = p === '' && raw === request.path && (request.action === 'read' || request.action === 'search');
    if (isRoot) continue;
    if (!p || isInvalidOrInternal(raw)) return { decision: 'deny', reason: `Chemin refusé : « ${raw} ».` };
    if (isAiLocked(p, lockedPaths)) return { decision: 'deny', reason: `« ${p} » est verrouillé pour l’IA.` };
    if (isAiLocked(p, settings.lockedFolders)) {
      return { decision: 'deny', reason: `« ${p} » est dans un dossier verrouillé pour l’IA.` };
    }
  }
  const permission = settings.permissions[request.action] ?? 'deny';
  const label = AI_ACTIONS.find((a) => a.id === request.action)?.label ?? request.action;
  if (permission === 'deny') return { decision: 'deny', reason: `Action interdite : ${label}.` };
  if (permission === 'ask') {
    const checkedPaths = paths.map((raw) => normalizeLockPath(raw)).filter(Boolean);
    if (checkedPaths.length > 0 && checkedPaths.every((p) => isFileAlwaysAllowed(p, settings, vaultId))) {
      return { decision: 'allow', reason: 'Fichier toujours autorisé.' };
    }
    return { decision: 'ask', reason: `Confirmation requise : ${label}.` };
  }
  return { decision: 'allow', reason: 'Autorisé.' };
}

// Filtre d'un résultat de liste/recherche : visible si la LECTURE de ce
// chemin précis serait autorisée sans confirmation.
export function isVisibleToAi(settings: AiGatewaySettings, lockedPaths: readonly string[], path: string): boolean {
  return decideAiAction(settings, lockedPaths, { action: 'read', path }).decision === 'allow' && path !== '';
}

//////// Jeton ////////////////////////////////////////////////////////////////

// 32 octets aléatoires CRYPTOGRAPHIQUES en base64url (préfixe lisible).
// null si l'environnement n'a pas de générateur sûr (jamais de repli
// Math.random pour un secret).
export function generateAiToken(): string | null {
  const c = typeof crypto !== 'undefined' ? crypto : undefined;
  if (!c || typeof c.getRandomValues !== 'function') return null;
  const bytes = new Uint8Array(32);
  c.getRandomValues(bytes);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  const b64 =
    typeof btoa === 'function'
      ? btoa(bin)
      : Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `ecr_${b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

// Comparaison en temps constant de deux empreintes hexadécimales.
export function sameTokenHash(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

//////// Journal //////////////////////////////////////////////////////////////

// Fichier LOCAL (dossier caché, jamais synchronisé) : ce que l'IA a
// demandé sur CET appareil et la décision prise.
export const AI_JOURNAL_PATH = '.123ecriture/ai-journal.json';
export const AI_JOURNAL_MAX = 500;

export type AiJournalSource = 'mcp' | 'assistant';
export type AiJournalDecision = AiPermission | 'error';

export type AiJournalEntry = {
  at: string;
  action: AiAction | 'auth';
  path: string;
  decision: AiJournalDecision;
  reason: string;
  client?: string;
  vault?: string;
  // Champs enrichis de vérification d'activité réelle (rétrocompatibles).
  source?: AiJournalSource;
  tool?: string;
  resultSummary?: string;
  durationMs?: number;
};

function normalizeJournalEntry(raw: unknown): AiJournalEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.at !== 'string' || typeof r.action !== 'string') return null;
  if (r.decision !== 'allow' && r.decision !== 'deny' && r.decision !== 'ask' && r.decision !== 'error') return null;
  const entry: AiJournalEntry = {
    at: r.at,
    action: r.action as AiAction | 'auth',
    path: typeof r.path === 'string' ? r.path : '',
    decision: r.decision,
    reason: typeof r.reason === 'string' ? r.reason : '',
  };
  if (typeof r.client === 'string' && r.client) entry.client = r.client;
  if (typeof r.vault === 'string' && r.vault) entry.vault = r.vault;
  if (r.source === 'mcp' || r.source === 'assistant') entry.source = r.source;
  if (typeof r.tool === 'string' && r.tool) entry.tool = r.tool;
  if (typeof r.resultSummary === 'string' && r.resultSummary) entry.resultSummary = r.resultSummary;
  if (typeof r.durationMs === 'number' && Number.isFinite(r.durationMs) && r.durationMs >= 0) {
    entry.durationMs = Math.round(r.durationMs);
  }
  return entry;
}

// Accepte aussi bien un tableau JSON (format courant) que des lignes JSONL (rétrocompatibilité).
export function parseAiJournal(text: string | null | undefined): AiJournalEntry[] {
  if (!text) return [];
  const trimmed = text.trim();
  if (!trimmed) return [];
  try {
    const data = JSON.parse(trimmed) as unknown;
    if (Array.isArray(data)) {
      return data.map(normalizeJournalEntry).filter((e): e is AiJournalEntry => e !== null);
    }
    const single = normalizeJournalEntry(data);
    return single ? [single] : [];
  } catch {
    // Repli JSONL : une entrée JSON par ligne.
    const out: AiJournalEntry[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      const s = line.trim();
      if (!s) continue;
      try {
        const parsed = normalizeJournalEntry(JSON.parse(s));
        if (parsed) out.push(parsed);
      } catch {
        // Ignore ligne invalide.
      }
    }
    return out;
  }
}

// Plus récent EN PREMIER, borné à AI_JOURNAL_MAX entrées.
export function appendAiJournal(entries: readonly AiJournalEntry[], entry: AiJournalEntry): AiJournalEntry[] {
  return [entry, ...entries].slice(0, AI_JOURNAL_MAX);
}
