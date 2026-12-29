// Runs the app's real <script> in a sandbox with a fake browser, then checks results.
// Usage: node tests/run-tests.js <file.html> [--expect-baseline]
const fs = require('fs'), vm = require('vm');
const file = process.argv[2];
const html = fs.readFileSync(file, 'utf8');
const SCRIPT = html.split('<script>')[1].split('</script>')[0];
const FIXED_NOW = new Date(2026, 10, 27, 12, 0, 0); // 27 Nov 2026, noon local

function makeEl() {
  const el = { innerHTML: '', value: '', textContent: '', style: {}, classList: { toggle() {} },
    appendChild() {}, remove() {}, click() {}, select() {}, querySelector: () => makeEl() };
  return el;
}
function boot(storage, opts = {}) {
  const script = opts.script || SCRIPT;
  const els = {};
  const get = (sel) => (els[sel] = els[sel] || makeEl());
  const alerts = [];
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(FIXED_NOW.getTime()); }
    static now() { return FIXED_NOW.getTime(); }
  }
  const ls = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => { if (opts.failWrites) throw new Error('QuotaExceededError'); storage.set(k, String(v)); },
    removeItem: (k) => storage.delete(k),
  };
  const ctx = {
    console: { log() {}, warn() {} }, Date: FakeDate, Math, JSON, Number, String, Array, Object, Set, isNaN, parseInt, parseFloat, isFinite, setTimeout: () => {},
    localStorage: ls,
    document: { querySelector: get, getElementById: (id) => get('#' + id), createElement: () => makeEl(), body: { appendChild() {} }, execCommand: () => true, title: '' },
    navigator: opts.navigator || {}, location: opts.location, history: { replaceState() {} }, fetch: opts.fetch, alert: (m) => alerts.push(String(m)), confirm: opts.confirm || (() => true), prompt: () => '', scrollTo() {},
    Blob: function () {}, URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
  };
  vm.createContext(ctx);
  let crash = null;
  try { vm.runInContext(script, ctx); } catch (e) { crash = e; }
  const run = (code) => vm.runInContext(code, ctx);
  return { ctx, els, alerts, crash, run, app: () => get('#app').innerHTML, bar: () => get('#bar').innerHTML };
}

const isDev = html.includes("const DEV=true");
const KEY = isDev ? 'optjournal.dev' : 'optjournal.v1';
const results = [];
const check = (name, cond, detail = '') => results.push({ name, pass: !!cond, detail });
const T = (o) => Object.assign({ id: 'x' + Math.random().toString(36).slice(2, 7), ticker: 'TST', type: 'call', strike: 100, exp: '2026-11-21', date: '2026-11-17', time: '10:00', tags: [], notes: '', plan: 0 }, o);
const seed = (trades, extra = {}) => new Map([[KEY, JSON.stringify(Object.assign({ trades }, extra))]]);

// ---- P&L test cases T1-T8 (section A) ----
const cases = [
  ['T1 simple win', { qty: 2, entry: 1.5, fees: 1.3, sells: [{ id: 'a', qty: 2, price: 2.25, fees: 1.3, date: '2026-11-18' }] }, 147.40, 48.92],
  ['T2 simple loss', { qty: 5, entry: 0.8, fees: 3.25, sells: [{ id: 'a', qty: 5, price: 0.35, fees: 3.25, date: '2026-11-18' }] }, -231.50, -57.41],
  ['T3 partial exits', { qty: 10, entry: 1, fees: 6.5, sells: [{ id: 'a', qty: 4, price: 1.5, fees: 2.6, date: '2026-11-18' }, { id: 'b', qty: 6, price: 0.7, fees: 3.9, date: '2026-11-19' }] }, 7.00, 0.70],
  ['T4 partial open', { qty: 10, entry: 2, fees: 6.5, sells: [{ id: 'a', qty: 3, price: 3, fees: 1.95, date: '2026-11-18' }] }, 296.10, 49.19],
  ['T5 expired worthless', { qty: 3, entry: 0.5, fees: 1.95, sells: [{ id: 'a', qty: 3, price: 0, fees: 0, date: '2026-11-21' }] }, -151.95, -100],
  ['T6 partial then expire', { qty: 4, entry: 1.2, fees: 2.6, sells: [{ id: 'a', qty: 2, price: 2, fees: 1.3, date: '2026-11-18' }, { id: 'b', qty: 2, price: 0, fees: 0, date: '2026-11-21' }] }, -83.90, -17.38],
  ['T7 break-even before fees', { qty: 1, entry: 1, fees: 0.65, sells: [{ id: 'a', qty: 1, price: 1, fees: 0.65, date: '2026-11-18' }] }, -1.30, -1.29],
  ['T8 floating point', { qty: 3, entry: 0.07, fees: 0, sells: [{ id: 'a', qty: 3, price: 0.1, fees: 0, date: '2026-11-18' }] }, 9.00, 42.86],
];
for (const [name, t, pnl, pct] of cases) {
  const b = boot(seed([T(t)]));
  const c = b.run('calc(S.trades[0])');
  check(name, Math.abs(c.pnl - pnl) < 0.005 && Math.abs(c.pct - pct) < 0.01, `pnl ${c.pnl.toFixed(2)} pct ${c.pct.toFixed(2)}`);
}

