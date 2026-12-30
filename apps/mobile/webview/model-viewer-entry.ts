// Bundle de l'aperçu 3D, embarqué pour la WebView Android et chargé
// paresseusement sur le web. Construit par scripts/build-model-viewer.mjs.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { parseDxf } from '../lib/models/dxfPreview';

type LoadMessage = {
  type: 'load';
  format: string;
  path: string;
  base64: string;
  resources: Record<string, string>;
  thumbnail?: boolean;
};

const host = document.getElementById('root') as HTMLDivElement;
const status = document.createElement('div');
status.id = 'status';
host.appendChild(status);

function post(message: unknown) {
  const data = JSON.stringify(message);
  const rn = (window as unknown as { ReactNativeWebView?: { postMessage: (s: string) => void } }).ReactNativeWebView;
  if (rn) rn.postMessage(data);
  else if (window.parent && window.parent !== window) window.parent.postMessage(data, '*');
}

function setStatus(text: string) {
  status.textContent = text;
  status.style.display = text ? 'block' : 'none';
}

function bytesOf(b64: string): Uint8Array {
  const comma = b64.indexOf(',');
  if (b64.startsWith('data:') && comma >= 0) b64 = b64.slice(comma + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function textOf(b64: string): string {
  return new TextDecoder('utf-8').decode(bytesOf(b64));
}

function dirOf(rel: string): string {
  const i = rel.lastIndexOf('/');
  return i >= 0 ? rel.slice(0, i) : '';
}

function resolveRef(modelPath: string, ref: string): string | null {
  let clean = ref.trim().replace(/\\/g, '/');
  try { clean = decodeURIComponent(clean); } catch { /* brut */ }
  clean = clean.split('?')[0].split('#')[0];
  if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean)) return null;
  const base = dirOf(modelPath);
  const parts = (base ? base.split('/') : []).concat(clean.replace(/^\/+/, '').split('/'));
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') { if (!out.length) return null; out.pop(); continue; }
    out.push(part);
  }
  return out.join('/');
}

const EMPTY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let renderer: THREE.WebGLRenderer | null = null;
let frame = 0;

function disposeRenderer() {
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  if (renderer) {
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
    renderer = null;
  }
  host.querySelectorAll('canvas').forEach((c) => c.remove());
}

function fitCamera(camera: THREE.PerspectiveCamera, object: THREE.Object3D, controls: OrbitControls) {
  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const dist = maxDim * 1.8;
  camera.position.set(center.x + dist, center.y + dist * 0.7, center.z + dist);
  camera.near = Math.max(dist / 100, 0.001);
  camera.far = dist * 100;
  camera.updateProjectionMatrix();
  controls.target.copy(center);
  controls.update();
}

function showObject(object: THREE.Object3D, thumbnail: boolean, note: string) {
  disposeRenderer();
  const width = Math.max(host.clientWidth, 64);
  const height = Math.max(host.clientHeight, 64);
  renderer = new THREE.WebGLRenderer({ antialias: !thumbnail, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(thumbnail ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height);
  host.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf4f1ea);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x666666, 1.1));
  const dir = new THREE.DirectionalLight(0xffffff, 1.2);
  dir.position.set(3, 5, 4);
  scene.add(dir);
  scene.add(object);
  const camera = new THREE.PerspectiveCamera(45, width / height, 0.01, 1000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.enabled = !thumbnail;
  fitCamera(camera, object, controls);
  const tick = () => {
    frame = requestAnimationFrame(tick);
    controls.update();
    renderer?.render(scene, camera);
  };
  tick();
  renderer.render(scene, camera);
  const thumb = renderer.domElement.toDataURL('image/png');
  setStatus(note);
  post({ type: 'loaded', thumb, note });
}

function drawDxf(text: string, thumbnail: boolean) {
  disposeRenderer();
  const drawing = parseDxf(text);
  const canvas = document.createElement('canvas');
  const width = Math.max(host.clientWidth, 64);
  const height = Math.max(host.clientHeight, 64);
  canvas.width = width;
  canvas.height = height;
  host.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D indisponible.');
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const line of drawing.polylines) for (const p of line) {
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
  }
  if (!Number.isFinite(minX)) {
    minX = 0; minY = 0; maxX = 1; maxY = 1;
  }
  let scale = Math.min(width / Math.max(maxX - minX, 1e-6), height / Math.max(maxY - minY, 1e-6)) * 0.86;
  let ox = 0;
  let oy = 0;
  const paint = () => {
    ctx.fillStyle = '#f4f1ea';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = '#2c3a4a';
    ctx.lineWidth = 1.4;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    for (const line of drawing.polylines) {
      ctx.beginPath();
      line.forEach((p, idx) => {
        const x = width / 2 + (p.x - cx) * scale + ox;
        const y = height / 2 - (p.y - cy) * scale + oy;
        if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }
  };
  paint();
  if (!thumbnail) {
    let drag: { x: number; y: number } | null = null;
    canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      ox += e.clientX - drag.x;
      oy += e.clientY - drag.y;
      drag = { x: e.clientX, y: e.clientY };
      paint();
    });
    canvas.addEventListener('pointerup', () => { drag = null; });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      scale *= e.deltaY < 0 ? 1.1 : 0.9;
      paint();
    }, { passive: false });
  }
  const note = drawing.polylines.length === 0
    ? 'Aucune entité 2D lisible dans ce DXF' + (drawing.unsupported.length ? ' (' + drawing.unsupported.join(', ') + ')' : '') + '.'
    : drawing.unsupported.length
      ? 'Aperçu 2D. Entités non dessinées : ' + drawing.unsupported.join(', ') + '.'
      : 'Aperçu 2D — glisser pour déplacer, molette pour zoomer.';
  const thumb = canvas.toDataURL('image/png');
  setStatus(thumbnail ? '' : note);
  post({ type: 'loaded', thumb, note });
}

