// ✒️ 123ECRITURE — lib/editor/supertagHighlight.ts — #tags portant un supertag, distingués dans l'éditeur
//////////////////////////////////////////////////////////////////////////////
//
// Discret : la couleur du supertag (ou l'accent s'il n'en a pas) et un fin
// soulignement pointillé, en mode Source (marque CodeMirror sur `#tag`) et
// en Intermédiaire (la pastille de tag porte `data-tag`, voir
// mdxLivePreview.ts). Rien n'est ajouté au texte, aucun coût si le coffre
// n'a pas de supertag (extension vide).
//
// Invariants : seules les plages VISIBLES sont décorées (même discipline
// que le Live Preview) ; recréée seulement quand la liste des supertags
// (nom + couleur) change, pas à la frappe.
//
//////////////////////////////////////////////////////////////////////////////

import { RangeSetBuilder, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';

export type SupertagStyle = { name: string; color?: string };

const BODY_TAG = /(^|\s)#([\p{L}\p{N}_\-/]+)/gu;

// Nom utilisable dans un sélecteur d'attribut CSS entre guillemets.
function cssValue(name: string): string {
  return name.replace(/["\\]/g, '\\$&');
}

export function supertagCss(tags: readonly SupertagStyle[], accent: string): Record<string, Record<string, string>> {
  const spec: Record<string, Record<string, string>> = {};
  for (const t of tags) {
    const name = cssValue(t.name.toLowerCase());
    const color = t.color ?? accent;
    spec[`& [data-supertag="${name}"]`] = { color: `${color} !important`, textDecoration: `underline dotted ${color}80`, textUnderlineOffset: '3px' };
    spec[`& [data-tag="${name}"]`] = { color: `${color} !important`, borderColor: `${color}88 !important`, backgroundColor: `${color}1a !important` };
  }
  return spec;
}

export function createSupertagHighlight(tags: readonly SupertagStyle[], accent: string): Extension {
  if (tags.length === 0) return [];
  const names = new Set(tags.map((t) => t.name.toLowerCase()));
  const build = (view: EditorView): DecorationSet => {
    const builder = new RangeSetBuilder<Decoration>();
    for (const { from, to } of view.visibleRanges) {
      const text = view.state.doc.sliceString(from, to);
      for (const m of text.matchAll(BODY_TAG)) {
        const name = m[2].replace(/\/+$/, '').toLowerCase();
        if (!names.has(name)) continue;
        const start = from + (m.index ?? 0) + m[1].length;
        builder.add(start, start + 1 + m[2].length, Decoration.mark({ attributes: { 'data-supertag': name } }));
      }
    }
    return builder.finish();
  };
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = build(view);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged) this.decorations = build(u.view);
      }
    },
    { decorations: (v) => v.decorations },
  );
  return [plugin, EditorView.theme(supertagCss(tags, accent))];
}
