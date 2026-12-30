import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { loadModelPayload } from '../../lib/models/modelLoad';

type Props = {
  relPath: string;
  thumbnail?: boolean;
  onThumb?: (dataUrl: string) => void;
};

export function ModelViewer({ relPath, thumbnail, onThumb }: Props) {
  const webRef = useRef<WebView>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<string | null>(null);
  const ready = useRef(false);

  useEffect(() => {
    let alive = true;
    void import('../generated/modelViewerBundle').then((mod) => {
      if (alive) setHtml(mod.MODEL_VIEWER_BUNDLE);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    ready.current = false;
    void loadModelPayload(relPath, Platform.OS)
      .then((payload) => {
        if (cancelled) return;
        pending.current = JSON.stringify({ type: 'load', ...payload, thumbnail: Boolean(thumbnail) });
        if (ready.current && pending.current) {
          webRef.current?.injectJavaScript('window.__loadModel(' + pending.current + '); true;');
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [relPath, thumbnail]);

  const onMessage = (event: WebViewMessageEvent) => {
    try {
      const data = JSON.parse(event.nativeEvent.data) as { type?: string; thumb?: string; message?: string };
      if (data.type === 'ready') {
        ready.current = true;
        if (pending.current) webRef.current?.injectJavaScript('window.__loadModel(' + pending.current + '); true;');
      } else if (data.type === 'loaded' && data.thumb && onThumb) {
        onThumb(data.thumb);
      } else if (data.type === 'error') {
        setError(data.message || 'Aperçu impossible.');
      }
    } catch {
      // message inconnu
    }
  };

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
        <WebView
          ref={webRef}
          originWhitelist={['*']}
          source={{ html }}
          onMessage={onMessage}
          javaScriptEnabled
          style={styles.web}
          androidLayerType="hardware"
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
  web: { flex: 1, backgroundColor: '#f4f1ea' },
  error: { color: '#8a2b2b', padding: 12, fontSize: 13 },
  note: { color: '#556', padding: 12 },
});
