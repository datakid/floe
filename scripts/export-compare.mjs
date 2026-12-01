import { readFileSync } from 'node:fs';

export const readTable = (file) => {
  const text = readFileSync(file, 'utf8'), out = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); out.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); out.push(row); }
  return out;
};
const plain = /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/;
export const same = (x, y) => {
  if (x === y) return true;
  if (x === '#ERROR' && y === '') return true;
  if (!plain.test(x) || !plain.test(y)) return false;
  const a = Number(x), b = Number(y);
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
};

export const firstDifference = (a, b) => {
  if (a[0].join() !== b[0].join()) return `columns [${a[0]}] against [${b[0]}]`;
  if (a.length !== b.length) return `${a.length - 1} rows against ${b.length - 1}`;
  for (let i = 1; i < a.length; i++) for (let j = 0; j < a[i].length; j++) if (!same(a[i][j], b[i][j])) return `row ${i} column ${a[0][j]}: ${JSON.stringify(a[i][j])} against ${JSON.stringify(b[i][j])}`;
  return null;
};
