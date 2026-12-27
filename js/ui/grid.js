(function () {
  const PQ = self.PQ, UI = PQ.UI, h = UI.h;
  const PAGE = 200, RN_W = 56, MAX_PAGES = 60, PAD_ROWS = 12, PAD_COLS = 2;
  function box(cls, width, text) {
    const el = document.createElement('div');
    el.className = cls;
    if (width !== null) el.style.width = width + 'px';
    if (text !== undefined) el.textContent = text;
    return el;
  }

  class Grid {
    constructor(el, opts) {
      this.el = el; this.opts = opts || {};
      this.result = null; this.pages = new Map(); this.loading = new Set();
      this.widths = new Map(); this.sel = new Set(); this.focus = null;
      this.rowH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--grid-row')) || 26;
      this.inner = h('div.g-inner');
      this.head = h('div.g-head');
      this.body = h('div.g-body');
      this.inner.append(this.head, this.body);
      el.appendChild(this.inner);
      el.tabIndex = 0;
      let raf = 0;
      el.addEventListener('scroll', () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; this.scrolled(); }); }, { passive: true });
      el.addEventListener('keydown', (e) => this.keys(e));
      new ResizeObserver(() => this.paint()).observe(el);
      this.body.addEventListener('mousedown', (e) => {
        const td = e.target.closest('.g-td'); if (!td) return;
        this.focus = { r: +td.dataset.r, c: +td.dataset.c }; this.el.focus(); this.paint();
      });
      this.body.addEventListener('contextmenu', (e) => {
        const td = e.target.closest('.g-td'); if (!td) return;
        e.preventDefault();
        this.focus = { r: +td.dataset.r, c: +td.dataset.c }; this.paint();
        const col = this.result.schema[this.focus.c];
        const v = this.value(this.focus.r, this.focus.c);
        this.opts.onCellMenu && this.opts.onCellMenu(col, v, e.clientX, e.clientY);
      });
    }
    setResult(res, keepScroll) {
      const sameShape = this.result && res && this.result.schema.map((c) => c.name).join('|') === res.schema.map((c) => c.name).join('|');
      this.result = res;
      this.pages = new Map(); this.loading = new Set();
      if (res && res.firstPage) this.pages.set(0, res.firstPage);
      if (!sameShape) { this.sel = new Set([...this.sel].filter((n) => res && res.schema.some((c) => c.name === n))); }
      if (!keepScroll && !sameShape) { this.el.scrollTop = 0; this.el.scrollLeft = 0; this.focus = null; }
      this.renderHead();
      this.paint();
    }
    width(name, type) {
      if (this.widths.has(name)) return this.widths.get(name);
      const base = Math.max(90, Math.min(260, name.length * 7.5 + 70));
      return type === 'bool' ? Math.max(base, 90) : type === 'date' ? Math.max(base, 110) : type === 'datetime' ? Math.max(base, 160) : base;
    }
    totalWidth() { return RN_W + (this.result ? this.result.schema.reduce((s, c) => s + this.width(c.name, c.type), 0) : 0); }
    setSelection(names) { this.sel = new Set(names); this.renderHead(); this.paint(); }
    scrollToColumn(name) {
      if (!this.result) return;
      let x = RN_W;
      for (const c of this.result.schema) { if (c.name === name) break; x += this.width(c.name, c.type); }
      this.el.scrollLeft = Math.max(0, x - RN_W - 40);
      this.paint();
    }

    renderHead() {
      UI.clear(this.head);
      if (!this.result) return;
      const r = this.result;
      this.head.style.width = this.totalWidth() + 'px';
      this.head.appendChild(h('div.g-rownum-h', { style: { width: RN_W + 'px', flex: 'none' } }));
      r.schema.forEach((c, i) => {
        const q = r.quality ? r.quality[i] : null;
        const n = r.n || 1;
        const pct = (x) => (x / n) * 100;
        const th = h('div.g-th', { class: this.sel.has(c.name) ? 'sel' : '', style: { width: this.width(c.name, c.type) + 'px' }, title: c.name + ' · ' + PQ.TYPES[c.type].label, role: 'columnheader', tabindex: -1 },
          h('div.th-top',
            UI.typeChip(c.type, { class: c.type === 'any' ? 'any' : '', title: 'Change type (' + PQ.TYPES[c.type].label + ')', on: { click: (e) => { e.stopPropagation(); this.opts.onTypeMenu && this.opts.onTypeMenu(c, e.currentTarget); } } }),
            h('span.th-name', c.name),
            this.opts.filtered && this.opts.filtered(c.name) ? UI.icon('fa-filter', 'th-filter') : null,
            h('button.th-menu', { 'aria-label': 'Column menu for ' + c.name, on: { click: (e) => { e.stopPropagation(); let btn = e.currentTarget; if (!this.sel.has(c.name)) { this.sel = new Set([c.name]); this.renderHead(); btn = [...this.head.querySelectorAll('button.th-menu')].find((b) => b.getAttribute('aria-label') === 'Column menu for ' + c.name) || btn; btn.focus(); this.opts.onSelect && this.opts.onSelect([...this.sel]); } this.opts.onColMenu && this.opts.onColMenu(c, btn); } } }, UI.icon('fa-caret-down'))),
          q ? h('div.quality', { title: 'Valid ' + PQ.fmtInt(q.valid) + ' · Error ' + PQ.fmtInt(q.error) + ' · Empty ' + PQ.fmtInt(q.empty) }, h('span.qv', { style: { width: pct(q.valid) + '%' } }), h('span.qe', { style: { width: pct(q.error) + '%' } }), h('span.qn', { style: { width: pct(q.empty) + '%' } })) : null,
          q ? h('div.quality-txt', h('span', Math.round(pct(q.valid)) + '% valid'), q.error ? h('span.e', PQ.fmtInt(q.error) + ' err') : null, q.empty ? h('span', Math.round(pct(q.empty)) + '% empty') : null) : null,
          h('div.resize', { on: { pointerdown: (e) => this.startResize(e, c), click: (e) => e.stopPropagation(), dblclick: (e) => { e.stopPropagation(); this.autoFit(c, i); } } }));
        th.addEventListener('click', (e) => {
          if (e.shiftKey && this.sel.size) {
            const names = r.schema.map((x) => x.name), last = [...this.sel].pop();
            const a = names.indexOf(last), b = i;
            for (let k = Math.min(a, b); k <= Math.max(a, b); k++) this.sel.add(names[k]);
          } else if (e.ctrlKey || e.metaKey) { if (this.sel.has(c.name)) this.sel.delete(c.name); else this.sel.add(c.name); }
          else this.sel = new Set([c.name]);
          this.renderHead(); this.paint();
          this.opts.onSelect && this.opts.onSelect([...this.sel]);
        });
        th.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          if (!this.sel.has(c.name)) { this.sel = new Set([c.name]); this.renderHead(); this.paint(); this.opts.onSelect && this.opts.onSelect([...this.sel]); }
          this.opts.onColMenu && this.opts.onColMenu(c, { getBoundingClientRect: () => ({ left: e.clientX, bottom: e.clientY, right: e.clientX }) });
        });
        this.head.appendChild(th);
      });
    }
    startResize(e, c) {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      const x0 = e.clientX, w0 = this.width(c.name, c.type);
      let raf = 0, last = x0;
      const move = (ev) => { last = ev.clientX; if (raf) return; raf = requestAnimationFrame(() => { raf = 0; this.widths.set(c.name, Math.max(50, w0 + last - x0)); this.renderHead(); this.paint(true); }); };
      const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); };
      addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
    }
    autoFit(c, i) {
      const page = this.pages.get(0) || [];
      let w = c.name.length * 7.5 + 70;
      page.slice(0, 200).forEach((row) => { const t = UI.cellText(row[i], c.type).text; w = Math.max(w, t.length * 7 + 20); });
      this.widths.set(c.name, Math.min(600, w)); this.renderHead(); this.paint(true);
    }
    value(r, c) {
      const p = this.pages.get(Math.floor(r / PAGE));
      const row = p && p[r % PAGE];
      return row ? row[c] : undefined;
    }
    async fetchPage(pi) {
      if (this.loading.has(pi) || !this.result) return;
      if (this.pages.has(pi)) {
        const rows = this.pages.get(pi);
        this.pages.delete(pi); this.pages.set(pi, rows);
        return;
      }
      const res = this.result;
      this.loading.add(pi);
      try {
        const { rows } = await UI.Engine.call('page', { resultId: res.resultId, offset: pi * PAGE, count: PAGE });
        if (this.result !== res) return;
        this.pages.set(pi, rows);
        for (const k of this.pages.keys()) {
          if (this.pages.size <= MAX_PAGES) break;
          if (k !== 0 && k !== pi) this.pages.delete(k);
        }
        this.paint(true);
      } catch (e) { if (this.result === res && /expired/i.test(e.message) && this.opts.onExpired) this.opts.onExpired(); }
      finally { if (this.result === res) this.loading.delete(pi); }
    }
    metrics() {
      const headH = this.head.offsetHeight, vh = this.el.clientHeight;
      const virt = (this.result ? this.result.n : 0) * this.rowH, height = Math.min(virt, 12e6);
      const k = virt > height ? (headH + virt - vh) / Math.max(1, headH + height - vh) : 1;
      return { headH, vh, height, k, top: this.el.scrollTop * k };
    }
    reveal(r, c) {
      if (!this.result) return;
      this.focus = { r: Math.max(0, Math.min(this.result.n - 1, r)), c: Math.max(0, Math.min(this.result.schema.length - 1, c)) };
      const m = this.metrics(), y = this.focus.r * this.rowH;
      if (y < m.top) this.el.scrollTop = y / m.k;
      else if (y + m.headH + this.rowH > m.top + m.vh) this.el.scrollTop = (y + m.headH + this.rowH - m.vh) / m.k;
      let x = RN_W;
      for (let i = 0; i < this.focus.c; i++) x += this.width(this.result.schema[i].name, this.result.schema[i].type);
      const col = this.result.schema[this.focus.c], w = this.width(col.name, col.type);
      if (x - RN_W < this.el.scrollLeft) this.el.scrollLeft = x - RN_W;
      else if (x + w > this.el.scrollLeft + this.el.clientWidth) this.el.scrollLeft = x + w - this.el.clientWidth;
      this.paint();
    }
    scrolled() {
      const w = this.win, r = this.result;
      if (!r || !w || w.k !== 1) { this.paint(); return; }
      const top = Math.max(0, this.el.scrollTop - w.headH), left = this.el.scrollLeft;
      const rowsFit = Math.floor(top / this.rowH) >= w.r0 && Math.min(r.n, Math.ceil((top + this.el.clientHeight) / this.rowH)) <= w.r1;
      const colsFit = left >= w.x0 && Math.min(w.tw, left + this.el.clientWidth) <= w.x1;
      if (!rowsFit || !colsFit) this.paint();
    }
    paint() {
      const r = this.result;
      if (!r) { this.win = null; this.body.replaceChildren(); return; }
      const total = r.n;
      const tw = this.totalWidth();
      const m = this.metrics();
      this.body.style.height = m.height + 'px';
      this.body.style.width = tw + 'px';
      this.inner.style.width = tw + 'px';
      const top = Math.max(0, m.top - m.headH), vh = m.vh, shift = this.el.scrollTop - m.top;
      let r0 = Math.max(0, Math.floor(top / this.rowH) - PAD_ROWS);
      r0 -= r0 % 2;
      const r1 = Math.min(total, Math.ceil((top + vh) / this.rowH) + PAD_ROWS);
      const left = this.el.scrollLeft, vw = this.el.clientWidth;
      const xs = []; let x = RN_W;
      r.schema.forEach((c) => { const w = this.width(c.name, c.type); xs.push([x, w]); x += w; });
      let c0 = 0; while (c0 < xs.length && xs[c0][0] + xs[c0][1] < left) c0++;
      let c1 = c0; while (c1 < xs.length && xs[c1][0] < left + vw) c1++;
      c0 = Math.max(0, c0 - PAD_COLS); c1 = Math.min(xs.length, c1 + PAD_COLS);
      this.win = { r0, r1, k: m.k, headH: m.headH, tw, x0: c0 > 0 ? xs[c0][0] : 0, x1: c1 < xs.length ? xs[c1][0] : tw };
      for (let p = Math.floor(r0 / PAGE); p <= Math.floor(Math.max(r0, r1 - 1) / PAGE); p++) this.fetchPage(p);
      const frag = document.createDocumentFragment();
      for (let row = r0; row < r1; row++) {
        const rowEl = box('g-row', tw);
        rowEl.style.top = row * this.rowH + shift + 'px';
        rowEl.appendChild(box('g-rownum', null, String(row + 1)));
        if (c0 > 0) rowEl.appendChild(box('g-gap', xs[c0][0] - RN_W));
        const page = this.pages.get(Math.floor(row / PAGE));
        const cells = page && page[row % PAGE];
        for (let c = c0; c < c1; c++) {
          const col = r.schema[c];
          let text, cls = '', title;
          if (!cells) { text = '···'; cls = 'loading'; }
          else { const ct = UI.cellText(cells[c], col.type); text = ct.text; cls = ct.cls; title = ct.title; }
          const td = box('g-td ' + cls + (this.sel.has(col.name) ? ' sel' : '') + (this.focus && this.focus.r === row && this.focus.c === c ? ' focus' : ''), xs[c][1], text);
          td.dataset.r = row; td.dataset.c = c;
          const tip = title || (text && text.length > 18 ? text : null);
          if (tip) td.dataset.tip = tip;
          rowEl.appendChild(td);
        }
        frag.appendChild(rowEl);
      }
      this.body.replaceChildren(frag);
    }
    keys(e) {
      if (!this.result || !this.focus) return;
      const { r, c } = this.focus;
      const mv = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], PageDown: [20, 0], PageUp: [-20, 0] }[e.key];
      if (mv) {
        e.preventDefault();
        this.reveal(r + mv[0], c + mv[1]);
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        const home = e.key === 'Home';
        this.reveal(e.ctrlKey || e.metaKey ? (home ? 0 : this.result.n - 1) : r, home ? 0 : this.result.schema.length - 1);
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'c') {
        if (window.getSelection && String(window.getSelection())) return;
        e.preventDefault();
        const v = this.value(r, c);
        UI.copy(UI.cellText(v, this.result.schema[c].type).text);
      }
    }
  }
  UI.Grid = Grid;
})();
