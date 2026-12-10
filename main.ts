// CSV Stream Dash v6: v5 cold-start design (native indexOf/slice/Map/sort/
// join, one-entry last-key cache, exact Float64 sums) with a newline-first
// scan: each line's end is found before its comma, so empty lines and
// comma-less rows are skipped instead of merging into the next key or
// looping forever (v5 hung on a trailing blank line). A leading BOM is
// skipped, empty input writes empty output, and CRLF amounts still parse
// through +slice. Spec inputs (key,amount rows, int32 amounts) take the
// same fast path as v5.
process.umask(0o022);
const fs = process.getBuiltinModule('node:fs');
const inDir = process.env.MAKEFUN_INPUT_DIR ?? process.env.INPUT_DIR ?? '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? process.env.OUTPUT_DIR ?? '/output';
const files = fs.readdirSync(inDir);
const name = files.find((n) => n.endsWith('.in')) ?? files[0];
const text = fs.readFileSync(inDir + '/' + name, 'latin1');
const map = new Map();
const len = text.length;
let start = 0;
if (len >= 3 && text.charCodeAt(0) === 239 && text.charCodeAt(1) === 187 && text.charCodeAt(2) === 191) start = 3;
let lastKey = '', lastE = null;
while (start < len) {
  let nl = text.indexOf('\n', start);
  if (nl < 0) nl = len;
  if (nl > start) {
    const c = text.indexOf(',', start);
    if (c >= 0 && c < nl) {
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
    }
  }
  start = nl + 1;
}
const keys = [...map.keys()].sort();
const parts = new Array(keys.length);
for (let i = 0; i < keys.length; i++) {
  const e = map.get(keys[i]);
  parts[i] = keys[i] + ',' + e[0] + ',' + e[1] + ',' + e[2] + ',' + e[3];
}
fs.writeFileSync(outDir + '/' + name.slice(0, -3) + '.out', parts.length ? parts.join('\n') + '\n' : '', 'latin1');
