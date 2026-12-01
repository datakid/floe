import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { checkCases } from './parity-check-cases.mjs';
import { readTable, firstDifference } from './export-compare.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const python = process.env.PYTHON || 'python3';
const option = (name, fallback) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : fallback; };
const seed = Number(option('seed', Date.now() % 1000000000)) >>> 0;
const count = Number(option('count', 40));
const longest = Number(option('steps', 3));

const random = (() => {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
})();
const pick = (list) => list[Math.floor(random() * list.length)];

const run = (cmd, args, cwd) => spawnSync(cmd, args, { cwd: cwd || root, encoding: 'utf8', maxBuffer: 1 << 28 });
const dir = mkdtempSync(join(tmpdir(), 'floe-fuzz-'));
const data = join(dir, 'data');
mkdirSync(data);

const base = checkCases(root);
for (const [name, content] of Object.entries(base.files)) writeFileSync(join(data, name), content);
const skipTypes = new Set(['Source', 'Append', 'Merge', 'CustomSql', 'Checkpoint', 'KeepErrors', 'RemoveErrors', 'ReplaceErrors']);
const pool = base.cases.filter(([, kind, target]) => !target && kind && !Array.isArray(kind) && kind.type && !skipTypes.has(kind.type));

const pipelines = [];
for (let i = 0; i < count; i++) {
  const length = 2 + Math.floor(random() * (longest - 1));
  const steps = [];
  for (let k = 0; k < length; k++) steps.push(pick(pool));
  pipelines.push({ name: `fz_${seed}_${i}`, steps });
}

const projectOf = (list) => ({
  name: 'Fuzz',
  settings: { previewRows: 1000, locale: 'en-US' },
  params: [],
  queries: list.map((p, i) => ({ id: 'q' + i, name: p.name, load: { target: 'csv' }, steps: [base.src, base.ct].concat(p.steps.map((s) => s[1])).map((kind, j) => ({ id: 's' + j, name: j === 0 ? 'Source' : 'Step', kind })) })),
});

const projectFile = join(dir, 'fuzz.floe');
writeFileSync(projectFile, JSON.stringify(projectOf(pipelines)));
const built = run('node', ['scripts/floe.mjs', 'run', projectFile, '--data', data, '--out', join(dir, 'app'), '--quiet']);
const rejected = new Set();
for (const line of built.stderr.split('\n')) { const m = /^✗ ([^:]+):/.exec(line); if (m) rejected.add(m[1]); }
if (built.status !== 0 && !rejected.size) { console.error(built.stdout + built.stderr); process.exit(2); }

const live = pipelines.filter((p) => !rejected.has(p.name));
const describe = (p) => p.steps.map((s) => s[0]).join(' -> ');
const findings = [];
const crashes = new Set();
let known = 0;

const generate = (list) => {
  const file = join(dir, 'p.floe');
  writeFileSync(file, JSON.stringify(projectOf(list)));
  const script = join(dir, 'export.py');
  const generated = run('node', ['scripts/floe.mjs', 'python', file, '--out', script]);
  return generated.status === 0 ? null : generated.stderr.slice(0, 300);
};

let attempt = generate(live);
if (attempt) { console.error('could not generate the script: ' + attempt); process.exit(2); }
let ran = run(python, ['export.py'], dir);
if (ran.status !== 0) {
  for (const p of live) {
    const file = join(dir, 'one.floe');
    writeFileSync(file, JSON.stringify(projectOf([p])));
    run('node', ['scripts/floe.mjs', 'python', file, '--out', join(dir, 'one.py')]);
    const one = run(python, ['one.py'], dir);
    if (one.status !== 0 && /operation not supported for dtype `str`|expected Datetime or Date, got str/.test(one.stderr)) { crashes.add(p.name); known++; continue; }
    if (one.status !== 0) { crashes.add(p.name); findings.push(`${p.name} [${describe(p)}]: the script stops: ${(one.stderr.trim().split('\n').filter((l) => /^([A-Za-z_]+\.)*[A-Za-z]*(Error|Exception):/.test(l)).pop() || one.stderr.trim().split('\n').pop()).slice(0, 260)}`); }
  }
  const rest = live.filter((p) => !crashes.has(p.name));
  generate(rest);
  ran = run(python, ['export.py'], dir);
  if (ran.status !== 0) { console.error(ran.stderr.slice(-600)); process.exit(2); }
}

let compared = 0;
for (const p of live) {
  if (crashes.has(p.name)) continue;
  let a, b;
  try { a = readTable(join(dir, 'app', p.name + '.csv')); b = readTable(join(dir, 'out', p.name + '.csv')); } catch (e) { findings.push(`${p.name} [${describe(p)}]: an output file is missing`); continue; }
  compared++;
  const why = firstDifference(a, b);
  if (why) findings.push(`${p.name} [${describe(p)}]: app and Python differ, ${why}`);
}

rmSync(dir, { recursive: true, force: true });
console.log(`seed ${seed}: ${count} pipelines, ${rejected.size} rejected by the app, ${known} text used as a number or a date (known), ${compared} compared, ${findings.length} findings`);
findings.forEach((f) => console.log('  ' + f));
process.exit(findings.length ? 1 : 0);
