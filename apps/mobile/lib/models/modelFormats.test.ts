import { describe, expect, it } from 'vitest';

import { parseDxf } from './dxfPreview';
import {
  dataUrlByteLength,
  isModelFile,
  modelFormatOf,
  modelSizeLimitBytes,
  referencedResources,
  resolveModelResource,
  tooLargeMessage,
} from './modelFormats';

describe('modelFormats', () => {
  it('reconnaît les formats 3D demandés', () => {
    for (const ext of ['dae', 'fbx', 'obj', 'glb', 'gltf', 'stl', 'dxf']) {
      expect(isModelFile('Blendertree/scene.' + ext)).toBe(true);
      expect(modelFormatOf('scene.' + ext.toUpperCase())).toBe(ext);
    }
    expect(isModelFile('note.mdx')).toBe(false);
  });

  it('résout les textures relatives sans sortir du coffre', () => {
    expect(resolveModelResource('Models/hero.obj', 'tex/skin.png')).toBe('Models/tex/skin.png');
    expect(resolveModelResource('Models/hero.obj', '../shared/a.png')).toBe('shared/a.png');
    expect(resolveModelResource('hero.obj', '../secret.png')).toBeNull();
    expect(resolveModelResource('Models/hero.gltf', 'https://example.com/a.png')).toBeNull();
  });

  it('lit les références glTF et OBJ', () => {
    const gltf = Buffer.from(JSON.stringify({ buffers: [{ uri: 'hero.bin' }], images: [{ uri: 'skin.png' }] })).toString('base64');
    expect(referencedResources('gltf', gltf)).toEqual(['hero.bin', 'skin.png']);
    const obj = Buffer.from('mtllib hero.mtl\nv 0 0 0\n').toString('base64');
    expect(referencedResources('obj', obj)).toEqual(['hero.mtl']);
  });

  it('annonce clairement un fichier trop gros', () => {
    expect(modelSizeLimitBytes('android')).toBeLessThan(modelSizeLimitBytes('web'));
    expect(tooLargeMessage(20 * 1024 * 1024, 12 * 1024 * 1024)).toContain('trop volumineux');
    const data = 'data:application/octet-stream;base64,' + Buffer.from('abcd').toString('base64');
    expect(dataUrlByteLength(data)).toBe(4);
  });
});

describe('dxfPreview', () => {
  it('dessine lignes, cercles et polylignes', () => {
    const dxf = [
      '0', 'SECTION', '2', 'ENTITIES',
      '0', 'LINE', '10', '0', '20', '0', '11', '10', '21', '0',
      '0', 'CIRCLE', '10', '5', '20', '5', '40', '2',
      '0', 'LWPOLYLINE', '70', '1', '10', '0', '20', '0', '10', '1', '20', '0', '10', '1', '20', '1',
      '0', 'TEXT', '10', '0', '20', '0',
      '0', 'ENDSEC', '0', 'EOF',
    ].join('\n');
    const drawing = parseDxf(dxf);
    expect(drawing.polylines.length).toBe(3);
    expect(drawing.unsupported).toContain('TEXT');
  });
});
