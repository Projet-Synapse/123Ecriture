import { describe, expect, it } from 'vitest';

import type { EllieHttp } from './ellieClient';
import {
  decodeHtmlEntities,
  formatWebResults,
  isWebSearchEnabled,
  normalizeSearxngUrl,
  parseDuckDuckGoHtml,
  parseSearxngJson,
  runWebSearch,
  unwrapDuckDuckGoUrl,
} from './ellieWebSearch';

// Structure réelle de html.duckduckgo.com/html/ (lien direct, puis lien de redirection).
const DDG_HTML = `
<div class="result results_links results_links_deep web-result ">
  <h2 class="result__title">
    <a rel="nofollow" class="result__a" href="https://www.franceinfo.fr/sports/fred-fugen.html">L&#x27;homme volant : Fred Fugen, une <b>légende</b></a>
  </h2>
  <a class="result__url" href="https://www.franceinfo.fr/sports/fred-fugen.html">www.franceinfo.fr/sports/fred-fugen.html</a>
  <a class="result__snippet" href="https://www.franceinfo.fr/sports/fred-fugen.html">C&#x27;est l&#x27;un des pionniers de la chute libre : l&#x27;homme <b>volant</b> a survolé les pyramides.</a>
</div>
<div class="result results_links results_links_deep web-result ">
  <h2 class="result__title">
    <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.lemonde.fr%2Farticle.html&amp;rut=abc">Vince Reffet, l&#x27;« homme volant »</a>
  </h2>
  <a class="result__snippet" href="//duckduckgo.com/l/?uddg=x">Jetman Dubaï &amp; wingsuit.</a>
</div>
<div class="result">
  <a rel="nofollow" class="result__a" href="javascript:alert(1)">Lien piégé</a>
</div>
`;

describe('lecture de la page DuckDuckGo', () => {
  it('extrait titre, adresse et extrait, sans balises ni entités', () => {
    const results = parseDuckDuckGoHtml(DDG_HTML);
    expect(results).toHaveLength(2);
    expect(results[0]).toEqual({
      title: 'L\'homme volant : Fred Fugen, une légende',
      url: 'https://www.franceinfo.fr/sports/fred-fugen.html',
      snippet: 'C\'est l\'un des pionniers de la chute libre : l\'homme volant a survolé les pyramides.',
    });
    expect(results[1].url).toBe('https://www.lemonde.fr/article.html');
    expect(results[1].snippet).toBe('Jetman Dubaï & wingsuit.');
  });

  it('ignore les liens qui ne sont pas http(s) et respecte le maximum', () => {
    expect(parseDuckDuckGoHtml(DDG_HTML).some((r) => r.url.startsWith('javascript'))).toBe(false);
    expect(parseDuckDuckGoHtml(DDG_HTML, 1)).toHaveLength(1);
    expect(parseDuckDuckGoHtml('<html>rien</html>')).toEqual([]);
  });

  it('décode les entités et déroule les redirections', () => {
    expect(decodeHtmlEntities('a&amp;b &#233; &#x41; &quot;x&quot; &inconnue;')).toBe('a&b é A "x" &inconnue;');
    expect(unwrapDuckDuckGoUrl('//duckduckgo.com/l/?uddg=https%3A%2F%2Fa.fr%2Fb%3Fc%3D1&rut=z')).toBe('https://a.fr/b?c=1');
    expect(unwrapDuckDuckGoUrl('//exemple.fr/x')).toBe('https://exemple.fr/x');
  });
});

describe('lecture de SearXNG', () => {
  it('lit le JSON et écarte les adresses non http(s)', () => {
    const text = JSON.stringify({
      results: [
        { title: 'Dragon', url: 'https://fr.wikipedia.org/wiki/Dragon', content: 'Créature <b>légendaire</b>.' },
        { title: 'Piège', url: 'ftp://x', content: 'non' },
        { title: '', url: 'https://sans-titre.fr', content: '' },
      ],
    });
    const results = parseSearxngJson(text);
    expect(results).toEqual([
      { title: 'Dragon', url: 'https://fr.wikipedia.org/wiki/Dragon', snippet: 'Créature légendaire.' },
      { title: 'https://sans-titre.fr', url: 'https://sans-titre.fr', snippet: '' },
    ]);
  });

  it('explique comment activer le JSON quand la réponse est une page HTML', () => {
    expect(() => parseSearxngJson('<html></html>')).toThrow(/search\.formats/);
  });
});