// ---- #2 restore of a malformed backup must not brick the app ----
{
  const st = seed([T({ qty: 1, entry: 1, fees: 0, sells: [] })]);
  const before = st.get(KEY);
  const b = boot(st);
  b.els['#rst'] = Object.assign(b.els['#rst'] || {}, { value: '{"trades":[{"id":"x","qty":1,"entry":1}]}' });
  b.run("$('#rst').value='{\"trades\":[{\"id\":\"x\",\"qty\":1,\"entry\":1}]}';try{doRestore()}catch(e){}");
  const b2 = boot(st);
  check('#2 bad restore rejected, app still loads', !b2.crash && st.get(KEY) === before, b2.crash ? 'crash on reload: ' + b2.crash.message : (st.get(KEY) === before ? '' : 'data replaced'));
}
// ---- Compatibility: a real v1-style backup (incl. a blank sale date the old app allowed) restores, and undo works ----
if (isDev) {
  const v1backup = JSON.stringify({ trades: [
    T({ id: 'r1', ticker: 'NVDA', qty: 15, entry: 0.84, fees: 0.6, sells: [{ id: 's1', qty: 10, price: 1.2, fees: 0.4, date: '2026-10-06' }, { id: 's2', qty: 5, price: 0.5, fees: 0.2, date: '' }], tags: ['FOMO'], plan: -1 }),
  ], notes: { '2026-10-06': { mood: 4, plan: 'x', review: '', followed: 1 } }, rules: { maxLoss: 300, maxTrades: 3, goal: null }, customTags: ['Late entry'] });
  const st = seed([T({ id: 'cur1', qty: 1, entry: 1, fees: 0, sells: [] })]);
  const before = st.get(KEY);
  const b = boot(st);
  b.run(`$('#rst').value=${JSON.stringify(v1backup)};doRestore()`);
  const after = JSON.parse(st.get(KEY));
  check('Compat: real v1 backup restores (blank sale date kept, notes/rules/tags kept)', after.trades.length === 1 && after.trades[0].sells.length === 2 && after.rules.maxLoss === 300 && after.customTags[0] === 'Late entry' && after.notes['2026-10-06'].mood === 4, b.alerts.join(' | ').slice(0, 80));
  b.run('undoRestore()');
  const tr = (x) => JSON.stringify(JSON.parse(x).trades.map(t => [t.id, t.ticker, t.type, t.strike, t.exp, t.qty, t.entry, t.fees, t.date, (t.sells || []).map(s => [s.qty, s.price, s.date, s.fees])]));
  check('Compat: undo restore brings back previous data', tr(st.get(KEY)) === tr(before), tr(st.get(KEY)).slice(0, 60));
}
// ---- #2 unreadable stored data is never overwritten ----
{
  const st = new Map([[KEY, '{"trades":[{"id":"a"']]); // truncated JSON
  const b = boot(st);
  b.run("try{S.trades.push({id:'n',ticker:'X',type:'call',strike:1,exp:'2026-12-01',qty:1,entry:1,fees:0,sells:[]});save()}catch(e){}");
  check('#2 unreadable data not overwritten', st.get(KEY) === '{"trades":[{"id":"a"', st.get(KEY).slice(0, 40));
}
// ---- #1 save failure is reported ----
{
  const b = boot(new Map(), { failWrites: true });
  b.run("try{S.trades.push({id:'n',ticker:'X',type:'call',strike:1,exp:'2026-12-01',qty:1,entry:1,fees:0,sells:[],date:'2026-11-27'});save()}catch(e){}");
  check('#1 failed save shows a warning', /could NOT be saved/.test(b.bar()), 'banner: ' + (b.bar() || '(none)').slice(0, 60));
}
// ---- #3 expire uses the expiration date ----
{
  const st = seed([T({ id: 'e1', exp: '2026-11-20', qty: 2, entry: 1, fees: 0, sells: [] })]);
  const b = boot(st);
  b.run("expire('e1')");
  const d = JSON.parse(st.get(KEY)).trades[0].sells[0].date;
  check('#3 late "expired worthless" dated on expiration', d === '2026-11-20', 'sale dated ' + d);
}
// ---- #4 past-expiration open trades are flagged ----
{
  const b = boot(seed([T({ exp: '2026-11-20', qty: 2, entry: 1, fees: 0, sells: [] })]));
  b.run('render()');
  check('#4 open trade past expiration flagged', /past expiration/.test(b.app()), '');
}
// ---- #7 sale rows show net P&L ----
{
  const b = boot(seed([T({ id: 'b1', qty: 1, entry: 1, fees: 0.65, sells: [{ id: 'a', qty: 1, price: 1, fees: 0.65, date: '2026-11-18' }] })]));
  b.run("cur='b1';render()");
  const rowNet = b.app().split('Sales')[1] || '';
  check('#7 sale row shows P&L after fees (-$1.30)', rowNet.includes('-$1.30') && !rowNet.includes('$0.00</b>'), '');
}
// ---- #8 break-even: not a loss, not a green day ----
{
  const b = boot(seed([T({ qty: 1, entry: 1, fees: 0, sells: [{ id: 'a', qty: 1, price: 1, fees: 0, date: '2026-11-18' }] })]));
  b.run('render()');
  const home = b.app();
  b.run("view='cal';render()");
  const cal = b.app();
  check('#8 $0 trade not counted in avg loss', /1 even/.test(home) && /Avg loss<\/div><div class="v dn">–/.test(home), '');
  check('#8 $0 day not counted as green', !/class="day gu/.test(cal), '');
}
// ---- #10 input validation ----
{
  const st = seed([T({ id: 'v1', date: '2026-11-17', exp: '2026-11-21', qty: 2, entry: 1, fees: 0, sells: [] })]);
  const b = boot(st);
  b.run("sellForm('v1');$('#s_q').value='1';$('#s_p').value='2';$('#s_d').value='2026-11-10';$('#s_f').value='';saveSell('v1','',2)");
  b.run("$('#s_q').value='1';$('#s_p').value='-2';$('#s_d').value='2026-11-18';saveSell('v1','',2)");
  b.run("$('#s_q').value='1';$('#s_p').value='2';$('#s_d').value='';saveSell('v1','',2)");
  const sells = JSON.parse(st.get(KEY)).trades[0].sells.length;
  check('#10 bad sales rejected (date before buy, negative price, blank date)', sells === 0, sells + ' bad sale(s) saved');
}
// ---- #14 crafted data cannot inject HTML ----
{
  const evil = '"><img src=x onerror=alert(1)>';
  const st = seed([T({ type: evil, qty: 1, entry: 1, fees: 0, sells: [] })]);
  const b = boot(st);
  try { b.run('render()'); } catch (e) {}
  check('#14 crafted "type" field not rendered as HTML', !b.app().includes('<img'), '');
}
// ---- Isolation: the test copy never touches the real journal key ----
{
  const real = JSON.stringify({ trades: [T({ id: 'real1', qty: 3, entry: 2, fees: 0, sells: [] })] });
  const st = new Map([['optjournal.v1', real]]);
  const b = boot(st);
  b.run("try{loadSample()}catch(e){};try{S.trades.push({id:'z',ticker:'Z',type:'call',strike:5,exp:'2026-12-19',qty:1,entry:1,fees:0,sells:[],date:'2026-11-27'});save()}catch(e){}");
  check('Isolation: real journal (optjournal.v1) untouched', st.get('optjournal.v1') === real && b.run('S.trades.every(t=>t.id!=="real1")'), '');
}
// ---- Import (#5, #12): preview, duplicates, undo ----
const L1 = 'BUY, NVDA, 190, CALL, 2026-11-28, 1, 1.00, 0.65, 2026-11-20';
const hasPreview = html.includes('function previewImport');
const doImp = (b, text, allow) => hasPreview
  ? b.run(`$('#imp').value=${JSON.stringify(text)};impAllow=new Set(${JSON.stringify(allow || [])});previewImport();confirmImport()`)
  : b.run(`$('#imp').value=${JSON.stringify(text)};doImport()`);
{
  const b = boot(new Map());
  doImp(b, L1 + '\n' + L1);
  check('#5 identical fills in one paste both imported', b.run('S.trades.length') === 2, b.run('S.trades.length') + ' trade(s)');
}
if (hasPreview) {
  const st = new Map();
  const b = boot(st);
  b.run(`$('#imp').value=${JSON.stringify(L1)};previewImport()`);
  check('#12 preview saves nothing', !st.has(KEY) && b.run('S.trades.length') === 0, '');
  doImp(b, L1);
  doImp(b, L1); // pasted again: possible duplicate, skipped by default
  check('#5 re-pasted line skipped as possible duplicate by default', b.run('S.trades.length') === 1, b.run('S.trades.length') + ' trade(s)');
  doImp(b, L1, [0]); // user ticks "separate fill"
  check('#5 ticked possible duplicate is imported', b.run('S.trades.length') === 2, b.run('S.trades.length') + ' trade(s)');
  const withTime = L1 + ', 09:54';
  const b2 = boot(new Map());
  doImp(b2, withTime); doImp(b2, withTime); doImp(b2, L1.replace('2026-11-20', '2026-11-20') + ', 10:30');
  check('#5 same time = already imported; different time = new fill', b2.run('S.trades.length') === 2, b2.run('S.trades.length') + ' trade(s)');
  const b3 = boot(new Map());
  doImp(b3, L1);
  const before = b3.run('JSON.stringify(S.trades)');
  doImp(b3, 'BUY, TSLA, 300, PUT, 2026-11-28, 2, 1.50, 1.30, 2026-11-21\nSELL, NVDA, 190, CALL, 2026-11-28, 1, 1.40, 0.65, 2026-11-24');
  b3.run('undoImport()');
  check('#12 undo last import restores the journal', b3.run('JSON.stringify(S.trades)') === before, '');
}

// ---- A backup pasted into the import box is recognised and can be restored ----
if (html.includes('function restoreFromImport')) {
  const b = boot(new Map());
  const bk = JSON.stringify({ trades: [T({ id: 'bk1', qty: 2, entry: 1, fees: 0, sells: [] })], notes: {}, rules: {} });
  b.run(`$('#imp').value=${JSON.stringify(bk)};previewImport()`);
  const shown = /This is a backup/.test(b.els['#imr'].innerHTML);
  b.run('restoreFromImport()');
  check('Backup pasted into import box is recognised and restores', shown && b.run('S.trades.length') === 1 && b.run('S.trades[0].id') === 'bk1', '');
}
// ---- Pre-trade rules warning ----
if (html.includes('function guardMsgs')) {
  const mk = (id, sellP) => T({ id, date: '2026-11-27', exp: '2026-11-27', qty: 1, entry: 2, fees: 0, sells: sellP == null ? [] : [{ id: id + 's', qty: 1, price: sellP, fees: 0, date: '2026-11-27' }] });
  const b = boot(seed([mk('g1', 1), mk('g2', null)], { rules: { maxTrades: 2, maxLoss: 50 } }));
  b.run('tradeForm()');
  const form = b.els['#modal'].innerHTML;
  check('Pre-trade warning: trade limit and loss limit shown on New trade', /Rule check before you trade/.test(form) && /opened 2 trades today/.test(form) && /past your daily loss limit/.test(form), '');
  b.run("closeSheet();render()");
  check('Daily limit card on home', /Daily limit reached/.test(b.app()), '');
  const b2 = boot(seed([mk('g3', 2.5)], { rules: { maxTrades: 2, maxLoss: 50 } }));
  b2.run('tradeForm()');
  check('No warning when within limits', !/Rule check/.test(b2.els['#modal'].innerHTML), '');
}
// ---- Robinhood report import (format assumed until a real report is checked) ----
if (html.includes('function robinhoodToLines')) {
  const csv = [
    '"Activity Date","Process Date","Settle Date","Instrument","Description","Trans Code","Quantity","Price","Amount"',
    '"12/2/2026","12/2/2026","12/3/2026","SPY","SPY 12/2/2026 Call $742.00","STC","20","$0.73","$1,459.60"',
    '"12/2/2026","12/2/2026","12/3/2026","SPY","SPY 12/2/2026 Call $742.00","STC","5","$1.25","$624.90"',
    '"12/2/2026","12/2/2026","12/3/2026","SPY","SPY 12/2/2026 Call $742.00","BTO","25","$1.17","($2,925.50)"',
    '"12/1/2026","12/1/2026","12/2/2026","AAPL","Apple' + '\n' + 'CUSIP: 037833100","Buy","2","$190.00","($380.00)"',
    '"11/30/2026","11/30/2026","12/1/2026","QQQ","QQQ 11/28/2026 Put $600.00","OEXP","3S","",""',
    '"11/26/2026","11/26/2026","11/27/2026","QQQ","QQQ 11/28/2026 Put $600.00","BTO","3","$0.50","($150.12)"',
    '"11/25/2026","11/25/2026","11/26/2026","TSLA","TSLA 11/28/2026 Call $400.00","STO","1","$2.00","$199.95"',
  ].join('\n');
  const b = boot(new Map());
  const r = b.run(`robinhoodToLines(${JSON.stringify(csv)})`);
  check('Robinhood CSV: options rows converted, stock and short rows skipped', r.lines && r.lines.length === 5 && r.sk.short === 1 && r.lines[0].startsWith('BUY, QQQ, 600, PUT, 2026-11-28, 3, 0.5, 0.12, 2026-11-26') && r.lines[1] === 'SELL, QQQ, 600, PUT, 2026-11-28, 3, 0, 0, 2026-11-28', JSON.stringify(r).slice(0, 160));
  b.run(`$('#imp').value=${JSON.stringify((r.lines || []).join('\n'))};impAllow=new Set();previewImport();confirmImport()`);
  const pn = b.run('S.trades.map(t=>[t.ticker,calc(t).closed,r2(calc(t).pnl)])');
  const spy = pn.find((x) => x[0] === 'SPY'), qqq = pn.find((x) => x[0] === 'QQQ');
  check('Robinhood import end to end: SPY -$841.00, QQQ expired -$150.12', spy && spy[1] && spy[2] === -841 && qqq && qqq[1] && qqq[2] === -150.12, JSON.stringify(pn));
  const fills = ['"Activity Date","Process Date","Settle Date","Instrument","Description","Trans Code","Quantity","Price","Amount"',
    '"12/8/2026","12/8/2026","12/9/2026","QQQ","QQQ 12/8/2026 Put $644.00","STC","20","$1.55","$3,099.52"',
    '"12/8/2026","12/8/2026","12/9/2026","QQQ","QQQ 12/8/2026 Put $644.00","BTO","2","$1.53","($306.04)"',
    '"12/8/2026","12/8/2026","12/9/2026","QQQ","QQQ 12/8/2026 Put $644.00","BTO","18","$1.53","($2,754.72)"',
    '"12/2/2026","12/2/2026","12/3/2026","SPY","SPY 12/2/2026 Call $742.00","STC","1","$1.00","$99.97"',
    '"12/2/2026","12/2/2026","12/3/2026","SPY","SPY 12/2/2026 Call $742.00","BTO","1","$0.90","($90.02)"'].join('\n');
  const m1 = b.run(`robinhoodToLines(${JSON.stringify(fills)})`);
  check('Robinhood: partial fills of one order merge into one buy', m1.lines.length === 4 && m1.lines.includes('BUY, QQQ, 644, PUT, 2026-12-08, 20, 1.53, 0.76, 2026-12-08'), JSON.stringify(m1.lines));
  const m2 = b.run(`robinhoodToLines(${JSON.stringify(fills)}, new Set(['2026-12-02']))`);
  check('Robinhood: days already in the journal are skipped', m2.lines.length === 2 && m2.skipped.days === 1 && m2.lines.every(l => !l.includes('SPY')), JSON.stringify(m2.skipped));
  const bad = b.run(`robinhoodToLines('a,b\\n1,2')`);
  check('Robinhood import: wrong file explained', !!bad.err, '');
}
// ---- Mistake-cost report ----
if (html.includes('function mistakeCost')) {
  const S2 = (id, pnlSell, tags) => T({ id, qty: 1, entry: 1, fees: 0, tags, sells: [{ id: id + 's', qty: 1, price: 1 + pnlSell / 100, fees: 0, date: '2026-11-20' }] });
  const b = boot(seed([S2('c1', 100, []), S2('c2', 50, []), S2('f1', -100, ['FOMO']), S2('f2', -25, ['FOMO', 'Revenge'])]));
  const m = b.run("mistakeCost('all')");
  const get = (g) => (m.rows.find((r) => r.tag === g) || {}).cost;
  check('Cost report: clean avg $75; FOMO $225, Revenge $50, total $275', m.base === 75 && get('FOMO') === 225 && get('Revenge') === 50 && m.total === 275, JSON.stringify({ base: m.base, f: get('FOMO'), r: get('Revenge'), t: m.total }));
  b.run("view='stats';render()");
  check('Cost report shows on Stats', /Mistakes cost you about/.test(b.app()) && b.app().includes('>$275.00<'), '');
  b.run("view='trades';render()");
  check('Weekly card hidden when no trades this week', !/This week<\/b>/.test(b.app()), '');
}

// ---- Selling switch (Free vs Plus). Off by default: the owner's copy must behave exactly as before. ----
async function sellTests() {
  if (!html.includes('const SELL={on:false')) return;
  const S3 = (id, pnlSell, tags, date) => T({ id, qty: 1, entry: 1, fees: 0, tags, date: date || '2026-11-24', sells: [{ id: id + 's', qty: 1, price: 1 + pnlSell / 100, fees: 0, date: date || '2026-11-24' }] });
  const trades = [S3('c1', 100, []), S3('f1', -100, ['FOMO'])];
  // Off
  {
    const st = seed(trades, { rules: { maxTrades: 1 } }); const before = st.get(KEY);
    const b = boot(st);
    b.run("view='trades';render()");
    check('Selling off: everything unlocked, no plan button, no license key written', b.run('isPro()') === true && !b.app().includes('planSheet()') && /This week<\/b>/.test(b.app()) && ![...st.keys()].some(k => k.endsWith('.license')), '');
    check('Selling off: saved journal untouched by loading', st.get(KEY) === before, '');
  }
  const ON = SCRIPT.replace(/const SELL=\{on:false,provider:'polar',orgId:'[^']*'/, "const SELL={on:true,provider:'polar',orgId:'org-test'").replace('trialDays:14,', 'trialDays:0,');
  const ONTRIAL = SCRIPT.replace(/const SELL=\{on:false,provider:'polar',orgId:'[^']*'/, "const SELL={on:true,provider:'polar',orgId:'org-test'");
  const reply = (status, body) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });
  // On, no key: Free
  {
    const st = seed(trades, { rules: { maxTrades: 1, maxLoss: 50 } }); const before = st.get(KEY);
    const b = boot(st, { script: ON });
    b.run("view='trades';render()");
    const home = b.app();
    b.run("view='stats';render()"); const stats = b.app();
    b.run('dataSheet()'); const data = b.els['#modal'].innerHTML;
    check('Selling on, no key: Free plan button shown', b.run('isPro()') === false && home.includes('planSheet()') && home.includes('>Free<'), '');
    check('Free: weekly card and daily-limit card hidden', !/This week<\/b>/.test(home) && !/Daily limit reached/.test(home), '');
    check('Free: Stats is a Plus page with this month\'s mistake total as the hook', stats.includes('Stats is part of TradeLeak Plus') && stats.includes('This month your tagged mistakes cost you about') && !stats.includes('Time of day') && !stats.includes('% win</span><span>P&L'), '');
    b.run("view='cal';render()"); check('Free: Calendar is a Plus page', b.app().includes('Calendar is part of TradeLeak Plus') && !b.app().includes('class="day'), '');
    check('Free: Robinhood import locked, paste import and backup still there', !data.includes('rhFile(this)') && data.includes('Import a Robinhood report') && data.includes('downloadBackup()') && data.includes('previewImport()'), '');
    b.run("S.trades.push({id:'n1',ticker:'NEW',type:'call',strike:5,exp:'2026-12-19',qty:1,entry:1,fees:0,sells:[],date:'2026-11-27',tags:[],notes:'',plan:0});save()");
    check('Free: logging trades still saves to the journal', JSON.parse(st.get(KEY)).trades.length === 3 && st.get(KEY) !== before, '');
  }
  // Valid key -> Plus, stored separately
  {
    const st = seed(trades); const before = st.get(KEY);
    const polar = async (url, o) => /\/activate$/.test(url) ? { ok: true, status: 200, json: async () => ({ id: 'act-1', license_key: { status: 'granted' } }) } : { ok: true, status: 200, json: async () => ({ status: 'granted', key: 'ABC-123' }) };
    const b = boot(st, { script: ON, fetch: polar });
    const r = await b.run("checkKey(' ABC-123 ')");
    b.run("view='stats';render()");
    check('Valid key: Plus unlocks full report and setups', r.ok === true && b.run('isPro()') === true && b.app().includes('% win</span><span>P&L') && !b.app().includes('See which setups make you money'), JSON.stringify(r));
    check('Valid key: license saved under its own key, journal untouched', JSON.parse(st.get(KEY + '.license')).key === 'ABC-123' && st.get(KEY) === before, '');
    // Offline later: stays Plus
    const b2 = boot(st, { script: ON, fetch: async () => { throw new Error('offline'); } });
    const r2 = await b2.run("checkKey('ABC-123')");
    check('Offline check keeps Plus', r2.ok === null && b2.run('isPro()') === true, JSON.stringify(r2));
    // Subscription ended: Polar answers 404
    const b3 = boot(st, { script: ON, fetch: reply(404, { detail: 'Not found' }) });
    const r3 = await b3.run("checkKey('ABC-123')");
    check('Revoked key (404) goes back to Free', r3.ok === false && b3.run('isPro()') === false, JSON.stringify(r3));
    check('Revoked key: journal still untouched', st.get(KEY) === before, '');
  }
  // Last good check too old -> Free
  {
    const st = seed(trades); st.set(KEY + '.license', JSON.stringify({ key: 'K', ok: true, at: Date.UTC(2026, 9, 1) }));
    const b = boot(st, { script: ON });
    check('Key not confirmed for over 14 days counts as Free', b.run('isPro()') === false, '');
    const st2 = seed(trades); st2.set(KEY + '.license', '{not json');
    const b2 = boot(st2, { script: ON });
    check('Broken saved license does not crash the app', !b2.crash && b2.run('isPro()') === false, b2.crash ? String(b2.crash) : '');
  }
  // Share card
  {
    const tr = [S3('c1', 100, []), S3('f1', -100, ['FOMO'])];
    const off = boot(seed(tr));
    const a = off.run("shareInfo('all')");
    off.run("view='stats';render()");
    check('Share card: total and biggest leak, button on Stats', a && a.total === 200 && a.top && a.top.tag === 'FOMO' && a.lines[0] === 'My trading mistakes cost me about $200.00 so far.' && a.lines[1] === 'Biggest leak: FOMO, about $200.00.' && off.app().includes('shareCard()'), JSON.stringify(a));
    const free = boot(seed(tr), { script: ON });
    const f = free.run("shareInfo('all')");
    check('Share card on Free: total only, no tag breakdown', f && f.top === null && f.lines.length === 1, JSON.stringify(f));
    const none = boot(seed([S3('c1', 100, [])]));
    check('Share card: nothing to share without tagged losses', none.run("shareInfo('all')") === null, '');
  }
  // Performance analytics
  {
    const P = (id, d, pnl, exp) => T({ id, qty: 1, entry: 1, fees: 0, date: d, exp: exp || d, tags: [], sells: [{ id: id + 's', qty: 1, price: 1 + pnl / 100, fees: 0, date: d }] });
    const b = boot(seed([P('a', '2026-11-16', 100), P('b', '2026-11-17', -50), P('c', '2026-11-18', -30), P('d', '2026-11-19', 200, '2026-11-26')]));
    const p = b.run("perfStats(S.trades.map(t=>({t,c:calc(t)})).filter(x=>x.c.closed))");
    check('Performance: profit factor 3.75, expectancy $55, drawdown $80, streaks', p.pf === 3.75 && p.exp === 55 && p.dd === 80 && p.bw === 1 && p.bl === 2 && p.best === 200 && p.worst === -50 && p.net === 220, JSON.stringify({ pf: p.pf, exp: p.exp, dd: p.dd, bw: p.bw, bl: p.bl }));
    b.run("view='stats';render()");
    check('Performance on Stats: equity curve, DTE, ticker and weekday sections', b.app().includes('Equity curve') && b.app().includes('<polyline') && b.app().includes('By days to expiration') && b.app().includes('0DTE') && b.app().includes('3-7 days') && b.app().includes('By ticker') && b.app().includes('By weekday'), '');
    const f = boot(seed([P('a', '2026-11-16', 100), P('b', '2026-11-17', -50)]), { script: ON });
    f.run("view='stats';render()");
    check('Free: advanced performance locked with Stats', !f.app().includes('<polyline') && f.app().includes('Stats is part of TradeLeak Plus'), '');
  }
  // First run: welcome card and sample trades
  {
    const st = new Map(); const b = boot(st);
    b.run("view='trades';render()");
    check('Empty journal shows the welcome card', b.app().includes('Welcome to TradeLeak') && b.app().includes('trySample()'), '');
    b.run('trySample()');
    const n = JSON.parse(st.get(KEY)).trades.length;
    check('Sample trades load and show a clear banner', n === 8 && b.app().includes('These are sample trades'), String(n));
    b.run("S.trades.push({id:'real9',ticker:'MINE',type:'call',strike:5,exp:'2026-12-19',qty:1,entry:1,fees:0,sells:[],date:'2026-11-27',tags:[],notes:'',plan:0});save();clearSample()");
    const left = JSON.parse(st.get(KEY)).trades.map((t) => t.id);
    check('Clear sample removes only sample trades', left.length === 1 && left[0] === 'real9' && !b.app().includes('These are sample trades'), JSON.stringify(left));
    const b2 = boot(seed([T({ id: 'r1', qty: 1, entry: 1, fees: 0, sells: [] })]));
    b2.run('trySample()');
    check('Sample never loads over real trades', b2.run('S.trades.length') === 1, '');
  }
  // Any-broker CSV import
  {
    const b = boot(new Map());
    const po = (x) => JSON.stringify(b.run(`parseOpt(${JSON.stringify(x)})`));
    check('Option text parsed: OCC, M/D/YYYY, Mon D YYYY, D MON YY',
      po('SPY   251219C00600000') === JSON.stringify({ tk: 'SPY', exp: '2025-12-19', ty: 'CALL', strike: 600 }) &&
      po('QQQ 12/05/2026 512.50 P') === JSON.stringify({ tk: 'QQQ', exp: '2026-12-05', ty: 'PUT', strike: 512.5 }) &&
      po('AAPL Dec 19 2026 230 Call') === JSON.stringify({ tk: 'AAPL', exp: '2026-12-19', ty: 'CALL', strike: 230 }) &&
      po('NVDA 19 DEC 26 190 CALL') === JSON.stringify({ tk: 'NVDA', exp: '2026-12-19', ty: 'CALL', strike: 190 }) &&
      po('AAPL') === 'null', [po('SPY   251219C00600000'), po('AAPL Dec 19 2026 230 Call')].join(' '));
    const csv = ['Date,Action,Symbol,Quantity,Price,Fees & Comm', '11/20/2026,Buy to Open,SPY 12/19/2026 600.00 C,2,1.50,1.30', '11/21/2026,Sell to Close,SPY 12/19/2026 600.00 C,2,2.25,1.30', '11/21/2026,Buy,AAPL,10,230,0', '11/21/2026,Sell to Open,QQQ 12/19/2026 500 P,1,3,0.65'].join('\n');
    const g = b.run(`genGuess(${JSON.stringify(['Date', 'Action', 'Symbol', 'Quantity', 'Price', 'Fees & Comm'])})`);
    const r = b.run(`genericToLines(${JSON.stringify(csv)}, ${JSON.stringify(g)})`);
    check('Any-broker CSV: columns guessed, options read, stock and short skipped', g.date === 0 && g.act === 1 && g.sym === 2 && g.qty === 3 && g.price === 4 && g.fees === 5 && r.lines.length === 2 && r.lines[0] === 'BUY, SPY, 600, CALL, 2026-12-19, 2, 1.5, 1.3, 2026-11-20' && r.lines[1] === 'SELL, SPY, 600, CALL, 2026-12-19, 2, 2.25, 1.3, 2026-11-21' && r.sk.stock === 1 && r.sk.short === 1, JSON.stringify(r));
    b.run(`$('#imp').value=${JSON.stringify(r.lines.join('\n'))};impAllow=new Set();previewImport();confirmImport()`);
    const t = b.run("S.trades.map(t=>[t.ticker,calc(t).closed,r2(calc(t).pnl)])");
    check('Any-broker CSV import end to end: SPY +$147.40', t.length === 1 && t[0][1] && t[0][2] === 147.4, JSON.stringify(t));
  }
  // Gumroad as the store
  {
    const GUM = SCRIPT.replace(/const SELL=\{on:false,provider:'polar',orgId:'[^']*',gumroadProduct:''/, "const SELL={on:true,provider:'gumroad',orgId:'',gumroadProduct:'prod_test=='").replace('trialDays:14,', 'trialDays:0,');
    let seen = null;
    const P = (over) => ({ success: true, purchase: Object.assign({ refunded: false, chargebacked: false, disputed: false, subscription_ended_at: null, subscription_cancelled_at: null, subscription_failed_at: null }, over || {}) });
    const st = seed(trades); const before = st.get(KEY);
    const g1 = boot(st, { script: GUM, fetch: async (url, o) => { seen = { url, o }; return { ok: true, status: 200, json: async () => P() }; } });
    const r1 = await g1.run("checkKey('ABCD-1234')");
    check('Gumroad: active membership key unlocks Plus', r1.ok === true && g1.run('isPro()') === true && st.get(KEY) === before, JSON.stringify(r1));
    check('Gumroad: first check on a device posts product_id and key and counts one use', seen && seen.url === 'https://api.gumroad.com/v2/licenses/verify' && seen.o.method === 'POST' && seen.o.body === 'product_id=prod_test%3D%3D&license_key=ABCD-1234&increment_uses_count=true', seen && seen.o.body);
    await g1.run("checkKey('ABCD-1234')");
    check('Gumroad: later checks on the same device do not count another use', seen.o.body.endsWith('increment_uses_count=false'), seen.o.body);
    {
      const st4 = seed(trades);
      const g4 = boot(st4, { script: GUM, fetch: async () => ({ ok: true, status: 200, json: async () => Object.assign(P(), { uses: 4 }) }) });
      const r4 = await g4.run("checkKey('ABCD-1234')");
      check('Gumroad: a 4th device is refused with the device-limit message', r4.ok === false && g4.run('isPro()') === false && /already on 3 devices/.test(r4.msg) && !st4.get(KEY + '.license'), JSON.stringify(r4));
      const g3 = boot(seed(trades), { script: GUM, fetch: async () => ({ ok: true, status: 200, json: async () => Object.assign(P(), { uses: 3 }) }) });
      check('Gumroad: the 3rd device is allowed', (await g3.run("checkKey('ABCD-1234')")).ok === true, '');
    }
    for (const [label, over] of [['cancelled', { subscription_cancelled_at: '2027-02-01T00:00:00Z' }], ['ended', { subscription_ended_at: '2027-02-01T00:00:00Z' }], ['failed to renew', { subscription_failed_at: '2027-02-01T00:00:00Z' }], ['refunded', { refunded: true }], ['charged back', { chargebacked: true }]]) {
      const g = boot(st, { script: GUM, fetch: async () => ({ ok: true, status: 200, json: async () => P(over) }) });
      const r = await g.run("checkKey('ABCD-1234')");
      check('Gumroad: ' + label + ' membership goes back to Free', r.ok === false && g.run('isPro()') === false, JSON.stringify(r));
    }
    const g404 = boot(st, { script: GUM, fetch: async () => ({ ok: false, status: 404, json: async () => ({ success: false, message: 'That license does not exist for the provided product.' }) }) });
    const r404 = await g404.run("checkKey('WRONG')");
    check('Gumroad: unknown key is refused', r404.ok === false && g404.run('isPro()') === false, JSON.stringify(r404));
    const gOff = boot(st, { script: GUM, fetch: async () => { throw new Error('offline'); } });
    gOff.run("lic={key:'ABCD-1234',ok:true,at:Date.now()};saveLic()");
    const rOff = await gOff.run("checkKey('ABCD-1234')");
    check('Gumroad: offline keeps the last good answer', rOff.ok === null && gOff.run('isPro()') === true && st.get(KEY) === before, JSON.stringify(rOff));
  }
  // Built-in 14-day Plus trial
  {
    const st = seed(trades); const before = st.get(KEY);
    const b = boot(st, { script: ONTRIAL });
    b.run("view='stats';render()");
    check('Trial: new install gets 14 days of Plus, no key', b.run('isPro()') === true && b.run('trialLeft()') === 14 && b.app().includes('Time of day') && b.app().includes('>Plus trial<'), String(b.run('trialLeft()')));
    check('Trial: start date saved under its own key, journal untouched', !!st.get(KEY + '.trial') && st.get(KEY) === before, '');
    st.set(KEY + '.trial', String(Date.UTC(2026, 9, 1)));
    const b2 = boot(st, { script: ONTRIAL });
    b2.run("view='stats';render()");
    check('Trial ended: back to Free, trades kept', b2.run('isPro()') === false && b2.app().includes('Stats is part of TradeLeak Plus') && JSON.parse(st.get(KEY)).trades.length === 2, '');
  }
  // Plan sheet: Subscribe goes to the Polar checkout link
  {
    const b = boot(seed([]), { script: ON });
    b.run('planSheet()');
    const m = b.els['#modal'].innerHTML;
    check('Plan sheet: Subscribe button opens the Polar checkout link in a new tab', /href="https:\/\/buy\.polar\.sh\/polar_cl_[A-Za-z0-9]+"/.test(m) && m.includes('>Subscribe</a>') && m.includes('target="_blank"'), m.slice(0, 200));
  }
  // Back from checkout: ?subscribed=1 opens the plan screen with where to find the key
  {
    const b = boot(seed([]), { script: ON, location: { search: '?subscribed=1', pathname: '/' } });
    check('Back from checkout: plan screen opens and points to the receipt email', b.els['#modal'].innerHTML.includes('Your plan:') && b.els['#lkm'].textContent.includes('receipt email from Polar'), b.els['#lkm'].textContent);
    const c = boot(seed([]), { script: ON, location: { search: '', pathname: '/' } });
    check('Normal open: no plan screen popped up', !(c.els['#modal'] || { innerHTML: '' }).innerHTML.includes('Your plan:'), '');
  }
  // Accepting a key on the plan screen switches the sheet and header to Plus right away
  {
    const st = seed([]);
    const ONT = ON.replace('trialDays:0,', 'trialDays:14,');
    const b = boot(st, { script: ONT, fetch: async (url) => ({ ok: true, status: 200, json: async () => (/\/activate$/.test(url) ? { id: 'a1', license_key: { status: 'granted' } } : { status: 'granted' }) }) });
    b.run("view='trades';render();planSheet()");
    check('Before key: plan screen shows the trial', b.els['#modal'].innerHTML.includes('Your plan: Plus trial'), '');
    b.run("$('#lk').value='GOOD-KEY'");
    await b.run('enterKey({disabled:false})');
    const m = b.els['#modal'].innerHTML;
    check('After key: plan screen says Plus, no trial banner, success message shown', m.includes('Your plan: Plus<') && !m.includes('left in your free trial') && b.els['#lkm'].textContent.includes('Plus is active') && b.app().includes('>Plus<'), m.slice(0, 160));
  }
  // Add to Home Screen card
  {
    const st = seed([]);
    const b = boot(st, { script: ON, navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' } });
    b.run("view='trades';render()");
    check('Home screen card: shown on first visit with iPhone steps and the storage note', b.app().includes('Put TradeLeak on your home screen') && b.app().includes('Add to Home Screen') && b.app().includes('keeps its own storage') && b.app().includes('7 days') && !b.app().includes('Install app'), '');
    b.run('a2hsHide()');
    check('Home screen card: Got it hides it', !b.app().includes('Put TradeLeak on your home screen') && st.get(KEY + '.a2hs') === 'later', '');
    const b2 = boot(st, { script: ON, fetch: async (url) => ({ ok: true, status: 200, json: async () => (/\/activate$/.test(url) ? { id: 'a1', license_key: { status: 'granted' } } : { status: 'granted' }) }) });
    b2.run("view='trades';render();planSheet();$('#lk').value='K'");
    await b2.run('enterKey({disabled:false})');
    check('Home screen card: shown again right after a key is accepted, then gone for good', b2.app().includes('Put TradeLeak on your home screen') && (b2.run('a2hsHide()'), st.get(KEY + '.a2hs') === 'done' && !b2.app().includes('Put TradeLeak on your home screen')), st.get(KEY + '.a2hs'));
    const b3 = boot(seed([]), { script: ON, navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 15)' } });
    b3.run("view='trades';render()");
    check('Home screen card: Android gets Chrome steps only', b3.app().includes('Install app') && !b3.app().includes('Share button'), '');
    const b4 = boot(seed([]), { script: ON, navigator: { standalone: true, userAgent: 'iPhone' } });
    b4.run("view='trades';render()");
    check('Home screen card: hidden when already running from the home screen', !b4.app().includes('Put TradeLeak on your home screen'), '');
    const b5 = boot(seed([]));
    b5.run("view='trades';render()");
    check('Home screen card: not shown when selling is off', !b5.app().includes('Put TradeLeak on your home screen'), '');
  }
  // Robinhood report: exercised/assigned rows counted, and either file box recognizes the report
  {
    const b = boot(new Map());
    const csv = ['"Activity Date","Process Date","Settle Date","Instrument","Description","Trans Code","Quantity","Price","Amount"',
      '"11/21/2026","11/21/2026","11/24/2026","SPY","SPY 11/21/2026 Call $600.00","OEXCS","1","",""',
      '"11/20/2026","11/20/2026","11/21/2026","SPY","SPY 11/21/2026 Call $600.00","BTO","1","$1.50","($150.04)"'].join('\n');
    const r = b.run(`robinhoodToLines(${JSON.stringify(csv)}, null)`);
    check('Robinhood report: exercised option counted separately, buy still read', r.lines.length === 1 && r.sk.exer === 1 && r.sk.other === 0, JSON.stringify(r.sk));
    check('Robinhood report detected by its columns; other CSVs are not', b.run("isRobinhoodCSV(['Activity Date','Process Date','Trans Code'])") === true && b.run("isRobinhoodCSV(['Date','Action','Symbol'])") === false, '');
  }
  // Polar: request shape and 3-device cap
  {
    const calls = [];
    let actReply = { status: 200, body: { id: 'act-9', license_key: { status: 'granted' } } };
    const f = async (url, o) => { calls.push({ url, body: JSON.parse(o.body) }); const isAct = /\/activate$/.test(url), isDe = /\/deactivate$/.test(url); const r = isAct ? actReply : isDe ? { status: 204, body: null } : { status: 200, body: { status: 'granted' } }; return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body }; };
    const st = seed([]);
    const b = boot(st, { script: ON, fetch: f });
    const r1 = await b.run("checkKey('KEY1')");
    const a = calls[0];
    check('Polar: first check activates this device with key, organization ID and a device label', r1.ok === true && a.url === 'https://api.polar.sh/v1/customer-portal/license-keys/activate' && a.body.key === 'KEY1' && a.body.organization_id === 'org-test' && typeof a.body.label === 'string' && a.body.label.length > 0, JSON.stringify(a));
    check('Polar: activation id saved with the key', JSON.parse(st.get(KEY + '.license')).act === 'act-9', st.get(KEY + '.license'));
    await b.run("checkKey('KEY1')");
    const v = calls[1];
    check('Polar: later checks validate this device\'s activation', v.url === 'https://api.polar.sh/v1/customer-portal/license-keys/validate' && v.body.activation_id === 'act-9' && v.body.key === 'KEY1', JSON.stringify(v));
    await b.run('removeKey()');
    const d = calls[2];
    check('Polar: Remove key frees this device\'s slot, then clears the key', d && d.url === 'https://api.polar.sh/v1/customer-portal/license-keys/deactivate' && d.body.activation_id === 'act-9' && !st.get(KEY + '.license'), JSON.stringify(d));
    actReply = { status: 403, body: { error: 'NotPermitted', detail: 'License key activation limit reached' } };
    const r4 = await b.run("checkKey('KEY1')");
    check('Polar: a 4th device is refused (403) with a clear message and stays Free', r4.ok === false && b.run('isPro()') === false && /already on 3 devices/.test(r4.msg) && /Remove key/.test(r4.msg) && !st.get(KEY + '.license'), JSON.stringify(r4));
  }
  {
    // Activation removed elsewhere (customer portal): validate 404 -> Free, and entering the key again re-activates
    const st = seed([]); st.set(KEY + '.license', JSON.stringify({ key: 'K2', ok: true, act: 'gone', at: Date.now() }));
    const urls = [];
    const b = boot(st, { script: ON, fetch: async (url) => { urls.push(url); return /\/activate$/.test(url) ? { ok: true, status: 200, json: async () => ({ id: 'act-new', license_key: { status: 'granted' } }) } : { ok: false, status: 404, json: async () => ({ error: 'ResourceNotFound' }) }; } });
    const r = await b.run("checkKey('K2')");
    const r2 = await b.run("checkKey('K2')");
    check('Polar: removed activation goes to Free, re-entering the key activates again', r.ok === false && r2.ok === true && /\/activate$/.test(urls[1]) && JSON.parse(st.get(KEY + '.license')).act === 'act-new', JSON.stringify(urls));
  }
  {
    // Remove key while offline asks first; saying no keeps the key
    const st = seed([]); st.set(KEY + '.license', JSON.stringify({ key: 'K3', ok: true, act: 'a3', at: Date.now() }));
    let asked = 0;
    const b = boot(st, { script: ON, confirm: () => { asked++; return false; }, fetch: async () => { throw new Error('offline'); } });
    await b.run('removeKey()');
    check('Polar: Remove key offline asks first, and No keeps the key', asked === 1 && JSON.parse(st.get(KEY + '.license')).key === 'K3', String(asked));
  }
  {
    // devices:0 turns the cap off: plain validate, no activation
    let url = '';
    const NOCAP = ON.replace('devices:3}', 'devices:0}');
    const b = boot(seed([]), { script: NOCAP, fetch: async (u) => { url = u; return { ok: true, status: 200, json: async () => ({ status: 'granted' }) }; } });
    const r = await b.run("checkKey('K4')");
    check('Device cap off (devices:0): plain validate, no activation', r.ok === true && /\/validate$/.test(url), url);
  }
}

sellTests().catch((e) => check('Selling tests ran', false, String(e))).then(() => {
  let pass = 0;
  for (const r of results) { if (r.pass) pass++; console.log((r.pass ? 'PASS ' : 'FAIL ') + r.name + (r.detail ? '  [' + r.detail + ']' : '')); }
  console.log(`\n${file}: ${pass}/${results.length} passed`);
});
