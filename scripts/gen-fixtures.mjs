import vm from 'node:vm';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, process.argv[2] || 'desktop/src-tauri/engine/tests/fixtures/parity.json');

const ctx = { console, TextDecoder, TextEncoder, performance, Intl, setTimeout, clearTimeout, structuredClone, indexedDB: undefined, navigator: {} };
ctx.self = ctx;
vm.createContext(ctx);
vm.runInContext(readFileSync(join(root, 'vendor', 'alasql.min.js'), 'utf8'), ctx, { filename: 'alasql.min.js' });
vm.runInContext(readFileSync(join(root, 'vendor', 'xlsx.full.min.js'), 'utf8'), ctx, { filename: 'xlsx.full.min.js' });
for (const f of ['util', 'expr', 'io', 'steps', 'engine', 'engine-ext', 'parquet', 'plan']) {
  vm.runInContext(readFileSync(join(root, 'js', f + '.js'), 'utf8'), ctx, { filename: f + '.js' });
}
const PQ = ctx.PQ, E = PQ.Engine;

import { checkCases, sourceFixtures } from './parity-check-cases.mjs';
import { fuzzCases } from './fuzz-cases.mjs';
const CHECK = checkCases(root);
const SOURCES = sourceFixtures(root);

const INPUTS = {
  'orders.csv': [
    'order_id,order_date,customer_id,region,qty,price,discount,status',
    '1,2025-01-03,C1,EU,2,"1,234.50",0.1,shipped',
    '2,2025-01-04,C2,US,5,12.00,,returned',
    '3,2025-02-10,C1,EU,1,n/a,0.05,shipped',
    '4,2025-02-11,C3,APAC,7,3.40,,pending',
    '5,2025-03-01,C2,US,3,99.00,0.2,shipped',
    '6,2025-03-02,C4,EU,,45.90,,shipped',
    '7,2025-03-15,C1,EU,4,7.25,0.1,shipped',
    '8,2025-04-01,C5,LATAM,6,30.00,,returned',
  ].join('\n'),
  'customers.csv': ['customer_id,name,segment', 'C1,Ana Silva,Consumer', 'C2,Ben Novak,SMB', 'C3,Chloé Martin,Enterprise', 'C9,Nobody,SMB'].join('\n'),
  'de.csv': ['datum;betrag;menge', '03.04.2026;1.234,50;2', '15.04.2026;12,5;3', '01.05.2026;abc;1'].join('\n'),
  'report.csv': ['ACME report,,', 'generated,,', 'Region,Product,Units', 'EU,Widget,10', ',Gadget,5', 'US,Widget,7', ',Gadget,', 'APAC,Widget,3'].join('\n'),
  'casing.csv': ['g,v', '1,b', '1,B', '1,a', '1,b', '1,B', '2,é', '2,z', '2,Z', '3,x', '3,', '3,x'].join('\n'),
  'tags.csv': ['id,tags,name', '1,"a, b, c",  Ana  ', '2,b,BEN', '3,,chloé martin'].join('\n'),
  'mixed.csv': ['id,v,k,t', '1,1,5,a', '2,,5,', '3,x,5,b', '4,4,5,', '5,,5,a'].join('\n'),
  'words.csv': ['w,n,f', 'b,1,1.5', 'B,2,2.5', 'a,3,-0.5', 'é,,0', 'z,5,', 'Z,6,3.25', ',7,100', 'ab,9,0.1', 'Ab,10,0.2', 'a b,11,4', 'ñ,12,5', '10,13,6', '9,14,7', 'É,15,8', 'a,3,2.5'].join('\n'),
  'many.csv': ['id,g'].concat(Array.from({ length: 1300 }, (_, i) => i + ',' + (i % 3))).join('\n'),
  'ties.csv': ['id,g,v,amt', '1,a,5,10', '2,a,,20', '3,a,3,30', '4,b,,40', '5,b,7,50', '6,b,1,60', '7,b,,70'].join('\n'),
  'people.json': String.raw`[{"id":1,"name":"Ann","score":9.5,"active":true,"tags":["a","b"],"meta":{"x":1.0,"y":[1,2.50,1e21,0.0000001,-0.0,123456789012345680000]},"note":"héllo \"q\"\n"},{"id":2,"name":null,"score":7,"active":false,"extra":"only here"},{"id":3,"name":"Cy","score":null,"active":true,"tags":[],"meta":{},"note":"tab\there"},null,{"id":4,"name":"Dee","score":1e2,"active":true,"extra":"✓","meta":{"é":"ü","k":null}}]`,
  'events.ndjson': '{"a":1,"b":"x"}\r\n\r\n{"a":2,"c":true}\n{"a":3,"b":"z","c":false}\n',
  'wrapped.json': String.raw`{"count":3,"meta":{"v":1},"data":[{"k":"a","n":1},{"k":"b","n":2.5},{"k":"c","n":3}]}`,
  'single.json': String.raw`{"id":9,"name":"solo","nested":{"a":[1,2]},"ok":false}`,
  'pretty.json': '[\n  {"id": 1, "v": "a"},\n  {"id": 2, "v": "b", "w": 1.5}\n]',
  'json_cells.csv': ['id,payload,note', '1,"{""a"":1,""b"":""x"",""n"":{""k"":[1,2.50]}}",first', '2,"{""a"":2.5,""c"":true}",second', '3,,third', '4,5,fourth', '5,"{""b"":""y"",""a"":3}",fifth'].join('\n'),
  'json_cells2.csv': ['id,payload.a,payload', '1,keep,"{""a"":1}"', '2,keep2,"{""a"":2}"'].join('\n'),
  'sales_2025-10.csv': ['id,qty,region', '5,50,EU', '6,60,US'].join('\n'),
  'sales_2025-02.csv': ['id,region,qty,note', '3,EU,30,late', '4,APAC,40,'].join('\n'),
  'sales_2025-01.csv': ['id,region,qty', '1,EU,10', '2,US,20'].join('\n'),
  'sales_notes.txt': 'not data',
  'halves.csv': [
    'id,x,a,b',
    '1,0.5,2025-01-01 12:00:00,2025-01-01 00:00:00',
    '2,1.5,2025-01-01 00:00:00,2025-01-01 12:00:00',
    '3,2.5,2025-01-03 12:00:00,2025-01-01 00:00:00',
    '4,-0.5,2025-01-01 00:00:00,2025-01-03 12:00:00',
    '5,-1.5,2025-01-02 00:00:00,2025-01-02 00:00:00',
    '6,-2.5,2025-06-01 18:00:00,2025-06-01 06:00:00',
    '7,0.125,2025-01-01 06:00:00,2025-01-01 18:00:00',
    '8,0.375,,',
    '9,0.625,2025-03-01 00:00:00,2025-03-01 00:00:00',
    '10,0.875,2025-03-01 01:00:00,2025-03-01 00:00:00',
  ].join('\n'),
};

Object.assign(INPUTS, CHECK.files, SOURCES.text);

const types = { type: 'ChangeType', onError: 'error', changes: [{ col: 'order_id', type: 'int' }, { col: 'order_date', type: 'date' }, { col: 'qty', type: 'int' }, { col: 'price', type: 'number' }, { col: 'discount', type: 'number' }] };
const srcOf = (name, csv) => typeof name === 'object' ? ({ type: 'Source', source: Object.assign({ kind: 'folder', csv: { delimiter: ',', header: true } }, name) }) : ({ type: 'Source', source: { kind: 'file', fileId: name, fileName: name, csv: Object.assign({ delimiter: name === 'de.csv' ? ';' : ',', header: true }, csv || {}) } });

const wtypes = { type: 'ChangeType', onError: 'error', changes: [{ col: 'n', type: 'int' }, { col: 'f', type: 'number' }] };