describe('garde réseau SearXNG', () => {
  it('accepte le réseau local en http et tout https', () => {
    expect(normalizeSearxngUrl('http://192.168.1.26:8080/')).toBe('http://192.168.1.26:8080');
    expect(normalizeSearxngUrl('https://searx.exemple.org')).toBe('https://searx.exemple.org');
  });

  it('refuse http vers Internet, les identifiants et les URL invalides', () => {
    expect(() => normalizeSearxngUrl('http://searx.exemple.org')).toThrow(/non chiffrée/);
    expect(() => normalizeSearxngUrl('https://user:mdp@searx.exemple.org')).toThrow(/identifiants/);
    expect(() => normalizeSearxngUrl('pas une url')).toThrow(/invalide/);
  });
});

describe('runWebSearch', () => {
  const okHttp = (text: string, seen: { url?: string; method?: string; body?: string }[] = []): EllieHttp => ({
    request: async (input) => {
      seen.push({ url: input.url, method: input.method, body: input.body });
      return { ok: true, status: 200, text };
    },
  });

  it('est désactivée par défaut', async () => {
    expect(isWebSearchEnabled({})).toBe(false);
    expect(isWebSearchEnabled({ webSearch: 'searxng' })).toBe(false);
    expect(isWebSearchEnabled({ webSearch: 'searxng', searxngUrl: 'http://192.168.1.2:8080' })).toBe(true);
    await expect(runWebSearch({ settings: {}, query: 'x', http: okHttp('') })).rejects.toThrow(/pas activée/);
  });

  it('interroge DuckDuckGo en https (POST) et rend les résultats', async () => {
    const seen: { url?: string; method?: string; body?: string }[] = [];
    const results = await runWebSearch({ settings: { webSearch: 'duckduckgo' }, query: 'homme volant', http: okHttp(DDG_HTML, seen) });
    expect(results).toHaveLength(2);
    expect(seen[0]).toMatchObject({ url: 'https://html.duckduckgo.com/html/', method: 'POST' });
    expect(seen[0].body).toContain('q=homme%20volant');
  });

  it('interroge SearXNG avec format=json', async () => {
    const seen: { url?: string; method?: string }[] = [];
    await runWebSearch({
      settings: { webSearch: 'searxng', searxngUrl: 'http://192.168.1.26:8080' },
      query: 'dragon',
      http: okHttp('{"results":[]}', seen),
    });
    expect(seen[0].url).toBe('http://192.168.1.26:8080/search?q=dragon&format=json&language=fr');
    expect(seen[0].method).toBe('GET');
  });

  it('ne contacte jamais un SearXNG http hors réseau local', async () => {
    const seen: unknown[] = [];
    await expect(
      runWebSearch({ settings: { webSearch: 'searxng', searxngUrl: 'http://searx.exemple.org' }, query: 'x', http: okHttp('{}', seen as never[]) }),
    ).rejects.toThrow(/non chiffrée/);
    expect(seen).toHaveLength(0);
  });

  it('signale un refus du service et une page de vérification', async () => {
    const refused: EllieHttp = { request: async () => ({ ok: false, status: 429, text: '' }) };
    await expect(runWebSearch({ settings: { webSearch: 'duckduckgo' }, query: 'x', http: refused })).rejects.toThrow(/refusé la recherche/);
    await expect(
      runWebSearch({ settings: { webSearch: 'duckduckgo' }, query: 'x', http: okHttp('<html>anomaly-modal</html>') }),
    ).rejects.toThrow(/vérification/);
  });

  it('formate le résultat pour le modèle', () => {
    expect(formatWebResults([], 'DuckDuckGo')).toMatch(/Aucun résultat web/);
    const text = formatWebResults([{ title: 'T', url: 'https://a.fr', snippet: 'S' }], 'DuckDuckGo');
    expect(text).toContain('1. T');
    expect(text).toContain('https://a.fr');
  });
});
