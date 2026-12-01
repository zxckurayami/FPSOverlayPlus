import { fontChoices, type FontFamily } from '../fonts';

type FaceState = { ready: boolean; promise: Promise<boolean> };
const documents = new WeakMap<Document, Map<FontFamily, FaceState>>();
const sources = new Map<FontFamily, Promise<string>>();

export function fontReady(document: Document, family: FontFamily): boolean {
  const choice = fontChoices.find((item) => item.value === family);
  return !choice?.bundled || documents.get(document)?.get(family)?.ready === true;
}

/** Loads one selected, locally bundled face. No font service is contacted. */
export function loadFont(document: Document, family: FontFamily): Promise<boolean> {
  const choice = fontChoices.find((item) => item.value === family);
  if (!choice?.bundled || !choice.asset) return Promise.resolve(true);
  let faces = documents.get(document);
  if (!faces) { faces = new Map(); documents.set(document, faces); }
  const existing = faces.get(family);
  if (existing) return existing.promise;
  const state: FaceState = {ready:false,promise:Promise.resolve(false)};
  const Font = document.defaultView?.FontFace;
  if (!Font || !document.fonts) return Promise.resolve(false);
  state.promise = (async () => {
    try {
      let source: string;
      if (typeof backend !== 'undefined') {
        let cached = sources.get(family);
        if (!cached) {
          cached = backend.get_font(family).then((encoded) => {
            if (!encoded || encoded.length > 400_000 || !/^[A-Za-z0-9+/=]+$/.test(encoded)) throw new Error('Invalid bundled font');
            return `url("data:font/woff2;base64,${encoded}")`;
          }).catch((error) => { sources.delete(family); throw error; });
          sources.set(family, cached);
        }
        source = await cached;
      } else source = `url("/${choice.asset}")`;
      const face = new Font(family, source, {style:'normal',weight:choice.weightRange ?? '400 800',display:'swap'});
      await face.load();
      (document.fonts as FontFaceSet & {add(face: FontFace): FontFaceSet}).add(face);
      state.ready = true;
      return true;
    } catch { faces!.delete(family); return false; }
  })();
  faces.set(family, state);
  return state.promise;
}
