import { BUNDLED_RELEASE_NOTES } from './bundledNotes';

export type ReleaseNoteSection = { heading: string; items: string[] };
export type ReleaseNoteEntry = { version: string; date?: string; sections: ReleaseNoteSection[] };

const RELEASES_API = 'https://api.github.com/repos/Projet-Synapse/123Ecriture/releases?per_page=20';

export function normalizeVersion(value: string): string {
  return (value ?? '').trim().replace(/^v/i, '');
}

function cleanInline(text: string): string {
  return text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').trim();
}

export function parseReleaseBody(version: string, markdown: string, date?: string): ReleaseNoteEntry {
  const sections: ReleaseNoteSection[] = [];
  let section: ReleaseNoteSection | null = null;
  const push = () => {
    if (section && section.items.length > 0) sections.push(section);
    section = null;
  };
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^##\s+123/.test(line)) continue;
    if (/^##\s+What's Changed/i.test(line) || /^\*\*Full Changelog/i.test(line)) break;
    const heading = /^#{3}\s+(.+)$/.exec(line);
    if (heading) {
      push();
      section = { heading: cleanInline(heading[1]), items: [] };
      continue;
    }
    const bullet = /^[-*]\s+(.+)$/.exec(line);
    if (bullet) {
      if (!section) section = { heading: 'Nouveautés', items: [] };
      section.items.push(cleanInline(bullet[1]));
    }
  }
  push();
  return { version: normalizeVersion(version), date, sections };
}

export function bundledReleaseNotes(): ReleaseNoteEntry[] {
  return BUNDLED_RELEASE_NOTES.map((entry) => parseReleaseBody(entry.version, entry.body, entry.date));
}

export async function loadReleaseNotes(): Promise<{ source: 'github' | 'bundled'; entries: ReleaseNoteEntry[] }> {
  const fallback = bundledReleaseNotes();
  try {
    const response = await fetch(RELEASES_API, { headers: { Accept: 'application/vnd.github+json' } });
    if (!response.ok) return { source: 'bundled', entries: fallback };
    const data = (await response.json()) as { tag_name?: string; body?: string; published_at?: string; draft?: boolean }[];
    if (!Array.isArray(data)) return { source: 'bundled', entries: fallback };
    const remote = data
      .filter((item) => !item.draft && item.tag_name && item.body)
      .map((item) => parseReleaseBody(item.tag_name ?? '', item.body ?? '', item.published_at?.slice(0, 10)));
    if (remote.length === 0) return { source: 'bundled', entries: fallback };
    const byVersion = new Map(fallback.map((entry) => [entry.version, entry]));
    for (const entry of remote) byVersion.set(entry.version, entry);
    const entries = [...byVersion.values()].sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }));
    return { source: 'github', entries };
  } catch {
    return { source: 'bundled', entries: fallback };
  }
}

export function summarizeRelease(entry: ReleaseNoteEntry | undefined, limit = 3): string[] {
  if (!entry) return [];
  return entry.sections.flatMap((section) => section.items).slice(0, limit);
}
