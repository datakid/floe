import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { checkCases } from './parity-check-cases.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const python = process.env.PYTHON || 'python3';
const dir = mkdtempSync(join(tmpdir(), 'floe-pyexport-'));
const data = join(dir, 'data');
mkdirSync(data);

const base = checkCases(root);
for (const [name, content] of Object.entries(base.files)) writeFileSync(join(data, name), content);
const { src, ct, messySrc, jsonSrc } = base;
const C = base.cases;

writeFileSync(join(data, 's_semicolon.csv'), 'id;name;note\n1;alpha;"x;y"\n2;beta;plain\n');
writeFileSync(join(data, 's_tab.tsv'), 'id\tname\n1\ta b\n2\tc d\n');
writeFileSync(join(data, 's_noheader.csv'), '1,alpha\n2,beta\n');
writeFileSync(join(data, 's_skip.csv'), 'junk line one\nanother junk\nid,name\n1,alpha\n2,beta\n');
writeFileSync(join(data, 's_latin1.csv'), Buffer.from('id,name\n1,café\n2,señor\n', 'latin1'));
writeFileSync(join(data, 's_bom.csv'), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('id,name\n1,alpha\n2,beta\n')]));
writeFileSync(join(data, 's_crlf.csv'), 'id,name\r\n1,alpha\r\n2,"be\r\nta"\r\n3,gamma\r\n');
writeFileSync(join(data, 's_quotes.csv'), 'id,name\n1,"say ""hi"""\n2,"a,b"\n3,\n');
writeFileSync(join(data, 's_ragged.csv'), 'id,name,x\n1,alpha\n2,beta,9\n3,gamma,7\n');
writeFileSync(join(data, 's_dupe_header.csv'), 'id,id,\n1,2,3\n4,5,6\n');
writeFileSync(join(data, 's_blank_lines.csv'), 'id,name\n\n1,alpha\n\n2,beta\n\n');
writeFileSync(join(data, 's_spaces.csv'), 'id , name\n 1 , alpha \n2,  beta\n');
const csvSource = (file, csv) => ({ type: 'Source', source: { kind: 'file', fileId: file, fileName: file, csv: Object.assign({ delimiter: ',', header: true }, csv || {}) } });
const XLSX = (() => { const sandbox = { self: {} }; sandbox.self = sandbox; vm.runInNewContext(readFileSync(join(root, 'vendor', 'xlsx.full.min.js'), 'utf8'), sandbox); return sandbox.XLSX; })();
{
  const book = XLSX.utils.book_new();
  const day = (d) => new Date(Date.UTC(2025, 0, d));
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['id', 'name', 'val', 'price', 'day', 'ok'], [1, 'alpha', 10, 1.5, day(5), true], [2, 'beta', null, 2, day(6), false], [3, null, 30, 3.25, null, true], [4, 'delta', 40, null, day(8), null]]), 'Data');
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['id', 'name'], [10, 'x'], [11, 'y']]), 'Other');
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['id', 'name'], [20, 'z']]), 'Extra');
  writeFileSync(join(data, 'x.xlsx'), XLSX.write(book, { type: 'buffer', bookType: 'xlsx', cellDates: true }));
  mkdirSync(join(data, 'monthly'), { recursive: true });
  writeFileSync(join(data, 'monthly', 'a.csv'), 'id,name\n1,alpha\n2,beta\n');
  writeFileSync(join(data, 'monthly', 'b.csv'), 'id,name,extra\n3,gamma,x\n');
  writeFileSync(join(data, 'monthly', 'ignore.txt'), 'nothing');
}
const excelSource = (item) => ({ type: 'Source', source: { kind: 'file', fileId: 'x.xlsx', fileName: 'x.xlsx', format: 'excel', item } });
const folderSource = (pattern) => ({ type: 'Source', source: { kind: 'folder', folder: 'monthly', pattern, format: 'csv', csv: { delimiter: ',' }, fileColumn: 'Source.Name' } });
const filterBy = (conds, join) => ({ type: 'Filter', mode: 'builder', builder: { join: join || 'and', conds } });
C.push(
  ['src_semicolon', [csvSource('s_semicolon.csv', { delimiter: ';' })]],
  ['src_tab', [csvSource('s_tab.tsv', { delimiter: '\t' })]],
  ['src_noheader', [csvSource('s_noheader.csv', { header: false })]],
  ['src_skip', [csvSource('s_skip.csv', { skipRows: 2 })]],
  ['src_latin1', [csvSource('s_latin1.csv', { encoding: 'windows-1252' })]],
  ['src_bom', [csvSource('s_bom.csv')]],
  ['src_crlf', [csvSource('s_crlf.csv')]],
  ['src_quotes', [csvSource('s_quotes.csv')]],
  ['src_ragged', [csvSource('s_ragged.csv')]],
  ['src_dupe_header', [csvSource('s_dupe_header.csv')]],
  ['src_blank_lines', [csvSource('s_blank_lines.csv')]],
  ['src_spaces', [csvSource('s_spaces.csv')]],
);
C.push(
  ['excel_sheet', [excelSource({ type: 'sheet', sheet: 'Data' }), { type: 'PromoteHeaders', row: 0 }]],
  ['excel_range', [excelSource({ type: 'range', sheet: 'Data', range: 'B2:D4' })]],
  ['excel_sheets', [excelSource({ type: 'sheets', pattern: '*', sheetColumn: '_sheet' })]],
  ['folder_csv', [folderSource('*.csv')]],
);
C.push(
  ['param_number', filterBy([{ col: 'val', op: 'gt', value: '1' }])],
  ['param_filter_formula', { type: 'Filter', mode: 'advanced', formula: '[val] > @Min' }],
  ['param_lenient_number', { type: 'AddColumn', name: 'r', formula: '[val] + @Big' }],
  ['param_date', { type: 'Filter', mode: 'advanced', formula: '[day] >= @Since' }],
  ['param_date_us', { type: 'Filter', mode: 'advanced', formula: '[day] >= @SinceUs' }],
  ['param_text', { type: 'AddColumn', name: 'r', formula: '[grp] & @Label' }],
);
const messyLocale = (col, type, locale) => [messySrc, { type: 'ChangeType', locale, changes: [{ col, type }] }, { type: 'ReplaceErrors', cols: [col] }];
C.push(
  ['messy_de_number', messyLocale('n', 'number', 'de-DE')],
  ['messy_de_int', messyLocale('n', 'int', 'de-DE')],
  ['messy_de_date', messyLocale('d', 'date', 'de-DE')],
  ['messy_de_datetime', messyLocale('t', 'datetime', 'de-DE')],
  ['messy_gb_date', messyLocale('d', 'date', 'en-GB')],
);
const formatChecks = [];
C.push(
  ['fmt_parquet', [src, ct, { type: 'Filter', mode: 'builder', builder: { join: 'and', conds: [{ col: 'val', op: 'gt', value: '10' }] } }], 'parquet'],
  ['fmt_arrow', [src, ct, { type: 'Sort', by: [{ col: 'id', desc: true }] }], 'arrow'],
  ['fmt_xlsx', [src, ct, { type: 'SelectColumns', cols: ['id', 'grp', 'val', 'price', 'name', 'day', 'ok', 'ts'] }], 'xlsx'],
);
C.push(
  ['rv_number', { type: 'ReplaceValues', cols: ['val'], find: '10', replace: '99', wholeCell: true }],
  ['rv_float', { type: 'ReplaceValues', cols: ['price'], find: '1.5', replace: '9.5', wholeCell: true }],
  ['rv_date', { type: 'ReplaceValues', cols: ['day'], find: '2025-01-05', replace: '2025-12-31', wholeCell: true }],
  ['rv_bool', { type: 'ReplaceValues', cols: ['ok'], find: 'true', replace: 'false', wholeCell: true }],
  ['rv_to_null', { type: 'ReplaceValues', cols: ['grp'], find: 'a', replace: '', wholeCell: true }],
  ['rv_partial_empty', { type: 'ReplaceValues', cols: ['name'], find: 'a', replace: '', wholeCell: false }],
  ['rv_partial_regex_chars', { type: 'ReplaceValues', cols: ['name'], find: '.', replace: '!', wholeCell: false }],
  ['rv_whole_case', { type: 'ReplaceValues', cols: ['name'], find: 'ALICE SMITH', replace: 'x', wholeCell: true }],
  ['rv_multi', { type: 'ReplaceValues', cols: ['grp', 'name'], find: 'a', replace: 'b', wholeCell: true }],
  ['rv_null_text', { type: 'ReplaceValues', cols: ['name'], find: null, replace: 'unknown' }],
  ['rv_null_date', { type: 'ReplaceValues', cols: ['day'], find: null, replace: '2000-01-01' }],
  ['rv_null_number', { type: 'ReplaceValues', cols: ['price'], find: null, replace: '1.25' }],
);
const aggAll = (col) => ['count', 'count_distinct', 'min', 'max', 'first', 'last', 'mode'].map((fn) => ({ fn, col }));
C.push(
  ['agg_val_all', { type: 'GroupBy', keys: ['grp'], aggs: aggAll('val').concat([{ fn: 'sum', col: 'val' }, { fn: 'mean', col: 'val' }, { fn: 'median', col: 'val' }, { fn: 'std', col: 'val' }, { fn: 'var', col: 'val' }, { fn: 'percentile', col: 'val', p: 25 }, { fn: 'percentile', col: 'val', p: 90 }]) }],
  ['agg_name_all', { type: 'GroupBy', keys: ['grp'], aggs: aggAll('name').filter((a) => a.fn !== 'min' && a.fn !== 'max').concat([{ fn: 'concat', col: 'name', sep: '|' }]) }],
  ['agg_day_all', { type: 'GroupBy', keys: ['grp'], aggs: aggAll('day') }],
  ['agg_ts_all', { type: 'GroupBy', keys: ['ok'], aggs: aggAll('ts') }],
  ['agg_ok_all', { type: 'GroupBy', keys: ['grp'], aggs: aggAll('ok') }],
  ['agg_price_stats', { type: 'GroupBy', keys: ['ok'], aggs: [{ fn: 'sum', col: 'price' }, { fn: 'mean', col: 'price' }, { fn: 'median', col: 'price' }, { fn: 'std', col: 'price' }, { fn: 'var', col: 'price' }, { fn: 'min', col: 'price' }, { fn: 'max', col: 'price' }] }],
  ['agg_no_keys', { type: 'GroupBy', keys: [], aggs: [{ fn: 'count_rows' }, { fn: 'sum', col: 'val' }, { fn: 'mean', col: 'price' }, { fn: 'min', col: 'name' }, { fn: 'max', col: 'ts' }] }],
  ['agg_null_key', { type: 'GroupBy', keys: ['name'], aggs: [{ fn: 'count_rows' }, { fn: 'sum', col: 'val' }] }],
);
const formulaNames = new Set(C.filter((x) => x[0].startsWith('fx_')).map((x) => x[0]));
const project = {
  name: 'Export check',
  settings: { previewRows: 1000, locale: 'en-US' },
  params: [{ name: 'Min', type: 'number', value: '50' }, { name: 'Big', type: 'number', value: '1,000' }, { name: 'Since', type: 'date', value: '2025-01-15' }, { name: 'SinceUs', type: 'date', value: '01/15/2025' }, { name: 'Label', type: 'text', value: 'x' }, { name: 'Regs', type: 'list', value: 'a, b' }],
  queries: C.map(([name, kind, target], i) => ({ id: 'q' + i, name, load: { target: target || 'csv' }, steps: (Array.isArray(kind) && kind[0].type === 'Source' ? kind : [src, ct].concat(Array.isArray(kind) ? kind : [kind])).map((k, j) => ({ id: 's' + j, name: j === 0 ? 'Source' : 'Step', kind: k })) })),
};
writeFileSync(join(dir, 'check.floe'), JSON.stringify(project));

