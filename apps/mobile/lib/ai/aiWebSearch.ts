// ✒️ 123ECRITURE — lib/ai/aiWebSearch.ts — recherche web de l’Assistant (optionnelle)
//////////////////////////////////////////////////////////////////////////////
//
// Outil `web_search` de l’Assistant. Module PUR : le transport HTTP (`AiHttp`,
// proxy Electron ou fetch) est injecté, ce qui le rend testable sans réseau
// (aiWebSearch.test.ts).
//
// Choix « le plus sobre » :
//   • DÉSACTIVÉ par défaut — chaque recherche envoie les mots cherchés à un
//     tiers (DuckDuckGo) : il faut l'activer explicitement dans Paramètres.
//   • DuckDuckGo (page HTML, sans compte ni clé) ou SearXNG auto-hébergé
//     (JSON, ton propre serveur : rien ne sort de chez toi). Pas de clé
//     d'API Brave / Tavily : une clé dans les préférences voyagerait avec
//     le coffre, on évite d'en stocker une.
//   • URL SearXNG soumise au même garde réseau que le reste de l’Assistant :
//     `http://` seulement vers le réseau local (assertLocalHttpAllowed).
//   • Seuls un titre, une adresse et un court extrait reviennent à l’Assistant ;
//     aucune page n'est téléchargée ni exécutée.
//
//////////////////////////////////////////////////////////////////////////////

import type { AiHttp } from './aiClient';
import { assertLocalHttpAllowed } from './localHttpGuard';
import type { AiChatSettings } from './aiSettings';

export const WEB_SEARCH_TIMEOUT_MS = 15_000;
export const WEB_SEARCH_MAX_RESULTS = 5;
const SNIPPET_MAX = 300;
const DDG_URL = 'https://html.duckduckgo.com/html/';
const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0';

export type WebSearchResult = { title: string; url: string; snippet: string };

export function isWebSearchEnabled(settings: Pick<AiChatSettings, 'webSearch' | 'searxngUrl'>): boolean {
  if (settings.webSearch === 'duckduckgo') return true;
  return settings.webSearch === 'searxng' && Boolean(settings.searxngUrl?.trim());
}

// Nom lisible du service interrogé (affiché dans les étapes et les réglages).
export function webSearchProviderLabel(settings: Pick<AiChatSettings, 'webSearch'>): string {
  return settings.webSearch === 'searxng' ? 'SearXNG' : 'DuckDuckGo';
}

//////// 1. Texte HTML → texte brut ////////////////////////////////////////////

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  laquo: '«',
  raquo: '»',
  hellip: '…',
  ndash: '–',
  mdash: '—',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
};

export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body[0] === '#') {
      const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

export function htmlToText(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

// Un lien DuckDuckGo est parfois une redirection `//duckduckgo.com/l/?uddg=<url>`.
export function unwrapDuckDuckGoUrl(href: string): string {
  const decoded = decodeHtmlEntities(href).trim();
  const match = /[?&]uddg=([^&]+)/.exec(decoded);
  if (match) {
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return decoded;
    }
  }
  return decoded.startsWith('//') ? `https:${decoded}` : decoded;
}

function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

//////// 2. Lecture des réponses ///////////////////////////////////////////////

export function parseDuckDuckGoHtml(html: string, max = WEB_SEARCH_MAX_RESULTS): WebSearchResult[] {
  const results: WebSearchResult[] = [];
  const anchors = [...html.matchAll(/<a\b[^>]*class="[^"]*\bresult__a\b[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)];
  for (let i = 0; i < anchors.length && results.length < max; i += 1) {
    const anchor = anchors[i];
    const href = /href="([^"]*)"/i.exec(anchor[0])?.[1] ?? '';
    const url = unwrapDuckDuckGoUrl(href);
    if (!isHttpUrl(url)) continue;
    const from = (anchor.index ?? 0) + anchor[0].length;
    const to = anchors[i + 1]?.index ?? html.length;
    const block = html.slice(from, to);
    const snippetHtml = /<a\b[^>]*class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/a>/i.exec(block)?.[1] ?? '';
    results.push({
      title: clip(htmlToText(anchor[1]), 160) || url,
      url,
      snippet: clip(htmlToText(snippetHtml), SNIPPET_MAX),
    });
  }
  return results;
}

