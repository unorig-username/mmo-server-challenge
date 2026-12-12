// A Canvas2D context that draws nothing: it records fillText calls, every globalAlpha set, and each fill ('fill <style>')
// and stroke ('stroke <style> <lineWidth>') in ops (unless ops is false, as in the bench), for render tests and the bench.
export function stubContext(ops = true) {
  const props = {}, rec = { texts: [], alphas: [], ops: [] };
  const fns = {
    createRadialGradient: () => ({ addColorStop() {} }), measureText: (t) => ({ width: 7 * t.length }), fillText: (t) => rec.texts.push(t),
  };
  if (ops) Object.assign(fns, { fill: () => rec.ops.push(`fill ${props.fillStyle}`), stroke: () => rec.ops.push(`stroke ${props.strokeStyle} ${props.lineWidth}`) });
  const g = new Proxy(props, {
    get: (o, k) => (k === 'rec' ? rec : k in fns ? fns[k] : k in o ? o[k] : () => {}),
    set: (o, k, v) => { if (k === 'globalAlpha') rec.alphas.push(v); o[k] = v; return true; },
  });
  g.globalAlpha = 1; rec.alphas.length = 0;
  return g;
}
