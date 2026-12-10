// CSV Stream Dash v5: cold-start optimized. The platform times fresh
// processes (compiler/GC included, no JIT tier-up window), so native
// indexOf/slice/Map/sort/join do the work and per-row JS stays minimal;
// sums are exact in Float64 (66,000 * 2^31 < 2^53). A one-entry last-key
// cache skips the Map lookup on repeated keys.
const fs = process.getBuiltinModule('node:fs');
const inDir = process.env.MAKEFUN_INPUT_DIR ?? process.env.INPUT_DIR ?? '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? process.env.OUTPUT_DIR ?? '/output';
const name = fs.readdirSync(inDir)[0];
const text = fs.readFileSync(inDir + '/' + name, 'latin1');
const map = new Map();
const len = text.length;
let start = 0;
let lastKey = '', lastE = null;
while (start < len) {
  const c = text.indexOf(',', start);
  let nl = text.indexOf('\n', c);
  if (nl < 0) nl = len;
  const key = text.slice(start, c);
  const v = +text.slice(c + 1, nl);
  let e;
  if (key === lastKey) {
    e = lastE;
  } else {
    e = map.get(key);
    if (e === undefined) { e = [0, 0, v, v]; map.set(key, e); }
    lastKey = key; lastE = e;
  }
  e[0]++; e[1] += v;
  if (v < e[2]) e[2] = v;
  if (v > e[3]) e[3] = v;
  start = nl + 1;
}
const keys = [...map.keys()].sort();
const parts = new Array(keys.length);
for (let i = 0; i < keys.length; i++) {
  const e = map.get(keys[i]);
  parts[i] = keys[i] + ',' + e[0] + ',' + e[1] + ',' + e[2] + ',' + e[3];
}
fs.writeFileSync(outDir + '/' + name.slice(0, -3) + '.out', parts.join('\n') + '\n', 'latin1');