const CASES = [
  ['types and per-cell errors', 'orders.csv', [types]],
  ['filter with formula', 'orders.csv', [types, { type: 'Filter', mode: 'advanced', formula: '[qty] >= 3 and [status] = "shipped"' }]],
  ['builder filter in list', 'orders.csv', [{ type: 'Filter', mode: 'builder', builder: { join: 'and', conds: [{ col: 'region', op: 'in', values: ['EU', 'US'] }] } }]],
  ['group by aggregations', 'orders.csv', [types, { type: 'GroupBy', keys: ['region'], aggs: [{ fn: 'sum', col: 'qty' }, { fn: 'mean', col: 'price' }, { fn: 'count_rows' }, { fn: 'count', col: 'discount' }, { fn: 'count_distinct', col: 'customer_id' }, { fn: 'min', col: 'order_date' }, { fn: 'max', col: 'qty' }] }]],
  ['custom formula columns', 'orders.csv', [types, { type: 'AddColumn', name: 'revenue', formula: 'try [qty] * [price] * (1 - Coalesce([discount], 0)) otherwise null' }, { type: 'AddColumn', name: 'label', formula: 'Text.Upper([region]) & "-" & Text.From(Date.Year([order_date]))' }, { type: 'ConditionalColumn', name: 'size', rules: [{ when: '[qty] > 4', then: '"big"' }, { when: '[qty] > 1', then: '"mid"' }], else: '"small"' }]],
  ['date formula functions', 'orders.csv', [types, { type: 'AddColumn', name: 'm', formula: 'Date.Month([order_date]) * 100 + Date.Day([order_date])' }, { type: 'AddColumn', name: 'q', formula: 'Date.Quarter([order_date])' }, { type: 'Filter', mode: 'advanced', formula: '[order_date] >= #date(2025, 2, 11)' }]],
  ['merge left with customers', 'orders.csv', [{ type: 'Merge', right: 'customers', how: 'left', on: [['customer_id', 'customer_id']] }]],
  ['merge full coalesces keys', 'orders.csv', [{ type: 'SelectColumns', cols: ['order_id', 'customer_id'] }, { type: 'Merge', right: 'customers', how: 'full', on: [['customer_id', 'customer_id']], expand: ['name'] }]],
  ['merge anti', 'orders.csv', [{ type: 'Merge', right: 'customers', how: 'anti', on: [['customer_id', 'customer_id']] }]],
  ['unpivot then pivot', 'orders.csv', [types, { type: 'SelectColumns', cols: ['order_id', 'qty', 'price'] }, { type: 'Unpivot', ids: ['order_id'], var: 'Attribute', val: 'Value' }, { type: 'Pivot', on: 'Attribute', index: ['order_id'], values: 'Value', agg: 'sum' }]],
  ['error, null and empty in one column', 'mixed.csv', [{ type: 'ChangeType', onError: 'error', changes: [{ col: 'id', type: 'int' }, { col: 'v', type: 'int' }, { col: 'k', type: 'int' }] }]],
  ['preview: filter runs on the sample', 'orders.csv', [types, { type: 'Filter', mode: 'advanced', formula: '[qty] >= 3' }], undefined, { mode: 'preview', previewRows: 5 }],
  ['preview: group by runs on the sample', 'orders.csv', [types, { type: 'GroupBy', keys: ['region'], aggs: [{ fn: 'sum', col: 'qty' }, { fn: 'count_rows' }] }], undefined, { mode: 'preview', previewRows: 5 }],
  ['preview: promote headers on the sample', 'report.csv', [{ type: 'PromoteHeaders', row: 2 }, { type: 'FillDown', cols: ['Region'] }], { header: false }, { mode: 'preview', previewRows: 5 }],
  ['distinct values are capped at 1000', 'many.csv', [{ type: 'ChangeType', onError: 'error', changes: [{ col: 'id', type: 'int' }, { col: 'g', type: 'int' }] }]],
  ['number clamp including inverted bounds and nulls', 'orders.csv', [types, { type: 'AddColumn', name: 'c1', formula: 'Number.Clamp([qty], 2, 5)' }, { type: 'AddColumn', name: 'c2', formula: 'Number.Clamp([qty], 5, 2)' }, { type: 'AddColumn', name: 'c3', formula: 'Number.Clamp([qty] * 30, 0, 100)' }]],
  ['text regex extract with groups, misses and nulls', 'orders.csv', [{ type: 'AddColumn', name: 'num', formula: 'Text.RegexExtract([customer_id], \"C([0-9]+)\", 1)' }, { type: 'AddColumn', name: 'whole', formula: 'Text.RegexExtract([customer_id], \"C[0-9]+\")' }, { type: 'AddColumn', name: 'none', formula: 'Text.RegexExtract([status], \"x([a-z]+)\", 1)' }, { type: 'AddColumn', name: 'part', formula: 'Text.RegexExtract([status], \"(sh|re)([a-z]+)\", 2)' }]],
  ['split by negative character positions', 'orders.csv', [{ type: 'SplitColumn', col: 'status', mode: 'positions', positions: '-5, -2', count: 2 }, { type: 'SplitColumn', col: 'discount', mode: 'positions', positions: '-2', count: 1 }, { type: 'SplitColumn', col: 'region', mode: 'positions', positions: '-1, 1', count: 2 }]],
  ['window order keys with nulls, ascending and descending', 'ties.csv', [{ type: 'ChangeType', onError: 'error', changes: [{ col: 'id', type: 'int' }, { col: 'v', type: 'int' }, { col: 'amt', type: 'int' }] }, { type: 'Window', op: 'row_number', partition: ['g'], orderBy: 'v', desc: true, name: 'rn_desc' }, { type: 'Window', op: 'row_number', partition: ['g'], orderBy: 'v', name: 'rn_asc' }, { type: 'Window', op: 'cumsum', col: 'amt', partition: ['g'], orderBy: 'v', desc: true, name: 'cs_desc' }, { type: 'Window', op: 'lag', col: 'amt', partition: ['g'], n: 1, orderBy: 'v', desc: true, name: 'lag_desc' }]],
  ['sample rows with a seed', 'orders.csv', [types, { type: 'Sample', mode: 'n', n: 5, seed: 7 }]],
  ['sample a percentage with the default seed', 'orders.csv', [types, { type: 'Sample', mode: 'percent', percent: 35 }, { type: 'Sort', by: [{ col: 'order_id', desc: false }] }]],
  ['sample more rows than the table has and a negative seed', 'orders.csv', [{ type: 'Sample', mode: 'n', n: 1000, seed: -5 }, { type: 'Sample', mode: 'n', n: 4, seed: -5 }]],
  ['sample on a preview sample', 'orders.csv', [types, { type: 'Sample', mode: 'percent', percent: 60, seed: 99 }], undefined, { mode: 'preview', previewRows: 7 }],
  ['json array with nulls, nested values and number formatting', 'people.json', [{ type: 'Sort', by: [{ col: 'id', desc: true }] }]],
  ['json lines with blank lines and missing keys', 'events.ndjson', []],
  ['json object wrapping an array', 'wrapped.json', []],
  ['json single object', 'single.json', []],
  ['json pretty printed array', 'pretty.json', [{ type: 'Filter', mode: 'advanced', formula: '[id] >= 1' }]],
  ['expand json objects with every key', 'json_cells.csv', [{ type: 'ExpandJson', col: 'payload' }]],
  ['expand json objects with chosen keys', 'json_cells.csv', [{ type: 'ExpandJson', col: 'payload', fields: ['b', 'a'] }]],
  ['expand json into a name that already exists', 'json_cells2.csv', [{ type: 'ExpandJson', col: 'payload', fields: ['a'] }]],
  ['folder of csv files with different columns', { folder: 'sales', pattern: '*.csv' }, []],
  ['folder with a custom file column and a preview across files', { folder: 'sales', pattern: 'sales_2025-*.csv', fileColumn: 'File' }, [], undefined, { mode: 'preview', previewRows: 3 }],
  ['distinct and duplicates', 'orders.csv', [{ type: 'Distinct', subset: ['customer_id'] }]],
  ['keep duplicates', 'orders.csv', [{ type: 'KeepDuplicates', subset: ['region'] }]],
  ['reverse rows', 'orders.csv', [{ type: 'KeepRows', mode: 'reverse' }]],
  ['alternate with user index', 'orders.csv', [{ type: 'Rename', map: [['status', '__i']] }, { type: 'KeepRows', mode: 'alternate', offset: 1, keep: 2, skip: 1 }]],
  ['bottom with user index', 'orders.csv', [{ type: 'Rename', map: [['status', '__i']] }, { type: 'KeepRows', mode: 'remove_bottom', n: 1 }]],
  ['remove prefix', 'orders.csv', [{ type: 'KeepRows', mode: 'remove_range', offset: 0, n: 2 }]],
  ['remove interior range', 'orders.csv', [{ type: 'KeepRows', mode: 'remove_range', offset: 1, n: 2 }]],
  ['remove beyond end', 'orders.csv', [{ type: 'KeepRows', mode: 'remove_range', offset: 2, n: 1000 }]],
  ['alternate skip zero', 'orders.csv', [{ type: 'KeepRows', mode: 'alternate', offset: 1, keep: 2, skip: 0 }]],
  ['keep rows top/remove/alternate', 'orders.csv', [{ type: 'KeepRows', mode: 'remove_top', n: 1 }, { type: 'KeepRows', mode: 'alternate', keep: 1, skip: 1, offset: 0 }, { type: 'KeepRows', mode: 'top', n: 3 }]],
  ['window functions', 'orders.csv', [types, { type: 'Window', op: 'cumsum', col: 'qty', partition: ['region'], name: 'run' }, { type: 'Window', op: 'lag', col: 'qty', partition: ['region'], n: 1, name: 'prev' }, { type: 'Window', op: 'row_number', partition: ['region'], name: 'rn' }]],
  ['rename reorder index duplicate', 'orders.csv', [{ type: 'Rename', map: [['status', 'state']] }, { type: 'ReorderColumns', cols: ['state', 'region'] }, { type: 'IndexColumn', name: 'Index', start: 1, step: 1 }, { type: 'DuplicateColumn', col: 'region', name: 'region2' }, { type: 'RemoveColumns', cols: ['discount'] }]],
  ['replace values and round', 'orders.csv', [types, { type: 'ReplaceValues', cols: ['status'], find: 'returned', replace: 'back', wholeCell: true }, { type: 'ReplaceValues', cols: ['discount'], find: '', replace: '0' }, { type: 'RoundNumbers', cols: ['price'], digits: 0 }]],
  ['remove and replace errors', 'orders.csv', [types, { type: 'ReplaceErrors', cols: ['price'], value: '0' }, { type: 'RemoveErrors', cols: [] }]],
  ['german locale casts', 'de.csv', [{ type: 'ChangeType', onError: 'null', locale: 'de-DE', changes: [{ col: 'datum', type: 'date' }, { col: 'betrag', type: 'number' }, { col: 'menge', type: 'int' }] }]],
  ['report: promote headers, fill down, remove blank', 'report.csv', [{ type: 'PromoteHeaders', row: 2 }, { type: 'FillDown', cols: ['Region'] }, { type: 'KeepRows', mode: 'remove_blank' }, { type: 'ChangeType', onError: 'error', changes: [{ col: 'Units', type: 'int' }] }], { header: false }],
  ['split, text transforms, merge columns', 'tags.csv', [{ type: 'TextTransform', op: 'trim', cols: ['name'] }, { type: 'TextTransform', op: 'lower', cols: ['name'] }, { type: 'SplitColumn', col: 'tags', mode: 'each', delimiter: ',', trim: true }, { type: 'MergeColumns', cols: ['tags.1', 'tags.2'], sep: '|', name: 'first2' }]],
  ['split into rows', 'tags.csv', [{ type: 'SplitColumn', col: 'tags', mode: 'rows', delimiter: ',', trim: true }]],
  ['half-even Number.Round formulas', 'halves.csv', [{ type: 'ChangeType', onError: 'null', changes: [{ col: 'x', type: 'number' }] }, { type: 'AddColumn', name: 'r0', formula: 'Number.Round([x])' }, { type: 'AddColumn', name: 'r2', formula: 'Number.Round([x], 2)' }]],
  ['int cast rounds half up', 'halves.csv', [{ type: 'ChangeType', onError: 'error', changes: [{ col: 'x', type: 'int' }] }]],
  ['Round numbers step on halves', 'halves.csv', [{ type: 'ChangeType', onError: 'null', changes: [{ col: 'x', type: 'number' }] }, { type: 'RoundNumbers', cols: ['x'], digits: 1 }]],
  ['Round numbers step to integers', 'halves.csv', [{ type: 'ChangeType', onError: 'null', changes: [{ col: 'x', type: 'number' }] }, { type: 'RoundNumbers', cols: ['x'], digits: 0 }]],
  ['datetime difference rounds half up', 'halves.csv', [{ type: 'ChangeType', onError: 'null', changes: [{ col: 'a', type: 'datetime' }, { col: 'b', type: 'datetime' }] }, { type: 'AddColumn', name: 'days', formula: '[a] - [b]' }]],
  ['text delimiter and clean functions', 'tags.csv', [{ type: 'AddColumn', name: 'before', formula: 'Text.BeforeDelimiter([tags], \",\")' }, { type: 'AddColumn', name: 'after', formula: 'Text.AfterDelimiter([tags], \",\")' }, { type: 'AddColumn', name: 'after2', formula: 'Text.AfterDelimiter([tags], \", \")' }, { type: 'AddColumn', name: 'cleaned', formula: 'Text.Clean([name])' }, { type: 'AddColumn', name: 'nodelim', formula: 'Text.BeforeDelimiter([name], \"\") & \"|\" & Text.AfterDelimiter([name], \"\")' }]],
  ['number sign, integer divide and log', 'halves.csv', [{ type: 'ChangeType', onError: 'null', changes: [{ col: 'id', type: 'int' }, { col: 'x', type: 'number' }] }, { type: 'AddColumn', name: 'sx', formula: 'Number.Sign([x])' }, { type: 'AddColumn', name: 'sid', formula: 'Number.Sign([id] - 5)' }, { type: 'AddColumn', name: 'q3', formula: 'Number.IntegerDivide([id], 3)' }, { type: 'AddColumn', name: 'qh', formula: 'Number.IntegerDivide([x], 0.5)' }, { type: 'AddColumn', name: 'ln', formula: 'Number.Log([id])' }]],
  ['date month math, names and week on datetimes', 'halves.csv', [{ type: 'ChangeType', onError: 'null', changes: [{ col: 'a', type: 'datetime' }, { col: 'b', type: 'datetime' }] }, { type: 'AddColumn', name: 'am', formula: 'Date.AddMonths([a], 1)' }, { type: 'AddColumn', name: 'am2', formula: 'Date.AddMonths([a], -2)' }, { type: 'AddColumn', name: 'som', formula: 'Date.StartOfMonth([a])' }, { type: 'AddColumn', name: 'eom', formula: 'Date.EndOfMonth([a])' }, { type: 'AddColumn', name: 'wk', formula: 'Date.WeekOfYear([a])' }, { type: 'AddColumn', name: 'mn', formula: 'Date.MonthName([a])' }, { type: 'AddColumn', name: 'dn', formula: 'Date.DayOfWeekName([a])' }, { type: 'AddColumn', name: 'dd', formula: 'Date.DiffDays([a], [b])' }]],
  ['date functions on date columns and literals', 'orders.csv', [types, { type: 'AddColumn', name: 'next', formula: 'Date.AddMonths([order_date], 1)' }, { type: 'AddColumn', name: 'som', formula: 'Date.StartOfMonth([order_date])' }, { type: 'AddColumn', name: 'eom', formula: 'Date.EndOfMonth([order_date])' }, { type: 'AddColumn', name: 'wk', formula: 'Date.WeekOfYear([order_date])' }, { type: 'AddColumn', name: 'since', formula: 'Date.DiffDays(#date(2025, 1, 1), [order_date])' }, { type: 'AddColumn', name: 'clamp', formula: 'Date.AddMonths(#date(2025, 1, 31), 1)' }, { type: 'AddColumn', name: 'leap', formula: 'Date.AddMonths(#date(2024, 1, 31), 1)' }, { type: 'AddColumn', name: 'back', formula: 'Date.AddMonths(#date(2025, 3, 31), -1)' }]],
  ['date to text formats on datetimes', 'halves.csv', [{ type: 'ChangeType', onError: 'null', changes: [{ col: 'a', type: 'datetime' }] }, { type: 'AddColumn', name: 't0', formula: 'Date.ToText([a])' }, { type: 'AddColumn', name: 't1', formula: 'Date.ToText([a], \"yyyy-MM\")' }, { type: 'AddColumn', name: 't2', formula: 'Date.ToText([a], \"dd MMM yyyy HH:mm:ss\")' }, { type: 'AddColumn', name: 't3', formula: 'Date.ToText([a], \"MMMM d, yyyy\")' }, { type: 'AddColumn', name: 't4', formula: 'Date.ToText([a], \"100% yyyy\")' }, { type: 'AddColumn', name: 't5', formula: 'Date.ToText([a], \"MMMMM yyyyy\")' }, { type: 'AddColumn', name: 't6', formula: 'Date.ToText([a], \"\")' }]],
  ['date to text on date columns', 'orders.csv', [types, { type: 'AddColumn', name: 'month', formula: 'Date.ToText(Date.StartOfMonth([order_date]), \"yyyy-MM\")' }, { type: 'AddColumn', name: 'clock', formula: 'Date.ToText([order_date], \"HH:mm\")' }, { type: 'AddColumn', name: 'long', formula: 'Date.ToText([order_date], \"MMMM dd, yyyy\")' }]],
  ['text repeat', 'tags.csv', [{ type: 'AddColumn', name: 'r2', formula: 'Text.Repeat([name], 2)' }, { type: 'AddColumn', name: 'r0', formula: 'Text.Repeat([name], 0)' }, { type: 'AddColumn', name: 'r3', formula: 'Text.Repeat([tags], 3)' }, { type: 'AddColumn', name: 'rf', formula: 'Text.Repeat([name], 2.5)' }]],
  ['split by positions', 'tags.csv', [{ type: 'SplitColumn', col: 'name', mode: 'positions', positions: '0, 3, 5', trim: true }]],
  ['split by positions with nulls and untrimmed pieces', 'tags.csv', [{ type: 'SplitColumn', col: 'tags', mode: 'positions', positions: '3, 0', trim: false }]],
  ['group by std and var', 'orders.csv', [types, { type: 'GroupBy', keys: ['region'], aggs: [{ fn: 'count_rows', name: 'n' }, { fn: 'std', col: 'qty', name: 'sd_qty' }, { fn: 'var', col: 'qty', name: 'var_qty' }, { fn: 'std', col: 'discount', name: 'sd_disc' }] }]],
  ['std and var over the whole table', 'orders.csv', [types, { type: 'GroupBy', keys: [], aggs: [{ fn: 'std', col: 'qty', name: 'sd' }, { fn: 'var', col: 'discount', name: 'vr' }, { fn: 'std', col: 'price', name: 'sd_price' }] }]],
  ['window rank, dense rank, change and running extremes', 'orders.csv', [types, { type: 'Window', op: 'rank', col: 'discount', partition: ['region'], name: 'rk' }, { type: 'Window', op: 'dense_rank', col: 'discount', partition: ['region'], name: 'drk' }, { type: 'Window', op: 'dense_rank', col: 'qty', name: 'drq' }, { type: 'Window', op: 'diff', col: 'qty', partition: ['region'], orderBy: 'order_date', name: 'chg' }, { type: 'Window', op: 'cummax', col: 'qty', partition: ['region'], orderBy: 'order_date', name: 'hi' }, { type: 'Window', op: 'cummin', col: 'discount', orderBy: 'order_date', desc: true, name: 'lo' }]],
  ['group by mode and percentile', 'orders.csv', [types, { type: 'GroupBy', keys: ['region'], aggs: [{ fn: 'mode', col: 'qty', name: 'm_qty' }, { fn: 'mode', col: 'discount', name: 'm_disc' }, { fn: 'mode', col: 'order_date', name: 'm_date' }, { fn: 'percentile', col: 'qty', p: 25, name: 'p25' }, { fn: 'percentile', col: 'qty', p: 90, name: 'p90' }, { fn: 'percentile', col: 'price', p: 50, name: 'p50_price' }] }]],
  ['mode and percentile over the whole table', 'orders.csv', [types, { type: 'GroupBy', keys: [], aggs: [{ fn: 'mode', col: 'qty', name: 'm' }, { fn: 'percentile', col: 'qty', p: 0, name: 'p0' }, { fn: 'percentile', col: 'qty', p: 100, name: 'p100' }, { fn: 'percentile', col: 'discount', p: 33.3, name: 'p33' }, { fn: 'percentile', col: 'qty', name: 'default_p' }] }]],
  ['pivot std and var', 'orders.csv', [types, { type: 'Pivot', on: 'region', values: 'qty', agg: 'std', index: ['status'] }]],
  ['pivot var', 'orders.csv', [types, { type: 'Pivot', on: 'status', values: 'qty', agg: 'var', index: ['region'] }]],
  ['window percent change and rolling functions', 'orders.csv', [types, { type: 'Window', op: 'pct_change', col: 'qty', partition: ['region'], orderBy: 'order_date', name: 'pc' }, { type: 'Window', op: 'rolling_sum', col: 'qty', n: 2, partition: ['region'], orderBy: 'order_date', name: 'rs' }, { type: 'Window', op: 'rolling_min', col: 'discount', n: 3, orderBy: 'order_date', name: 'rmin' }, { type: 'Window', op: 'rolling_max', col: 'discount', n: 3, orderBy: 'order_date', name: 'rmax' }, { type: 'Window', op: 'rolling_std', col: 'qty', n: 3, orderBy: 'order_date', name: 'rsd' }, { type: 'Window', op: 'rolling_std', col: 'qty', n: 1, orderBy: 'order_date', name: 'rsd1' }, { type: 'Window', op: 'rolling_sum', col: 'qty', n: 4, orderBy: 'order_date', desc: true, name: 'rs4' }]],
  ['percent change with a zero base', 'halves.csv', [{ type: 'ChangeType', onError: 'null', changes: [{ col: 'id', type: 'int' }] }, { type: 'AddColumn', name: 'z', formula: '[id] - 1' }, { type: 'Window', op: 'pct_change', col: 'z', name: 'pc' }]],
  ['mode on text breaks ties by code point order', 'casing.csv', [{ type: 'GroupBy', keys: ['g'], aggs: [{ fn: 'mode', col: 'v', name: 'm' }, { fn: 'count_rows', name: 'n' }] }]],
  ['mode on text over the whole table and several columns', 'orders.csv', [types, { type: 'GroupBy', keys: ['region'], aggs: [{ fn: 'mode', col: 'status', name: 'm_status' }, { fn: 'mode', col: 'customer_id', name: 'm_cust' }] }, { type: 'GroupBy', keys: [], aggs: [{ fn: 'mode', col: 'm_cust', name: 'all_cust' }] }]],
  ['pivot mode on numbers and text', 'orders.csv', [types, { type: 'Pivot', on: 'status', values: 'qty', agg: 'mode', index: ['region'] }]],
  ['pivot mode on text values', 'orders.csv', [types, { type: 'Pivot', on: 'region', values: 'customer_id', agg: 'mode', index: ['status'] }]],
  ['append diagonal', 'orders.csv', [{ type: 'SelectColumns', cols: ['customer_id', 'region'] }, { type: 'Append', others: ['customers'], mode: 'diagonal' }]],
  ["sql: select all columns", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT * FROM self" }]],
  ["sql: column list with aliases", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT order_id AS id, region AS r, qty FROM self" }]],
  ["sql: where on text and numbers", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT * FROM self WHERE region = 'EU' AND qty >= 2" }]],
  ["sql: comparisons drop null rows", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT order_id, qty, discount FROM self WHERE qty < 6 AND discount > 0.05" }]],
  ["sql: is not null and is null", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT order_id, discount FROM self WHERE discount IS NOT NULL OR qty IS NULL" }]],
  ["sql: in and not in lists", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT order_id, region FROM self WHERE region IN ('EU', 'US') AND status NOT IN ('pending')" }]],
  ["sql: between with a null row", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT order_id, qty FROM self WHERE qty BETWEEN 2 AND 5" }]],
  ["sql: parentheses around or", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT order_id FROM self WHERE (region = 'EU' OR region = 'US') AND qty > 2" }]],
  ["sql: integer and float arithmetic", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT order_id, qty / 2 AS half, qty * price AS gross, qty + 1 AS next FROM self" }]],
  ["sql: division and remainder by literals", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT order_id, qty / 4 AS quot, qty % 4 AS rem FROM self ORDER BY order_id" }]],
  ["sql: case with and without else", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT order_id, CASE WHEN qty > 4 THEN 'big' WHEN qty > 1 THEN 'mid' ELSE 'small' END AS size, CASE WHEN region = 'EU' THEN 1 END AS eu FROM self" }]],
  ["sql: coalesce", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT order_id, COALESCE(discount, 0) AS d, COALESCE(qty, 0) + 1 AS plus FROM self" }]],
  ["sql: order by puts nulls first ascending", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT order_id, qty FROM self ORDER BY qty, order_id" }]],
  ["sql: order by puts nulls last descending", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT order_id, discount FROM self ORDER BY discount DESC, order_id" }]],
  ["sql: order by ties keep the input order", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT * FROM self ORDER BY region" }]],
  ["sql: order by ties descending keep the input order", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT * FROM self ORDER BY status DESC" }]],
  ["sql: limit and offset", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT order_id FROM self ORDER BY order_id LIMIT 3 OFFSET 2" }]],
  ["sql: order by a date column", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT order_date, qty FROM self ORDER BY order_date DESC LIMIT 4" }]],
  ["sql: group by with every common aggregate", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT region, SUM(qty) AS s, COUNT(*) AS n, COUNT(qty) AS nq, AVG(price) AS a, MIN(qty) AS lo, MAX(qty) AS hi FROM self GROUP BY region ORDER BY region" }]],
  ["sql: group by two keys", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT region, status, COUNT(*) AS n FROM self GROUP BY region, status ORDER BY region, status" }]],
  ["sql: count distinct", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT region, COUNT(DISTINCT customer_id) AS c FROM self GROUP BY region ORDER BY region" }]],
  ["sql: having", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT region, SUM(qty) AS s FROM self GROUP BY region HAVING SUM(qty) > 5 ORDER BY region" }]],
  ["sql: aggregates without group by", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT SUM(qty) AS s, COUNT(*) AS n, AVG(price) AS a FROM self" }]],
  ["sql: group by ordered by an aggregate then the key", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT region, SUM(qty) AS s FROM self WHERE status = 'shipped' GROUP BY region ORDER BY s DESC, region" }]],
  ["sql: inner join to another query", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT s.order_id, c.name FROM self s JOIN customers c ON s.customer_id = c.customer_id ORDER BY s.order_id" }]],
  ["sql: left join keeps unmatched rows", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT s.order_id, c.name, c.segment FROM self AS s LEFT JOIN customers AS c ON s.customer_id = c.customer_id ORDER BY s.order_id" }]],
  ["sql: join then group by", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT s.region, c.segment, COUNT(*) AS n FROM self s LEFT JOIN customers c ON s.customer_id = c.customer_id GROUP BY s.region, c.segment ORDER BY s.region, c.segment" }]],
  ["sql: self join on a repeated key", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT a.order_id, b.order_id AS other FROM self a JOIN self b ON a.customer_id = b.customer_id ORDER BY a.order_id, b.order_id" }]],
  ["sql: text ordering by code point", 'words.csv', [wtypes, { type: 'CustomSql', sql: "SELECT w FROM self ORDER BY w" }]],
  ["sql: text ordering descending with nulls", 'words.csv', [wtypes, { type: 'CustomSql', sql: "SELECT w, n FROM self ORDER BY w DESC, n" }]],
  ["sql: text equality is case sensitive", 'words.csv', [wtypes, { type: 'CustomSql', sql: "SELECT w FROM self WHERE w = 'B'" }]],
  ["sql: text comparison and between", 'words.csv', [wtypes, { type: 'CustomSql', sql: "SELECT w FROM self WHERE w > 'a' AND w < 'z' ORDER BY w" }]],
  ["sql: text in list skips null rows", 'words.csv', [wtypes, { type: 'CustomSql', sql: "SELECT w, n FROM self WHERE w NOT IN ('a', 'b') ORDER BY n" }]],
  ["sql: group by text keys that differ in case", 'words.csv', [wtypes, { type: 'CustomSql', sql: "SELECT w, COUNT(*) AS c, SUM(f) AS s FROM self GROUP BY w ORDER BY w" }]],
  ["sql: sums over floats with nulls", 'words.csv', [wtypes, { type: 'CustomSql', sql: "SELECT n, f, f * 2 AS d, f + n AS t FROM self WHERE f IS NOT NULL ORDER BY n" }]],
  ["sql: order by two keys with ties keeps the input order", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT order_id, region, status FROM self ORDER BY region, status" }]],
  ["sql: order by a joined column with ties keeps the join order", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT s.order_id, s.region, c.name FROM self s JOIN customers c ON s.customer_id = c.customer_id ORDER BY s.region" }]],
  ["sql: left join ordered by a column with ties keeps the join order", 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT s.order_id, s.status, c.segment FROM self s LEFT JOIN customers c ON s.customer_id = c.customer_id ORDER BY s.status DESC, c.segment" }]],
  ["formula errors: an error cell in an input makes the result an error", 'orders.csv', [types, {type: "AddColumn", name: "gross", formula: "[qty] * [price]"}]],
  ["formula errors: remove errors after a formula", 'orders.csv', [types, {type: "AddColumn", name: "gross", formula: "[qty] * [price]"}, {type: "RemoveErrors", cols: ["gross"]}]],
  ["formula errors: keep errors after a formula", 'orders.csv', [types, {type: "AddColumn", name: "gross", formula: "[qty] * [price]"}, {type: "KeepErrors", cols: ["gross"]}]],
  ["formula errors: replace errors after a formula", 'orders.csv', [types, {type: "AddColumn", name: "gross", formula: "[qty] * [price]"}, {type: "ReplaceErrors", cols: ["gross"], value: "0"}]],
  ["formula errors: division by zero is an error", 'orders.csv', [types, {type: "AddColumn", name: "ratio", formula: "[qty] / ([qty] - 3)"}, {type: "RemoveErrors", cols: ["ratio"]}]],
  ["formula errors: division by zero replaced", 'orders.csv', [types, {type: "AddColumn", name: "ratio", formula: "[qty] / ([qty] - 3)"}, {type: "ReplaceErrors", cols: ["ratio"], value: "-1"}]],
  ["formula errors: square root and logarithm domains", 'orders.csv', [types, {type: "AddColumn", name: "root", formula: "Number.Sqrt([qty] - 3)"}, {type: "AddColumn", name: "log", formula: "Number.Log([qty] - 3)"}, {type: "KeepErrors", cols: ["root", "log"]}]],
  ["formula errors: remainder and whole division by zero", 'orders.csv', [types, {type: "AddColumn", name: "m", formula: "Number.Mod([qty], [qty] - 3)"}, {type: "AddColumn", name: "d", formula: "Number.IntegerDivide([qty], [qty] - 3)"}, {type: "ReplaceErrors", cols: ["m", "d"], value: "0"}]],
  ["formula errors: power that overflows", 'orders.csv', [types, {type: "AddColumn", name: "p", formula: "Number.Power([qty] * 1000, 200)"}, {type: "ReplaceErrors", cols: ["p"], value: "1"}]],
  ["formula errors: only the branch that is taken can fail", 'orders.csv', [types, {type: "AddColumn", name: "b", formula: "if [qty] > 3 then [price] * 2 else [qty] / 0"}]],
  ["formula errors: try otherwise hides the error", 'orders.csv', [types, {type: "AddColumn", name: "t", formula: "try [price] * 2 otherwise 0"}]],
  ["formula errors: and and or stop at the first answer", 'orders.csv', [types, {type: "AddColumn", name: "a", formula: "[qty] < 3 and ([qty] / 0 > 1)"}, {type: "AddColumn", name: "o", formula: "[qty] >= 3 or ([price] * 2 > 1)"}]],
  ["formula errors: coalesce sees through errors", 'orders.csv', [types, {type: "AddColumn", name: "c", formula: "Coalesce([price] * 2, 0)"}]],
  ["formula errors: a null argument stops the check before a later error", 'orders.csv', [types, {type: "AddColumn", name: "n", formula: "Number.Round([discount] + 1 / 0, 1)"}]],
  ["formula errors: errors travel through text and comparison", 'orders.csv', [types, {type: "AddColumn", name: "s", formula: "Text.From([price]) & \"-\" & Text.From([qty])"}, {type: "AddColumn", name: "g", formula: "[price] > 5"}, {type: "RemoveErrors", cols: ["g"]}]],
  ["division by a literal is exact division", 'orders.csv', [types, {type: "AddColumn", name: "tenth", formula: "[qty] / 10"}, {type: "AddColumn", name: "text", formula: "Text.From([qty] / 10)"}, {type: "AddColumn", name: "is_three_tenths", formula: "[qty] / 10 = 0.3"}]],
  ["whole division by a literal", 'orders.csv', [types, {type: "AddColumn", name: "w", formula: "Number.IntegerDivide([qty] * 7, 7)"}, {type: "AddColumn", name: "w3", formula: "Number.IntegerDivide([qty] * 3, 3)"}]],
  ["round then show the number as text", 'orders.csv', [types, {type: "RoundNumbers", cols: ["price"], digits: 1}, {type: "AddColumn", name: "t", formula: "Text.From([price])"}, {type: "AddColumn", name: "eq", formula: "[price] = 3.9"}]],
  ["percent of total divides exactly", 'orders.csv', [types, {type: "Window", op: "pct_of_total", col: "qty", partition: [], name: "share"}, {type: "AddColumn", name: "t", formula: "Text.From([share])"}]],
  ["equality of missing values follows the app", 'orders.csv', [types, {type: "AddColumn", name: "same", formula: "[discount] = [discount]"}, {type: "AddColumn", name: "zero", formula: "[discount] = 0"}, {type: "AddColumn", name: "not_zero", formula: "[discount] <> 0"}, {type: "AddColumn", name: "not_same", formula: "[discount] <> [discount]"}, {type: "AddColumn", name: "qty_disc", formula: "[qty] = [discount]"}, {type: "AddColumn", name: "in_list", formula: "[discount] in {0.1, 0.2}"}, {type: "AddColumn", name: "in_text", formula: "[status] in {\"shipped\", \"pending\"}"}]],
  ["equality of a number with text that is not a number", 'orders.csv', [types, {type: "AddColumn", name: "p", formula: "[price] = \"n/a\""}, {type: "AddColumn", name: "q", formula: "[qty] = [status]"}, {type: "AddColumn", name: "r", formula: "[qty] <> [status]"}]],
  ["ordering a text column against a number compares as text", 'orders.csv', [types, {type: "AddColumn", name: "t", formula: "Text.From([order_id] * 10)"}, {type: "AddColumn", name: "h", formula: "Text.From([qty] * 100)"}, {type: "AddColumn", name: "gt", formula: "[t] > 5"}, {type: "AddColumn", name: "le", formula: "[t] <= 50"}, {type: "AddColumn", name: "ge", formula: "[h] >= 300"}, {type: "AddColumn", name: "lt", formula: "5 < [t]"}, {type: "AddColumn", name: "eq", formula: "[t] = 50"}, {type: "AddColumn", name: "ne", formula: "[h] <> 300"}]],
  ["numeric group-by aggregations of text columns are empty", 'orders.csv', [types, {type: "ChangeType", onError: "error", changes: [{col: "qty", type: "text"}, {col: "price", type: "text"}]}, {type: "GroupBy", keys: ["region"], aggs: [{fn: "sum", col: "qty", name: "s"}, {fn: "mean", col: "qty", name: "m"}, {fn: "median", col: "price", name: "md"}, {fn: "std", col: "price", name: "sd"}, {fn: "var", col: "price", name: "vr"}, {fn: "percentile", col: "qty", p: 50, name: "p50"}, {fn: "count", col: "qty", name: "n"}, {fn: "min", col: "qty", name: "lo"}, {fn: "max", col: "qty", name: "hi"}]}]],
  ["numeric group-by aggregations of date and bool columns are empty", 'orders.csv', [types, {type: "AddColumn", name: "big", formula: "[qty] > 3"}, {type: "GroupBy", keys: ["region"], aggs: [{fn: "sum", col: "big", name: "s"}, {fn: "mean", col: "order_date", name: "m"}, {fn: "count", col: "big", name: "n"}]}]],
  ["pivot sum of text values is empty", 'orders.csv', [types, {type: "ChangeType", onError: "error", changes: [{col: "qty", type: "text"}]}, {type: "Pivot", on: "region", values: "qty", agg: "sum", index: ["status"]}]],
  ["pivot mean of text values is empty", 'orders.csv', [types, {type: "ChangeType", onError: "error", changes: [{col: "qty", type: "text"}]}, {type: "Pivot", on: "region", values: "qty", agg: "mean", index: ["status"]}]],
  ['sql: preview runs on the sample', 'orders.csv', [types, { type: 'CustomSql', sql: "SELECT region, COUNT(*) AS n FROM self GROUP BY region ORDER BY region" }], undefined, { mode: 'preview', previewRows: 5 }],
  ['window lead, percent of total and moving average', 'orders.csv', [types, { type: 'Window', op: 'lead', col: 'qty', partition: ['region'], n: 1, name: 'nxt' }, { type: 'Window', op: 'pct_of_total', col: 'qty', partition: ['region'], name: 'share' }, { type: 'Window', op: 'moving_avg', col: 'price', partition: ['region'], orderBy: 'order_id', n: 3, name: 'avg3' }]],
  ['group by median, first, last and concatenate', 'orders.csv', [types, { type: 'GroupBy', keys: ['region'], aggs: [{ fn: 'median', col: 'qty', name: 'med_qty' }, { fn: 'median', col: 'price', name: 'med_price' }, { fn: 'first', col: 'status', name: 'first_status' }, { fn: 'last', col: 'customer_id', name: 'last_cust' }, { fn: 'concat', col: 'customer_id', sep: ', ', name: 'custs' }] }]],
  ['merge inner', 'orders.csv', [{ type: 'Merge', right: 'customers', how: 'inner', on: [['customer_id', 'customer_id']] }]],
  ['merge right', 'orders.csv', [{ type: 'SelectColumns', cols: ['order_id', 'customer_id'] }, { type: 'Merge', right: 'customers', how: 'right', on: [['customer_id', 'customer_id']] }]],
  ['merge semi', 'orders.csv', [{ type: 'Merge', right: 'customers', how: 'semi', on: [['customer_id', 'customer_id']] }]],
  ['pivot mean, min and max', 'orders.csv', [types, { type: 'Pivot', on: 'status', values: 'qty', agg: 'mean', index: ['region'] }]],
  ['pivot min on prices', 'orders.csv', [types, { type: 'Pivot', on: 'region', values: 'price', agg: 'min', index: ['status'] }]],
  ['pivot max on quantities', 'orders.csv', [types, { type: 'Pivot', on: 'region', values: 'qty', agg: 'max', index: ['status'] }]],
  ['pivot first and last', 'orders.csv', [types, { type: 'Pivot', on: 'status', values: 'customer_id', agg: 'first', index: ['region'] }]],
  ['pivot last', 'orders.csv', [types, { type: 'Pivot', on: 'status', values: 'customer_id', agg: 'last', index: ['region'] }]],
  ['pivot median', 'orders.csv', [types, { type: 'Pivot', on: 'status', values: 'qty', agg: 'median', index: ['region'] }]],
  ['pivot count rows', 'orders.csv', [types, { type: 'Pivot', on: 'status', values: 'qty', agg: 'count_rows', index: ['region'] }]],
];

function wire(v) {
  if (v === null || v === undefined) return null;
  if (PQ.isErr(v)) return '#ERR';
  if (Object.prototype.toString.call(v) === '[object Date]') return { d: v.getTime() };
  return v;
}

function deepWire(v) {
  if (Array.isArray(v)) return v.map(deepWire);
  if (v && typeof v === 'object' && Object.prototype.toString.call(v) !== '[object Date]' && !PQ.isErr(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deepWire(x)]));
  return wire(v);
}

const files = {}, folders = {};
const folderOf = (name) => (name.startsWith('sales_') ? 'sales' : name.startsWith('monthly_') ? 'monthly' : '');
const register = (name, buf) => {
  PQ.Files.set(name, { id: name, name, size: buf.byteLength, mtime: 1, folder: folderOf(name), buf });
  files[name] = '@@/' + name;
  if (folderOf(name)) (folders[folderOf(name)] = folders[folderOf(name)] || []).push({ name, path: '@@/' + name });
};
for (const [name, text] of Object.entries(INPUTS)) register(name, new TextEncoder().encode(text).buffer);
for (const [name, bytes] of Object.entries(SOURCES.binary)) register(name, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const customers = { id: 'customers', name: 'customers', load: { target: 'none' }, steps: [{ id: 'c0', name: 'Source', kind: srcOf('customers.csv') }] };

const fixtures = [];
let refused = 0;
const q0 = { id: 'q0', name: 'q0', load: { target: 'none' }, steps: [CHECK.src, CHECK.ct].map((k, i) => ({ id: 's' + i, name: PQ.Steps.label(k.type), kind: k })) };
const ALL = CASES.map(([label, input, steps, csv, opts]) => ({ label, kinds: [srcOf(input, csv)].concat(steps), opts, optional: false }))
  .concat(SOURCES.cases.map(([label, kinds]) => ({ label, kinds, opts: undefined, optional: true })))
  .concat(CHECK.cases.map(([name, kind]) => ({ label: 'check: ' + name, kinds: Array.isArray(kind) && kind[0].type === 'Source' ? kind : [CHECK.src, CHECK.ct].concat(kind), opts: undefined, optional: true })));
const fuzzEntries = () => {
  const seeds = (process.env.FUZZ_SEEDS || '1,2,3').split(',').filter(Boolean).map(Number);
  const count = Number(process.env.FUZZ_COUNT || 60), steps = Number(process.env.FUZZ_STEPS || 3);
  const known = /unpivot_(keep_nulls|values_only)/;
  const out = [];
  for (const seed of seeds) {
    const { src, ct, cases, labels } = fuzzCases(root, { seed, count, steps });
    for (const [name, kinds] of cases) {
      const label = labels.get(name);
      if (known.test(label)) continue;
      out.push({ label: 'fuzz ' + name.slice(3) + ': ' + label, kinds: [src, ct].concat(kinds), opts: undefined, optional: true });
    }
  }
  return out;
};
if (!process.env.FUZZ_OFF) ALL.push(...fuzzEntries());
const skipped = [];
const FALLS_BACK = new Set(['check: unpivot', 'check: floe_unpivot', 'source: blank lines']);
const KNOWN_DIFFERENT = new Map([['fuzz 1_27: split_rows_number -> add_year -> groupby', 'min and max of a text column: Polars compares by character, the built-in engine in natural order (README, text sort order)'], ['check: unpivot_keep_nulls', 'unpivot of whole numbers and decimals types the value column number on Polars and any in the app'], ['check: unpivot_values_only', 'unpivot of whole numbers and decimals types the value column number on Polars and any in the app']]);
for (const { label, kinds, opts, optional } of ALL) {
  if (KNOWN_DIFFERENT.has(label)) { skipped.push(label + ' (' + KNOWN_DIFFERENT.get(label) + ')'); continue; }
  const mode = (opts && opts.mode) || 'full', previewRows = (opts && opts.previewRows) || 1000;
  const q = { id: 'q', name: 'q', load: { target: 'none' }, steps: kinds.map((k, i) => ({ id: 's' + i, name: i === 0 ? 'Source' : PQ.Steps.label(k.type), kind: k })) };
  const project = { settings: { previewRows, locale: 'en-US' }, params: [], queries: optional ? [q, customers, q0] : [q, customers] };
  E.setProject(project);
  E.clearCache();
  const r = E.evaluate('q', undefined, mode);
  const bad = r.states.findIndex((s) => s && s.ok === false);
  if (!r.table || bad >= 0) {
    if (optional) { skipped.push(label + ' (the built-in engine rejects it)'); continue; }
    throw new Error(label + ': built-in failed at step ' + ((bad >= 0 ? bad : r.failedAt) + 1) + ': ' + r.states[bad >= 0 ? bad : r.failedAt].error);
  }
  const low = PQ.Plan.lower(project, 'q', { files, folders });
  if (!low.ok) {
    if (optional) { skipped.push(label + ' (' + low.reason + ')'); continue; }
    refused++; console.warn('refused:', label, '—', low.reason); continue;
  }
  const names = r.table.schema().map((c) => c.name);
  const profiles = {}, distinct = {};
  for (const c of names) {
    profiles[c] = deepWire(E.profile(r.table, c));
    distinct[c] = deepWire(E.distinctValues(r.table, c, 1000));
  }
  fixtures.push({ name: label, mode, previewRows, plan: low.plan, expectError: FALLS_BACK.has(label), fuzz: label.startsWith('fuzz '), expected: { n: r.table.n, schema: r.table.schema(), rows: r.table.toRows(200).map((row) => row.map(wire)), profiles, distinct } });
}

const dateCorpus = () => {
  const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const patterns = ['%Y-%m-%d', '%Y/%m/%d', '%Y.%m.%d', '%d/%m/%Y', '%d.%m.%Y', '%d-%m-%Y', '%d/%m/%y', '%d.%m.%y', '%m/%d/%Y', '%m-%d-%Y', '%m.%d.%Y', '%m/%d/%y', '%d %b %Y', '%d-%b-%Y', '%b %d, %Y', '%B %d, %Y', '%d %B %Y', '%Y%m%d', '%d %b %y', '%b %Y', '%b %d %Y', '%B %d %Y', '%d-%b-%y', '%d %B, %Y'];
  const triples = [[2025, 1, 3], [2025, 12, 31], [1999, 2, 28], [2024, 2, 29], [2023, 2, 29], [2005, 7, 4], [1970, 1, 1], [2069, 9, 9], [2070, 10, 10], [1900, 3, 1], [2099, 11, 30], [2001, 4, 31], [25, 1, 5], [0, 1, 1]];
  const times = ['', ' 10:30', 'T10:30:45', ' 9:05:01 PM', ' 23:59:59.123', ' 7:5', 'T24:00', '  ', ' 10:30:45', ' 23:60', ' 24:00:00', ' 10:61', 'T10:30:45Z', ' 00:00:00', ' 12:00', ' 10:30:45 extra'];
  const wraps = [['', ''], [' ', ''], ['', ' '], ['\t', '\n'], ['\u00a0', '']];
  const fill = (pattern, y, m, d, padded) => pattern.replace('%Y', String(y).padStart(4, '0')).replace('%y', String(y % 100).padStart(2, '0')).replace('%B', LONG[m - 1]).replace('%b', SHORT[m - 1]).replace('%m', padded ? String(m).padStart(2, '0') : String(m)).replace('%d', padded ? String(d).padStart(2, '0') : String(d));
  const out = [null];
  for (const pattern of patterns) {
    for (const [y, m, d] of triples) {
      for (const padded of [true, false]) {
        const base = fill(pattern, y, m, d, padded);
        for (const time of times) for (const [l, r] of wraps) out.push(l + base + time + r);
      }
      out.push(fill(pattern, y, m, d, true).toLowerCase(), fill(pattern, y, m, d, true).toUpperCase());
    }
  }
  out.push('2001-13-01', '2025-1-5', '20250105', '2025-02-30', 'not a date', '', ' ', 'abc', '2025', '2025-1', '13/13/2025', '0/0/0', '2025-01-03x', 'x2025-01-03', '1/2/3', '-1-1-1', 'Jan', '3 Jan', 'Monday 3 January 2025', '99-1-2', '1/2/99 7:05', '2025-01-05T10:30:00Z', '2025-01-05 10:30:15.123', 'Jan. 5 2025', 'sept 5, 2025', '5-sept-2025', '31 dec 2025');
  return out;
};

const writeDateFixture = () => {
  const corpus = dateCorpus();
  const date = {}, datetime = {};
  for (const locale of ['en-US', 'de-DE', 'en-GB', 'fr-FR']) {
    const pick = (type) => corpus.map((s) => {
      if (s === null) return null;
      const v = PQ.cast(s, type, locale);
      return Object.prototype.toString.call(v) === '[object Date]' ? (type === 'date' ? Math.floor(v.getTime() / 86400000) : v.getTime()) : null;
    });
    date[locale] = pick('date');
    datetime[locale] = pick('datetime');
  }
  writeFileSync(join(dirname(out), 'dates.json'), JSON.stringify({ corpus, date, datetime }));
};

mkdirSync(dirname(out), { recursive: true });
const numberCorpus = () => {
  const base = ['0', '7', '-7', '+7', '12', '1234', '1,234', '1.234', '1,234.5', '1.234,5', '1 234,5', '1\u00a0234,5', '1,234,567.89', '1.234.567,89', '.5', ',5', '5.', '5,', '-.5', '-,5', '1e5', '1E-3', '1e+3', '1.5e3', '1,5e3', '0x1F', '0b11', '0o7', '(12)', '(1,234.5)', '-(12)', '12%', '1.5%', '(5%)', '$12', '€ 1.234,50', '£1,000', '¥5', '12-', '--5', '1..2', '1,,2', '1.2.3', '1,2,3', 'abc', 'NaN', 'Infinity', '-Infinity', '1_000', '١٢٣', '12abc', '-0', '00012', '1e400', '-1e400', '9007199254740993', '123456789012345678901234567890', '0.1', '.1e1', '1e', 'e5', '+', '-', '.', '%', '( )', '()', '(5', '5)', '1 2', '1 2 3', '12 345,6', '12.345,6', '12,345.6', '123,456', '123.456', '1,23', '1.23', '0,5', '0.5', '1,000,000', '1.000.000', '1.000,5', '1,000.5', '2.5', '-2.5', '0.5', '-0.5', '1.5', '2,5', '-2,5', '3.4999999', '1e-7', '12e3', '1 000', '1 000.5', '- 5', '+ 5', '5 -', '5 %', '$ 5', '5 $', '$-5', '-$5', '($5)', '(5)%', '1,2,3,4', '1.2.3.4', '12,34,567', '٣', '1e1e1', '0.000001', '1234567890123', '99999999999999999999', '-99999999999999999999'];
  const wraps = [['', ''], [' ', ''], ['', ' '], ['\t', '\n'], ['\u00a0', '\u00a0']];
  const out = [null, ''];
  for (const b of base) for (const [l, r] of wraps) out.push(l + b + r);
  return out;
};

const writeNumberFixture = () => {
  const corpus = numberCorpus();
  const number = {}, int = {};
  for (const locale of ['en-US', 'de-DE', 'en-GB', 'fr-FR']) {
    const pick = (type) => corpus.map((s) => {
      if (s === null) return null;
      const v = PQ.cast(s, type, locale);
      return typeof v === 'number' ? v : null;
    });
    number[locale] = pick('number');
    int[locale] = pick('int');
  }
  const words = ['true', 'false', 'yes', 'no', 'y', 'n', '1', '0', 'wahr', 'falsch', 'vrai', 'faux', 'oui', 'non', 't', 'f', 'on', 'off', 'si', 'ja', 'nein', '2', '-1', '1.0', '00', 'maybe', 'TRUE', 'True', 'tRuE', 'YES', 'Yes', 'N', 'FALSE', 'Wahr', 'FAUX', '\u0131', 'İ', 'ＴＲＵＥ', 'yes!', 'truee'];
  const bools = [];
  for (const w of words) for (const [l, r] of [['', ''], [' ', ''], ['', ' '], ['\t', '\n'], ['\u00a0', '\u00a0'], ['\ufeff', '']]) bools.push(l + w + r);
  bools.push('', ' ', null);
  const bool = bools.map((s) => { if (s === null) return null; const v = PQ.cast(s, 'bool', 'en-US'); return typeof v === 'boolean' ? v : null; });
  writeFileSync(join(dirname(out), 'numbers.json'), JSON.stringify({ corpus, number, int, bools, bool }));
};

writeDateFixture();
writeNumberFixture();
writeFileSync(out, JSON.stringify({ version: PQ.VERSION, inputs: INPUTS, inputsHex: Object.fromEntries(Object.entries(SOURCES.binary).map(([k, v]) => [k, Buffer.from(v).toString('hex')])), fixtures }, null, 1));
console.log('[fixtures] ' + fixtures.length + ' written, ' + refused + ' refused, ' + skipped.length + ' of the export check cases not lowered or rejected by the built-in engine → ' + out);
if (process.env.FIXTURES_VERBOSE) skipped.forEach((x) => console.log('  skipped: ' + x));
if (refused) process.exit(1);