async function load(msg: LoadMessage) {
  setStatus('Chargement…');
  const format = msg.format;
  const resources = msg.resources || {};
  const missing: string[] = [];
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    if (url.startsWith('data:') || url.startsWith('blob:')) return url;
    const resolved = resolveRef(msg.path, url.replace(/^vault:\/\/?/, '')) ?? resolveRef(msg.path, url);
    const key = resolved && resources[resolved] ? resolved : Object.keys(resources).find((k) => k.toLowerCase().endsWith('/' + url.split('/').pop()?.toLowerCase()) || k.toLowerCase() === url.split('/').pop()?.toLowerCase());
    if (key && resources[key]) return resources[key];
    if (/\.(png|jpe?g|webp|bmp|gif|tga)$/i.test(url)) {
      missing.push(url);
      return EMPTY_PNG;
    }
    return url;
  });

  try {
    if (format === 'dxf') {
      drawDxf(textOf(msg.base64), Boolean(msg.thumbnail));
      return;
    }
    let object: THREE.Object3D;
    if (format === 'glb' || format === 'gltf') {
      const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
      const loader = new GLTFLoader(manager);
      const data = format === 'glb' ? bytesOf(msg.base64).buffer : textOf(msg.base64);
      const gltf = await loader.parseAsync(data as ArrayBuffer | string, 'vault://' + dirOf(msg.path) + '/');
      object = gltf.scene;
    } else if (format === 'obj') {
      const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
      const { MTLLoader } = await import('three/examples/jsm/loaders/MTLLoader.js');
      const loader = new OBJLoader(manager);
      const text = textOf(msg.base64);
      const mtlName = /^mtllib\s+(.+)$/m.exec(text)?.[1]?.trim().split(/\s+/)[0];
      if (mtlName) {
        const mtlPath = resolveRef(msg.path, mtlName);
        const mtlB64 = mtlPath ? resources[mtlPath] : undefined;
        if (mtlB64) {
          const mtl = new MTLLoader(manager);
          mtl.setResourcePath('vault://' + dirOf(msg.path) + '/');
          loader.setMaterials(mtl.parse(textOf(mtlB64), 'vault://' + dirOf(msg.path) + '/'));
        } else missing.push(mtlName);
      }
      object = loader.parse(text);
    } else if (format === 'stl') {
      const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
      const geometry = new STLLoader(manager).parse(bytesOf(msg.base64).buffer);
      geometry.computeVertexNormals();
      object = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x8aa0b8, metalness: 0.1, roughness: 0.7 }));
    } else if (format === 'fbx') {
      const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
      object = new FBXLoader(manager).parse(bytesOf(msg.base64).buffer, 'vault://' + dirOf(msg.path) + '/');
    } else if (format === 'dae') {
      const { ColladaLoader } = await import('three/examples/jsm/loaders/ColladaLoader.js');
      const collada = new ColladaLoader(manager).parse(textOf(msg.base64), 'vault://' + dirOf(msg.path) + '/');
      if (!collada?.scene) throw new Error('Fichier Collada illisible.');
      object = collada.scene;
    } else {
      throw new Error('Format non pris en charge : ' + format);
    }
    const note = missing.length
      ? 'Aperçu affiché sans certaines textures (' + missing.slice(0, 3).join(', ') + ').'
      : 'Glisser pour tourner, molette ou pincer pour zoomer.';
    showObject(object, Boolean(msg.thumbnail), note);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setStatus('Impossible d’afficher ce fichier : ' + message);
    post({ type: 'error', message });
  }
}

window.addEventListener('message', (event) => {
  const data = typeof event.data === 'string' ? safeParse(event.data) : event.data;
  if (data && data.type === 'load') void load(data as LoadMessage);
});
document.addEventListener('message', (event) => {
  const data = safeParse((event as MessageEvent).data);
  if (data && data.type === 'load') void load(data as LoadMessage);
});

function safeParse(raw: unknown): { type?: string } | null {
  if (typeof raw !== 'string') return null;
  try { return JSON.parse(raw) as { type?: string }; } catch { return null; }
}

(window as unknown as { __loadModel?: (msg: LoadMessage) => void }).__loadModel = (msg) => { void load(msg); };
post({ type: 'ready' });
