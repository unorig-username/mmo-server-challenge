// A Canvas2D context that draws nothing: it records fillText calls and every globalAlpha set, for render tests and the bench.
export function stubContext() {
  const props = {}, rec = { texts: [], alphas: [] };
  const fns = { createRadialGradient: () => ({ addColorStop() {} }), measureText: (t) => ({ width: 7 * t.length }), fillText: (t) => rec.texts.push(t) };
  const g = new Proxy(props, {
    get: (o, k) => (k === 'rec' ? rec : k in fns ? fns[k] : k in o ? o[k] : () => {}),
    set: (o, k, v) => { if (k === 'globalAlpha') rec.alphas.push(v); o[k] = v; return true; },
  });
  g.globalAlpha = 1; rec.alphas.length = 0;
  return g;
}
