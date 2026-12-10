const fs = process.getBuiltinModule('node:fs');
const inDir = process.env.MAKEFUN_INPUT_DIR ?? process.env.INPUT_DIR ?? '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? process.env.OUTPUT_DIR ?? '/output';
const name = fs.readdirSync(inDir)[0];
const text = fs.readFileSync(inDir + '/' + name, 'utf8');
const map = new Map();
const keys = [];
const len = text.length;
let start = 0;
while (start < len) {
  const c = text.indexOf(',', start);
  const key = text.slice(start, c);
  let i = c + 1, v = 0, neg = false, ch;
  if (text.charCodeAt(i) === 45) { neg = true; i++; }
  while ((ch = text.charCodeAt(i)) >= 48) { v = v * 10 + ch - 48; i++; }
  if (neg) v = -v;
  let e = map.get(key);
  if (e === undefined) { e = [0, 0, v, v]; map.set(key, e); keys.push(key); }
  e[0]++; e[1] += v;
  if (v < e[2]) e[2] = v;
  if (v > e[3]) e[3] = v;
  start = i + 1;
}
keys.sort();
const parts = new Array(keys.length);
for (let i = 0; i < keys.length; i++) {
  const e = map.get(keys[i]);
  parts[i] = keys[i] + ',' + e[0] + ',' + e[1] + ',' + e[2] + ',' + e[3];
}
fs.writeFileSync(outDir + '/' + name.slice(0, -3) + '.out', parts.join('\n'));
