import { checkCases } from './parity-check-cases.mjs';

export const randomOf = (seed) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const skipTypes = new Set(['Source', 'Append', 'Merge', 'CustomSql', 'Checkpoint', 'KeepErrors', 'RemoveErrors', 'ReplaceErrors']);

export const fuzzCases = (root, { seed, count, steps }) => {
  const base = checkCases(root);
  const random = randomOf(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const pool = base.cases.filter(([, kind, target]) => !target && kind && !Array.isArray(kind) && kind.type && !skipTypes.has(kind.type));
  const cases = [];
  const labels = new Map();
  for (let i = 0; i < count; i++) {
    const length = 2 + Math.floor(random() * (steps - 1));
    const chosen = [];
    for (let k = 0; k < length; k++) chosen.push(pick(pool));
    const name = `fz_${seed}_${i}`;
    cases.push([name, chosen.map((c) => c[1])]);
    labels.set(name, chosen.map((c) => c[0]).join(' -> '));
  }
  return { files: base.files, src: base.src, ct: base.ct, cases, labels };
};
