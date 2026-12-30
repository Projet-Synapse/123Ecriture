import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { loadModelPayload } from '../../lib/models/modelLoad';

type Props = {
  relPath: string;
  thumbnail?: boolean;
  onThumb?: (dataUrl: string) => void;
};

export function ModelViewer({ relPath, thumbnail, onThumb }: Props) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const readyRef = useRef(false);
  const pendingRef = useRef<unknown>(null);

  useEffect(() => {
    let cancelled = false;
    readyRef.current = false;
    const onMessage = (event: MessageEvent) => {
      let data: { type?: string; thumb?: string; note?: string; message?: string } | null = null;
      try {
        data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }
      if (!data) return;
      if (data.type === 'ready') {
        readyRef.current = true;
        if (pendingRef.current) frameRef.current?.contentWindow?.postMessage(pendingRef.current, '*');
      } else if (data.type === 'loaded') {
        if (data.thumb && onThumb) onThumb(data.thumb);
      } else if (data.type === 'error') {
        setError(data.message || 'Aperçu impossible.');
      }
    };
    window.addEventListener('message', onMessage);
    void (async () => {
      try {
        const payload = await loadModelPayload(relPath, Platform.OS);
        if (cancelled) return;
        const message = { type: 'load', ...payload, thumbnail: Boolean(thumbnail) };
        pendingRef.current = message;
        if (readyRef.current) frameRef.current?.contentWindow?.postMessage(message, '*');
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
      window.removeEventListener('message', onMessage);
    };
  }, [relPath, thumbnail, onThumb]);

  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void import('../generated/modelViewerBundle').then((mod) => {
      if (alive) setHtml(mod.MODEL_VIEWER_BUNDLE);
    });
    return () => {
      alive = false;
    };
  }, []);

  if (error) {
    return (
      <View style={[styles.box, thumbnail ? styles.thumb : null]}>
        <Text style={styles.error}>{error}</Text>
      </View>
    );
  }
  return (
    <View style={[styles.box, thumbnail ? styles.thumb : null]}>
      {html ? (
        <iframe
          ref={frameRef}
          title={thumbnail ? 'Vignette 3D' : 'Aperçu 3D'}
          srcDoc={html}
          style={{ border: 'none', width: '100%', height: '100%', background: '#f4f1ea' }}
        />
      ) : (
        <Text style={styles.note}>Chargement de l’aperçu…</Text>
      )}
      
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flex: 1, minHeight: 240, backgroundColor: '#f4f1ea' },
  thumb: { minHeight: 36, height: '100%', width: '100%', flex: 1 },
  error: { color: '#8a2b2b', padding: 12, fontSize: 13 },
  note: { color: '#556', padding: 12 },
  caption: { position: 'absolute', left: 8, bottom: 8, fontSize: 11, color: '#334' },
});