export function parseSearxngJson(text: string, max = WEB_SEARCH_MAX_RESULTS): WebSearchResult[] {
  let data: { results?: unknown };
  try {
    data = JSON.parse(text) as { results?: unknown };
  } catch {
    throw new Error(
      'SearXNG n’a pas répondu en JSON. Dans son settings.yml, ajoute « json » à search.formats, puis relance-le.',
    );
  }
  if (!Array.isArray(data.results)) return [];
  const out: WebSearchResult[] = [];
  for (const item of data.results) {
    if (out.length >= max) break;
    if (!item || typeof item !== 'object') continue;
    const rec = item as { title?: unknown; url?: unknown; content?: unknown };
    const url = typeof rec.url === 'string' ? rec.url.trim() : '';
    if (!isHttpUrl(url)) continue;
    out.push({
      title: clip(htmlToText(typeof rec.title === 'string' ? rec.title : ''), 160) || url,
      url,
      snippet: clip(htmlToText(typeof rec.content === 'string' ? rec.content : ''), SNIPPET_MAX),
    });
  }
  return out;
}

//////// 3. Requête ////////////////////////////////////////////////////////////

// URL de base SearXNG validée : http(s), sans identifiants ni paramètres,
// et `http://` seulement sur le réseau local.
export function normalizeSearxngUrl(url: string): string {
  const trimmed = url.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Adresse SearXNG invalide : « ${trimmed || '(vide)'} ». Exemple : http://192.168.1.26:8080`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Adresse SearXNG : URL HTTP(S) requise, sans identifiants, paramètres ni fragment.');
  }
  assertLocalHttpAllowed(trimmed);
  return parsed.toString().replace(/\/+$/, '');
}

function searchError(status: number, provider: string): Error {
  if (status === 403 || status === 429 || status === 202) {
    return new Error(`${provider} a refusé la recherche (HTTP ${status}) : trop de requêtes ou accès bloqué. Réessaie plus tard.`);
  }
  return new Error(`${provider} : erreur HTTP ${status}.`);
}

export async function runWebSearch(options: {
  settings: Pick<AiChatSettings, 'webSearch' | 'searxngUrl'>;
  query: string;
  http: AiHttp;
  signal?: AbortSignal;
  max?: number;
}): Promise<WebSearchResult[]> {
  const query = options.query.trim().slice(0, 300);
  if (!query) throw new Error('Requête vide.');
  if (!isWebSearchEnabled(options.settings)) throw new Error('La recherche web n’est pas activée (Paramètres → 🤖 IA / Passerelle).');
  const max = options.max ?? WEB_SEARCH_MAX_RESULTS;
  const timer = new AbortController();
  const timeout = setTimeout(() => timer.abort(new DOMException('timeout', 'AbortError')), WEB_SEARCH_TIMEOUT_MS);
  const outer = options.signal;
  const onAbort = () => timer.abort(new DOMException('Aborted', 'AbortError'));
  if (outer && typeof outer.addEventListener === 'function') {
    if (outer.aborted) onAbort();
    else outer.addEventListener('abort', onAbort, { once: true });
  }
  try {
    if (options.settings.webSearch === 'searxng') {
      const base = normalizeSearxngUrl(options.settings.searxngUrl ?? '');
      const url = `${base}/search?q=${encodeURIComponent(query)}&format=json&language=fr`;
      const res = await options.http.request({ url, method: 'GET', headers: { Accept: 'application/json' }, signal: timer.signal });
      if (!res.ok) throw searchError(res.status, 'SearXNG');
      return parseSearxngJson(res.text, max);
    }
    const res = await options.http.request({
      url: DDG_URL,
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': USER_AGENT,
        Accept: 'text/html',
        'Accept-Language': 'fr-FR,fr;q=0.9',
      },
      body: `q=${encodeURIComponent(query)}&kl=fr-fr`,
      signal: timer.signal,
    });
    if (!res.ok) throw searchError(res.status, 'DuckDuckGo');
    const results = parseDuckDuckGoHtml(res.text, max);
    if (results.length === 0 && /anomaly|captcha|unusual traffic/i.test(res.text)) {
      throw new Error('DuckDuckGo demande une vérification (trop de requêtes). Réessaie plus tard, ou utilise un SearXNG auto-hébergé.');
    }
    return results;
  } catch (error) {
    if ((error as { name?: string })?.name === 'AbortError') {
      const reason = (error as { message?: string }).message ?? '';
      throw new Error(/timeout/i.test(reason) ? 'La recherche web a dépassé le délai.' : 'Requête interrompue.');
    }
    if (error instanceof TypeError || /Failed to fetch|NetworkError|Load failed/i.test(error instanceof Error ? error.message : '')) {
      throw new Error('Impossible de joindre le service de recherche web (réseau ou CORS : utilise l’application PC / mobile).');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    outer?.removeEventListener?.('abort', onAbort);
  }
}

// Texte rendu au modèle : numéroté, court.
export function formatWebResults(results: readonly WebSearchResult[], provider: string): string {
  if (results.length === 0) return `Aucun résultat web (${provider}). Essaie d’autres mots-clés.`;
  const lines = results.map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}${r.snippet ? `\n   ${r.snippet}` : ''}`);
  return `Résultats web (${provider}) — extraits seulement, les pages n’ont pas été ouvertes :\n${lines.join('\n')}`;
}