const run = (cmd, args, cwd) => {
  const r = spawnSync(cmd, args, { cwd: cwd || root, encoding: 'utf8' });
  if (r.error) { console.error(`cannot run ${cmd}: ${r.error.message}`); process.exit(2); }
  return r;
};
const fail = (r, code) => { console.error(r.stdout + r.stderr); process.exit(code || 1); };
const built = run('node', ['scripts/floe.mjs', 'run', join(dir, 'check.floe'), '--data', data, '--out', join(dir, 'app'), '--quiet']);
const rejected = new Set();
if (built.status !== 0) {
  for (const line of built.stderr.split('\n')) { const m = /^✗ ([^:]+):/.exec(line); if (m) rejected.add(m[1]); }
  if ([...rejected].some((n) => !formulaNames.has(n)) || !rejected.size) fail(built);
}
const gen = run('node', ['scripts/floe.mjs', 'python', join(dir, 'check.floe'), '--out', join(dir, 'export.py')]);
if (gen.status !== 0) fail(gen);
const py = run(python, ['export.py'], dir);
if (py.status !== 0) fail(py, py.stderr.includes('No module named') ? 2 : 1);

const table = (file) => {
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
const same = (x, y) => {
  if (x === y) return true;
  if (x === '#ERROR' && y === '') return true;
  if (!plain.test(x) || !plain.test(y)) return false;
  const a = Number(x), b = Number(y);
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
};
const problems = [];
const otherFormats = new Map(C.filter((x) => x[2] && x[2] !== 'csv').map((x) => [x[0], x[2]]));
for (const [name] of C) {
  if (otherFormats.has(name)) continue;
  let a, b;
  if (rejected.has(name)) continue;
  try { a = table(join(dir, 'app', name + '.csv')); b = table(join(dir, 'out', name + '.csv')); } catch (e) { problems.push(`${name}: an output file is missing`); continue; }
  let why = null;
  if (a[0].join() !== b[0].join()) why = `columns [${a[0]}] against [${b[0]}]`;
  else if (a.length !== b.length) why = `${a.length - 1} rows against ${b.length - 1}`;
  else {
    for (let i = 1; i < a.length && !why; i++) for (let j = 0; j < a[i].length; j++) if (!same(a[i][j], b[i][j])) { why = `row ${i} column ${a[0][j]}: ${JSON.stringify(a[i][j])} against ${JSON.stringify(b[i][j])}`; break; }
  }
  if (why) problems.push(`${name}: app and Python differ, ${why}`);
}
const stopsOnBadValue = (errorMode) => {
  const failing = { name: 'Fail mode', settings: { previewRows: 1000, locale: 'en-US' }, params: [], queries: [{ id: 'q0', name: 'strict_types', load: { target: 'csv' }, steps: [messySrc, { type: 'ChangeType', onError: errorMode, changes: [{ col: 'n', type: 'int' }, { col: 'd', type: 'date' }] }].map((k, j) => ({ id: 's' + j, name: j === 0 ? 'Source' : 'Step', kind: k })) }] };
  writeFileSync(join(dir, 'fail.floe'), JSON.stringify(failing));
  const appRun = run('node', ['scripts/floe.mjs', 'run', join(dir, 'fail.floe'), '--data', data, '--out', join(dir, 'fail-app'), '--quiet']);
  const genRun = run('node', ['scripts/floe.mjs', 'python', join(dir, 'fail.floe'), '--out', join(dir, 'fail.py')]);
  if (genRun.status !== 0) return 'the script could not be generated: ' + genRun.stderr.slice(0, 200);
  const pyRun = run(python, ['fail.py'], dir);
  const appStops = appRun.status !== 0, pyStops = pyRun.status !== 0;
  if (errorMode === 'fail') return appStops && pyStops ? null : `with errors set to stop, the app ${appStops ? 'stopped' : 'went on'} and the Python script ${pyStops ? 'stopped' : 'went on'}`;
  return !appStops && !pyStops ? null : `with errors set to ${errorMode}, the app ${appStops ? 'stopped' : 'went on'} and the Python script ${pyStops ? 'stopped' : 'went on'}`;
};
for (const mode of ['fail', 'error', 'null']) { const why = stopsOnBadValue(mode); if (why) problems.push('change type, error mode ' + mode + ': ' + why); }
if (otherFormats.size) {
  const compared = run(python, [join(root, 'scripts', 'compare-formats.py'), dir].concat([...otherFormats].map(([n, f]) => n + ':' + f)), dir);
  if (compared.status !== 0) problems.push('the file formats could not be compared: ' + compared.stderr.slice(0, 200));
  for (const line of compared.stdout.split('\n')) if (line.startsWith('FAIL ')) problems.push(line.slice(5));
}
rmSync(dir, { recursive: true, force: true });
problems.forEach((x) => console.log('FAIL ' + x));
if (rejected.size) console.log(`${rejected.size} generated formulas are rejected by the app and were skipped`);
console.log(problems.length ? `${problems.length} of ${C.length} cases differ` : `all ${C.length} cases match`);
process.exit(problems.length ? 1 : 0);
