import { describe, expect, test } from 'vitest';

import { fingerprint, refreshRendus, renduAfter, serializeRendu } from './rendu';
import { registerSmartBlockType } from './smartBlocks';

const F = '```';
registerSmartBlockType<string>({
  type: 'test-titres', label: 'Test', placement: 'anywhere',
  parse: (c) => c, serialize: (v) => v,
  render: (_v, ctx) => [...ctx.body.matchAll(/^## (.+)$/gm)].map((m) => '- ' + m[1]).join('\n'),
});
const block = F + '123-test-titres\nx\n' + F + '\n';
const ctx = (body: string) => ({ relPath: 'n.md', body });

describe('rendu sous les blocs', () => {
  test('empreinte stable et normalisée', () => {
    expect(fingerprint('a\r\nb ')).toBe(fingerprint('a\nb'));
    expect(fingerprint('a')).not.toBe(fingerprint('b'));
  });
  test('création puis mise à jour, rien si inchangé', () => {
    const t = '## Un\n' + block + '## Deux\n';
    const a = refreshRendus(t, ctx(t)).text!;
    expect(a).toContain('<!-- 123-rendu:debut -->\n- Un\n- Deux\n<!-- 123-rendu:fin empreinte=');
    expect(refreshRendus(a, ctx(a)).text).toBeNull();
    const b = a.replace('## Deux', '## Trois');
    expect(refreshRendus(b, ctx(b)).text).toContain('- Un\n- Trois');
  });
  test('retouche manuelle : signalée, pas écrasée ; Remplacer ou Garder', () => {
    const t = '## Un\n' + block;
    const a = refreshRendus(t, ctx(t)).text!;
    const edited = a.replace('- Un', '- Un (à revoir)');
    const r = refreshRendus(edited + '## Deux\n', ctx(edited + '## Deux\n'));
    expect(r.text).toBeNull();
    expect(r.reports).toEqual([{ type: 'test-titres', blockStart: 6, state: 'edited' }]);
    const kept = refreshRendus(edited, ctx(edited), { keep: new Set([6]) }).text!;
    expect(kept).toContain('- Un (à revoir)');
    expect(kept).toContain('fin fige empreinte=');
    expect(refreshRendus(kept, ctx(kept)).reports[0].state).toBe('frozen');
    const forced = refreshRendus(kept + '## Deux\n', ctx(kept + '## Deux\n'), { force: 'all' }).text!;
    expect(forced).toContain('- Un\n- Deux');
    expect(forced).not.toContain('fige');
  });
  test('lecture du rendu', () => {
    const t = block + '\n' + serializeRendu('- A');
    const r = renduAfter(t, block.length)!;
    expect(r.body).toBe('- A');
    expect(r.end).toBe(t.length);
  });
});
