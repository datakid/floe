(function () {
  const PQ = self.PQ, UI = PQ.UI;
  const T = self.__TAURI__;
  const inv = (c, a) => T.core.invoke(c, a);
  const N = (UI.NativeEngine = { ready: false, info: null, results: new Set(), disabled: false, gen: 0 });
  const schemas = new Map();
  const totals = new Map();

  N.available = () => N.ready && !N.disabled;
  N.status = () => ({ ready: N.available(), polars: N.info && N.info.polars, version: N.info && N.info.version });

  const loadScript = (src, test) => (test() ? Promise.resolve() : new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error(src + ' failed to load')); document.head.appendChild(s); }));

  N.init = async function () {
    if (!PQ.Platform.native) return false;
    try {
      const s = await inv('engine_status');
      if (!s || !s.available || !s.info) return false;
      await Promise.all([loadScript('vendor/arrow.es2015.min.js', () => !!self.Arrow), loadScript('js/plan.js', () => !!PQ.Plan)]);
      N.info = s.info;
      N.ready = true;
      N.disabled = localStorage.getItem('floe.nativeEngine') === 'off';
    } catch (e) { console.warn('Polars engine unavailable', e); }
    return N.ready;
  };

  function filesMap() {
    const m = {};
    (UI.App.files || []).forEach((f) => { if (f.path) m[f.id] = f.path; });
    return m;
  }
  function folderMap() {
    const m = {};
    (UI.App.files || []).forEach((f) => { if (f.path && f.folder) (m[f.folder] = m[f.folder] || []).push({ name: f.name, path: f.path }); });
    return m;
  }
  function lower(project, qid, upto) {
    const r = PQ.Plan.lower(project, qid, { upto, files: filesMap(), folders: folderMap() });
    UI.Engine.nativeReason = r.ok ? null : r.reason;
    return r;
  }
  const pending = new WeakMap();

  N.shouldRun = function (op, msg, project) {
    if (!N.available()) { UI.Engine.nativeReason = N.disabled ? 'Polars is turned off' : null; return false; }
    if (op === 'page' || op === 'profile' || op === 'distinct' || op === 'find') return N.results.has(msg.resultId);
    if (op === 'evaluate') {
      if (msg.draft) return false;
      const r = lower(project, msg.qid, msg.upto);
      if (r.ok) pending.set(msg, r.plan);
      return r.ok;
    }
    if (op === 'exportQuery') {
      if (!['csv', 'xlsx', 'parquet', 'arrow'].includes(msg.format)) return false;
      const r = lower(project, msg.qid);
      if (r.ok) pending.set(msg, r.plan);
      return r.ok;
    }
    return false;
  };

  const ERR = '__err_';
  const SAFE_MAX = BigInt(Number.MAX_SAFE_INTEGER);
  function decodePage(buf, schema) {
    const table = Arrow.tableFromIPC(new Uint8Array(buf));
    const cols = schema.map((c) => table.getChild(c.name));
    const errCols = schema.map((c) => table.getChild(ERR + c.name));
    const rows = new Array(table.numRows);
    for (let r = 0; r < table.numRows; r++) {
      const row = new Array(schema.length);
      for (let c = 0; c < schema.length; c++) {
        const t = schema[c].type;
        if (errCols[c] && errCols[c].get(r)) { row[c] = { __err: 'Cannot convert to ' + (PQ.TYPES[t] || PQ.TYPES.any).label }; continue; }
        let v = cols[c] ? cols[c].get(r) : null;
        if (v === undefined) v = null;
        if (v !== null) {
          if (typeof v === 'bigint') v = t === 'date' || t === 'datetime' || (v >= -SAFE_MAX && v <= SAFE_MAX) ? Number(v) : v.toString();
          if (t === 'date' || t === 'datetime') v = new Date(typeof v === 'number' ? v : Number(v));
          else if (typeof v === 'object' && !(v instanceof Date)) v = String(v);
        }
        row[c] = v;
      }
      rows[r] = row;
    }
    return rows;
  }

  function page(gen, resultId, offset, count, schema = schemas.get(resultId)) {
    if (!schema) throw new Error('Polars result expired. Run the query again.');
    return invoke(gen, 'engine_page', { resultId, offset, count }).then((buf) => decodePage(guard(gen, buf), schema));
  }

  const waiters = new Set();
  const cancelledError = () => { const e = new Error('Cancelled by user'); e.cancelled = true; return e; };
  function invoke(gen, cmd, args) {
    if (gen !== N.gen) return Promise.reject(cancelledError());
    return new Promise((resolve, reject) => {
      const stop = () => reject(cancelledError());
      waiters.add(stop);
      inv(cmd, args).then((v) => { waiters.delete(stop); if (gen !== N.gen) stop(); else resolve(v); }, (e) => { waiters.delete(stop); if (gen !== N.gen) stop(); else reject(e); });
    });
  }

  function guard(gen, v) {
    if (gen !== N.gen) { const e = new Error('Cancelled by user'); e.cancelled = true; throw e; }
    return v;
  }

  const FIND_PAGE = 5000;
  async function find(gen, msg) {
    const schema = schemas.get(msg.resultId), q = String(msg.text || '').toLowerCase();
    if (!schema) throw new Error('Polars result expired. Run the query again.');
    const w = schema.length, total = (totals.get(msg.resultId) || 0) * w, step = msg.dir < 0 ? -1 : 1;
    if (!q || !total) return { hit: null };
    let i = msg.r * w + msg.c, loaded = -1, rows = [];
    for (let k = 0; k < total; k++) {
      i = (i + step + total) % total;
      const c = i % w, r = (i - c) / w, p = Math.floor(r / FIND_PAGE);
      if (p !== loaded) { rows = await page(gen, msg.resultId, p * FIND_PAGE, FIND_PAGE, schema); loaded = p; }
      const v = rows[r - p * FIND_PAGE][c];
      if (v === null || v === undefined || PQ.isErr(v)) continue;
      if (String(PQ.fmtValue(v, schema[c].type)).toLowerCase().includes(q)) return { hit: { r, c } };
    }
    return { hit: null };
  }

  N.call = async function (op, msg) {
    const gen = N.gen;
    if (op === 'evaluate') {
      const plan = pending.get(msg); pending.delete(msg);
      const project = UI.Engine.lastProject;
      const r = await invoke(gen, 'engine_call', { op: 'evaluate', args: { plan, mode: msg.mode || 'preview', previewRows: project.settings.previewRows } });
      const firstPage = guard(gen, await page(gen, r.resultId, 0, 200, r.schema));
      N.results.add(r.resultId);
      schemas.set(r.resultId, r.schema);
      totals.set(r.resultId, r.n);
      while (N.results.size > 12) { const old = N.results.values().next().value; N.results.delete(old); schemas.delete(old); totals.delete(old); }
      const q = project.queries.find((x) => x.id === msg.qid);
      const upto = msg.upto === undefined || msg.upto === null ? q.steps.length - 1 : msg.upto;
      const states = q.steps.slice(0, upto + 1).map((s, i) => (i === upto ? { ok: true, rows: r.n, cols: r.schema.length, schema: r.schema, ms: r.ms, cached: false, truncated: r.truncated } : { ok: true, rows: 0, cols: 0, ms: 0, cached: false, native: true }));
      const out = { resultId: r.resultId, n: r.n, schema: r.schema, quality: r.quality, states, ms: r.ms, truncated: r.truncated, failedAt: -1, fp: null, engine: 'polars', note: 'Polars runs the whole query at once, so row counts are shown for the selected step only.' };
      out.firstPage = firstPage;
      let derived = null;
      out.suggestions = [];
      out.fp = null;
      out.derive = () => derived || (derived = UI.Engine.callWorker('evaluate', { qid: msg.qid, upto: msg.upto, mode: 'preview' }).then((x) => { out.fp = x.fp || null; out.suggestions = x.suggestions || []; return out; }, () => out));
      return out;
    }
    if (op === 'exportQuery') {
      const plan = pending.get(msg); pending.delete(msg);
      const q = UI.Engine.lastProject.queries.find((x) => x.id === msg.qid);
      const ext = msg.format === 'arrow' ? 'arrow' : msg.format;
      const path = await invoke(gen, 'pick_save', { defaultName: PQ.snake(q.name) + '.' + ext });
      if (!path) { const e = new Error('Cancelled'); e.cancelled = true; throw e; }
      const r = await invoke(gen, 'engine_call', { op: 'export', args: { plan, format: msg.format, path, sheet: q.name } });
      return { rows: r.rows, path, written: true };
    }
    if (op === 'page') return { rows: await page(gen, msg.resultId, msg.offset, msg.count) };
    if (op === 'find') return find(gen, msg);
    if (op === 'profile') return invoke(gen, 'engine_call', { op: 'profile', args: { resultId: msg.resultId, col: msg.col } });
    if (op === 'distinct') {
      return invoke(gen, 'engine_call', { op: 'distinct', args: { resultId: msg.resultId, col: msg.col } }).then((r) => {
        const col = (schemas.get(msg.resultId) || []).find((c) => c.name === msg.col);
        const label = (PQ.TYPES[col && col.type] || PQ.TYPES.any).label;
        r.values.forEach((x) => { if (x.value && x.value.__err === true) x.value = { __err: 'Cannot convert to ' + label }; });
        return r;
      });
    }
    throw new Error('Polars: unsupported op ' + op);
  };

  N.explain = async function (qid, upto) {
    const gen = N.gen;
    const r = lower(UI.Engine.lastProject, qid, upto);
    if (!r.ok) return { reason: r.reason };
    return invoke(gen, 'engine_call', { op: 'explain', args: { plan: r.plan } });
  };

  N.cancel = function () { N.gen++; waiters.forEach((stop) => stop()); waiters.clear(); if (N.ready) inv('engine_cancel').catch(() => {}); };
  N.setEnabled = function (on) { N.disabled = !on; try { localStorage.setItem('floe.nativeEngine', on ? 'on' : 'off'); } catch (e) { } };
})();
