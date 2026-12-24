import { describe, expect, it, beforeEach } from 'vitest';
import { deflateRawSync, deflateSync } from 'node:zlib';

import {
  extractExternalFile,
  extractDocxText,
  extractPdfText,
  inflateRaw,
  inflateZlib,
} from './aiFileExtract';
import {
  saveAiExternalFile,
  loadAiExternalFile,
  deleteAiExternalFile,
  setAiFileStorageBackendForTests,
  type AiStoredExternalFile,
} from './aiFileStorage';
import {
  addAiAttachment,
  removeAiAttachment,
  resolveAttachments,
  type AiAttachmentRef,
} from './aiAttachments';
import { parseAiConversations, serializeAiConversations, type AiConversation } from './aiStore';
import { parseAiDrafts, serializeAiDrafts, type AiDraft } from './aiDrafts';
import { applyAiTurnResult } from './aiRuntime';
import { aiChatRequestBody, streamAiChat, type AiHttp } from './aiClient';
import type { AiChatSettings } from './aiSettings';
import { DEFAULT_AI_GATEWAY } from './aiPolicy';

function makeZip(entries: { name: string; data: Uint8Array; deflate?: boolean }[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = new TextEncoder().encode(entry.name);
    const comp = entry.deflate ? new Uint8Array(deflateRawSync(entry.data)) : entry.data;
    const method = entry.deflate ? 8 : 0;

    const local = new Uint8Array(30 + nameBytes.length + comp.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, method, true);
    lv.setUint32(18, comp.length, true);
    lv.setUint32(22, entry.data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(comp, 30 + nameBytes.length);
    localParts.push(local);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, method, true);
    cv.setUint32(20, comp.length, true);
    cv.setUint32(24, entry.data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    cdParts.push(cd);

    offset += local.length;
  }

  const cdSize = cdParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const total = offset + cdSize + eocd.length;
  const out = new Uint8Array(total);
  let p = 0;
  for (const part of [...localParts, ...cdParts, eocd]) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

function makeSimplePdf(streamContent: string, compress: boolean): Uint8Array {
  const raw = new TextEncoder().encode(streamContent);
  const data = compress ? new Uint8Array(deflateSync(raw)) : raw;
  const header = new TextEncoder().encode(
    '%PDF-1.4\n1 0 obj\n<< /Length ' + data.length + (compress ? ' /Filter /FlateDecode' : '') + ' >>\nstream\n',
  );
  const footer = new TextEncoder().encode('\nendstream\nendobj\n%%EOF\n');
  const out = new Uint8Array(header.length + data.length + footer.length);
  out.set(header, 0);
  out.set(data, header.length);
  out.set(footer, header.length + data.length);
  return out;
}

describe('aiFileExtract', () => {
  it('décompresse deflate brut et zlib', () => {
    const src = new TextEncoder().encode('Bonjour Marianne ! '.repeat(40));
    expect(new TextDecoder().decode(inflateRaw(new Uint8Array(deflateRawSync(src))))).toBe(new TextDecoder().decode(src));
    expect(new TextDecoder().decode(inflateZlib(new Uint8Array(deflateSync(src))))).toBe(new TextDecoder().decode(src));
  });

  it('extrait une image en data URL', () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const res = extractExternalFile({ name: 'capture.png', mimeType: 'image/png', bytes });
    expect(res.ok).toBe(true);
    if (res.ok && res.kind === 'image') {
      expect(res.mimeType).toBe('image/png');
      expect(res.dataUrl).toMatch(/^data:image\/png;base64,/);
    }
  });

  it('extrait les fichiers .md et .mdx', () => {
    const bytes = new TextEncoder().encode('# Titre\n\nContenu MDX.');
    const res = extractExternalFile({ name: 'chapitre.mdx', bytes });
    expect(res.ok).toBe(true);
    if (res.ok && res.kind === 'file') {
      expect(res.extractedText).toContain('Contenu MDX.');
      expect(res.truncated).toBe(false);
    }
  });

  it('extrait le texte d’un vrai fichier .docx compressé (Deflate)', () => {
    const xml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      '<w:p><w:r><w:t>Premier paragraphe &amp; suite</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>Deuxième ligne</w:t></w:r></w:p>' +
      '</w:body></w:document>';
    const docx = makeZip([{ name: 'word/document.xml', data: new TextEncoder().encode(xml), deflate: true }]);
    const res = extractDocxText(docx);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.text).toBe('Premier paragraphe & suite\nDeuxième ligne');
    }
  });

  it('renvoie une erreur claire pour un .docx corrompu', () => {
    const res = extractExternalFile({ name: 'casse.docx', bytes: new Uint8Array([1, 2, 3, 4]) });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/Word|docx/i);
  });

  it('extrait le texte d’un PDF (non compressé et FlateDecode)', () => {
    const pdfPlain = makeSimplePdf('BT /F1 12 Tf (Bonjour monde) Tj T* [(Suite ) -200 (du texte)] TJ ET', false);
    const r1 = extractPdfText(pdfPlain);
    expect(r1.ok).toBe(true);
    if (r1.ok) expect(r1.text).toContain('Bonjour monde');

    const pdfZip = makeSimplePdf('BT /F1 12 Tf (PDF compresse) Tj ET', true);
    const r2 = extractPdfText(pdfZip);
    expect(r2.ok).toBe(true);
    if (r2.ok) expect(r2.text).toContain('PDF compresse');
  });

  it('signale clairement un PDF protégé ou scanné sans texte', () => {
    const encrypted = new TextEncoder().encode('%PDF-1.4\n1 0 obj << /Encrypt 2 0 R >> endobj\n%%EOF');
    const r1 = extractPdfText(encrypted);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.error).toMatch(/mot de passe/i);

    const scanned = new TextEncoder().encode('%PDF-1.4\n1 0 obj << /Subtype /Image >> stream\nXYZ\nendstream endobj\n%%EOF');
    const r2 = extractPdfText(scanned);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.error).toMatch(/texte extractible|scann/i);
  });

  it('signale un format non pris en charge', () => {
    const res = extractExternalFile({ name: 'archive.exe', bytes: new Uint8Array([0x4d, 0x5a]) });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/Format non pris en charge/i);
  });
});

