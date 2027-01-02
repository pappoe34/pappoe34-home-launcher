// Writes down what a narrator says, on this device, with the Moonshine speech model.
importScripts("ort.wasm.min.js");
ort.env.wasm.numThreads = 1;
let model;
async function open({ layers, heads, width, encoder, decoder, words }) {
  const make = b => ort.InferenceSession.create(b, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
  const e = await make(encoder), d = await make(decoder);
  const v = words.model.vocab, names = [];
  for (const k in v) names[v[k]] = k;
  for (const t of words.added_tokens) names[t.id] = t.special ? "" : t.content;
  return { e, d, names, layers, heads, width };
}
function spell(ids) {
  const bytes = [], enc = new TextEncoder();
  for (const i of ids) {
    const p = model.names[i] ?? "", b = /^<0x([0-9A-F]{2})>$/.exec(p);
    if (b) bytes.push(parseInt(b[1], 16)); else bytes.push(...enc.encode(p.replace(/▁/g, " ")));
  }
  return new TextDecoder().decode(new Uint8Array(bytes)).trim();
}
async function hear(samples) {
  const { e, d, layers, heads, width } = model, T = ort.Tensor;
  const feed = { input_values: new T("float32", samples, [1, samples.length]) };
  const { last_hidden_state: state } = await e.run(feed);
  const most = Math.ceil(samples.length / 16000 * 6.5) + 4, out = [];
  let token = 1, past = {};
  for (let l = 0; l < layers; l++) for (const a of ["decoder", "encoder"]) for (const b of ["key", "value"]) past[`past_key_values.${l}.${a}.${b}`] = new T("float32", new Float32Array(0), [0, heads, 1, width].map((n, i) => i === 2 ? 1 : n));
  for (let step = 0; step < most; step++) {
    const r = await d.run({ input_ids: new T("int64", BigInt64Array.of(BigInt(token)), [1, 1]), encoder_hidden_states: state, use_cache_branch: new T("bool", [step > 0], [1]), ...past });
    const x = r.logits.data;
    token = 0;
    for (let i = 1; i < x.length; i++) if (x[i] > x[token]) token = i;
    if (token === 2) break;
    out.push(token);
    const next = {};
    for (const k in past) { const now = r[k.replace("past_key_values", "present")]; next[k] = step > 0 && k.includes(".encoder.") ? past[k] : now; }
    past = next;
  }
  return spell(out);
}
onmessage = async ({ data }) => {
  try {
    if (data.open) { model = await open(data.open); postMessage({ id: data.id }); }
    else postMessage({ id: data.id, text: await hear(data.samples) });
  } catch (e) { postMessage({ id: data.id, error: String(e && e.message || e) }); }
};
