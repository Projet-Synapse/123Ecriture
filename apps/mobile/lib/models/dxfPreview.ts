// ✒️ 123ECRITURE — lib/models/dxfPreview.ts — aperçu 2D d'un DXF (pur)
//
// three.js ne fournit plus de DXFLoader. On lit les entités 2D courantes
// (LINE, LWPOLYLINE, POLYLINE, CIRCLE, ARC) et on produit des polylignes.

export type DxfPoint = { x: number; y: number };
export type DxfPolyline = DxfPoint[];

export type DxfDrawing = {
  polylines: DxfPolyline[];
  unsupported: string[];
};

type Pair = { code: number; value: string };

function pairsOf(text: string): Pair[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const pairs: Pair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    if (!Number.isFinite(code)) continue;
    pairs.push({ code, value: lines[i + 1].trim() });
  }
  return pairs;
}

function arcPoints(cx: number, cy: number, r: number, startDeg: number, endDeg: number): DxfPolyline {
  let start = (startDeg * Math.PI) / 180;
  let end = (endDeg * Math.PI) / 180;
  if (end <= start) end += Math.PI * 2;
  const steps = Math.max(8, Math.ceil(((end - start) / (Math.PI * 2)) * 48));
  const pts: DxfPolyline = [];
  for (let i = 0; i <= steps; i++) {
    const a = start + ((end - start) * i) / steps;
    pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  return pts;
}

export function parseDxf(text: string): DxfDrawing {
  const pairs = pairsOf(text);
  const polylines: DxfPolyline[] = [];
  const unsupported = new Set<string>();
  let inEntities = false;
  let i = 0;
  while (i < pairs.length) {
    const p = pairs[i];
    if (p.code === 0 && p.value === 'SECTION' && pairs[i + 1]?.code === 2 && pairs[i + 1].value === 'ENTITIES') {
      inEntities = true;
      i += 2;
      continue;
    }
    if (p.code === 0 && p.value === 'ENDSEC') {
      inEntities = false;
      i += 1;
      continue;
    }
    if (!inEntities || p.code !== 0) {
      i += 1;
      continue;
    }
    const type = p.value;
    const fields: Pair[] = [];
    i += 1;
    while (i < pairs.length && pairs[i].code !== 0) {
      fields.push(pairs[i]);
      i += 1;
    }
    const num = (code: number, fallback = 0) => {
      const f = fields.find((x) => x.code === code);
      const n = f ? Number(f.value) : fallback;
      return Number.isFinite(n) ? n : fallback;
    };
    const nums = (code: number) => fields.filter((x) => x.code === code).map((x) => Number(x.value));

    if (type === 'LINE') {
      polylines.push([
        { x: num(10), y: num(20) },
        { x: num(11), y: num(21) },
      ]);
    } else if (type === 'LWPOLYLINE') {
      const xs = nums(10);
      const ys = nums(20);
      const pts: DxfPolyline = [];
      for (let k = 0; k < Math.min(xs.length, ys.length); k++) pts.push({ x: xs[k], y: ys[k] });
      const closed = (num(70) & 1) === 1;
      if (closed && pts.length > 1) pts.push({ ...pts[0] });
      if (pts.length > 1) polylines.push(pts);
    } else if (type === 'CIRCLE') {
      polylines.push(arcPoints(num(10), num(20), Math.abs(num(40)), 0, 360));
    } else if (type === 'ARC') {
      polylines.push(arcPoints(num(10), num(20), Math.abs(num(40)), num(50), num(51)));
    } else if (type === 'POLYLINE') {
      const pts: DxfPolyline = [];
      const closed = (num(70) & 1) === 1;
      while (i < pairs.length && !(pairs[i].code === 0 && pairs[i].value === 'SEQEND')) {
        if (pairs[i].code === 0 && pairs[i].value === 'VERTEX') {
          let x = 0;
          let y = 0;
          i += 1;
          while (i < pairs.length && pairs[i].code !== 0) {
            if (pairs[i].code === 10) x = Number(pairs[i].value) || 0;
            if (pairs[i].code === 20) y = Number(pairs[i].value) || 0;
            i += 1;
          }
          pts.push({ x, y });
          continue;
        }
        i += 1;
      }
      if (closed && pts.length > 1) pts.push({ ...pts[0] });
      if (pts.length > 1) polylines.push(pts);
    } else if (type !== 'SEQEND' && type !== 'VERTEX') {
      unsupported.add(type);
    }
  }
  return { polylines, unsupported: [...unsupported] };
}