describe('aiFileStorage + aiAttachments + aiStore + aiRuntime + aiClient', () => {
  const mem = new Map<string, AiStoredExternalFile>();

  beforeEach(() => {
    mem.clear();
    setAiFileStorageBackendForTests({
      put: async (item) => { mem.set(item.id, item); },
      get: async (id) => mem.get(id) ?? null,
      remove: async (id) => { mem.delete(id); },
    });
  });

  it('stocke en privé, résout notes + fichiers + images, et préserve les références sans base64 dans aiStore/aiDrafts/aiRuntime', async () => {
    await saveAiExternalFile({
      id: 'att_img1',
      kind: 'image',
      name: 'capture.png',
      mimeType: 'image/png',
      size: 120,
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    });
    await saveAiExternalFile({
      id: 'att_pdf1',
      kind: 'file',
      name: 'dossier.pdf',
      mimeType: 'application/pdf',
      size: 400,
      extractedText: 'Texte extrait du PDF.',
    });

    const refs: AiAttachmentRef[] = [
      { relPath: 'Notes/Chapitre.md', name: 'Chapitre' },
      { kind: 'image', id: 'att_img1', name: 'capture.png', mimeType: 'image/png', size: 120 },
      { kind: 'file', id: 'att_pdf1', name: 'dossier.pdf', mimeType: 'application/pdf', size: 400 },
    ];

    const added = addAiAttachment(addAiAttachment([], refs[0]), refs[1]);
    expect(added).toHaveLength(2);
    expect(removeAiAttachment(added, 'att_img1')).toHaveLength(1);

    const resolved = await resolveAttachments({
      gateway: { ...DEFAULT_AI_GATEWAY, enabled: true },
      locked: [],
      refs,
      readFile: async () => 'Contenu note coffre.',
      readExternalFile: loadAiExternalFile,
    });

    expect(resolved.images).toHaveLength(1);
    expect(resolved.images[0].base64).toBe('iVBORw0KGgo=');
    expect(resolved.promptBlock).toContain('Contenu note coffre.');
    expect(resolved.promptBlock).toContain('Texte extrait du PDF.');
    expect(resolved.attached).toHaveLength(3);

    const conv: AiConversation = {
      id: 'c1',
      title: 'Test',
      createdAt: '2026-12-24T22:00:00Z',
      updatedAt: '2026-12-24T22:00:00Z',
      messages: [{ id: 'm1', role: 'user', content: 'Regarde', at: '2026-12-24T22:00:00Z', attachments: refs }],
    };
    const json = serializeAiConversations([conv]);
    expect(json).not.toContain('iVBORw0KGgo=');
    const parsed = parseAiConversations(json);
    expect(parsed[0].messages[0].attachments).toHaveLength(3);

    const draft: AiDraft = { conversationId: 'c1', text: 'abc', attachments: refs, updatedAt: '2026-12-24T22:00:00Z' };
    const parsedDrafts = parseAiDrafts(serializeAiDrafts([draft]));
    expect(parsedDrafts[0].attachments).toHaveLength(3);

    const after = applyAiTurnResult(
      conv,
      {
        content: 'OK',
        messages: [],
        attachmentWarnings: [],
        attached: refs,
        deniedAttachments: [],
        notices: [],
      },
      false,
      null,
    );
    expect(after.messages[0].attachments).toHaveLength(3);

    await deleteAiExternalFile('att_img1');
    expect(await loadAiExternalFile('att_img1')).toBeNull();
  });

  it('formate image_url pour OpenAI et images[] pour Ollama, et signale clairement un refus de vision', async () => {
    const img = { mimeType: 'image/png', base64: 'AAAA', dataUrl: 'data:image/png;base64,AAAA' };
    const openaiSettings: AiChatSettings = {
      provider: 'openai',
      baseUrl: 'http://localhost:8080',
      model: 'murphy',
      name: 'Murphy',
      systemPrompt: '',
      includeCurrentNote: false,
    };
    const ollamaSettings: AiChatSettings = { ...openaiSettings, provider: 'ollama' };

    const openaiBody = aiChatRequestBody(openaiSettings, [{ role: 'user', content: 'Décris', images: [img] }]);
    const openaiMsg = (openaiBody.messages as { content: unknown }[])[0];
    expect(Array.isArray(openaiMsg.content)).toBe(true);
    expect(openaiMsg.content).toEqual([
      { type: 'text', text: 'Décris' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
    ]);

    const ollamaBody = aiChatRequestBody(ollamaSettings, [{ role: 'user', content: 'Décris', images: [img] }]);
    const ollamaMsg = (ollamaBody.messages as { images?: string[] }[])[0];
    expect(ollamaMsg.images).toEqual(['AAAA']);

    const http: AiHttp = {
      request: async () => ({
        ok: false,
        status: 400,
        text: JSON.stringify({ error: { message: 'This model does not support images' } }),
      }),
    };
    await expect(
      streamAiChat(openaiSettings, [{ role: 'user', content: 'Décris', images: [img] }], { http }),
    ).rejects.toThrow(/ne prend pas en charge les images/i);
  });
});
