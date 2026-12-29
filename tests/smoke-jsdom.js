// Real-DOM smoke test of TradeLeak with jsdom: parses the real HTML, runs the app, clicks through main flows.
// Usage: npm i jsdom (anywhere on NODE_PATH), then: node tests/smoke-jsdom.js index.html [sell]
const fs = require('fs'); const { JSDOM, VirtualConsole } = require('jsdom');
const file = process.argv[2]; let html = fs.readFileSync(file, 'utf8');
const sellOn = process.argv[3] === 'sell';
if (sellOn) html = html.replace(/const SELL=\{on:false,provider:'polar',orgId:'[^']*'/, "const SELL={on:true,provider:'polar',orgId:'org-test'").replace('trialDays:14,', 'trialDays:0,');
const errors = []; const vc = new VirtualConsole();
vc.on('jsdomError', (e) => errors.push('jsdomError: ' + (e.message || e))); vc.on('error', (e) => errors.push('console.error: ' + e));
const dom = new JSDOM(html, { url: 'https://example.test/app/', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) { w.alert = (m) => errors.push('alert: ' + m); w.confirm = () => true; w.prompt = () => ''; w.scrollTo = () => {};
    w.fetch = async (u, o) => ({ ok: true, status: 200, json: async () => (/\/activate$/.test(u) ? { id: 'act-1', license_key: { status: 'granted' } } : { status: 'granted' }) }); } });
const w = dom.window, d = w.document; const res = [];
const ok = (n, c) => res.push((c ? 'PASS ' : 'FAIL ') + n);
const click = (sel, txt) => { const el = [...d.querySelectorAll(sel)].find((e) => !txt || e.textContent.trim().includes(txt)); if (!el) throw new Error('no element ' + sel + ' ' + (txt || '')); el.click(); };
(async () => {
  try {
    w.eval('render()');
    ok('welcome card on empty journal', d.querySelector('#app').textContent.includes('Welcome to TradeLeak'));
    click('button', 'Try sample trades');
    ok('sample trades listed', d.querySelectorAll('#app .card.item').length === 8 && d.body.textContent.includes('These are sample trades'));
    ok('stored under real key only', !!w.localStorage.getItem('optjournal.v1'));
    click('button.tab', 'Stats');
    const st = d.querySelector('#app').innerHTML;
    if (!sellOn) {
      ok('stats: equity curve svg rendered', !!d.querySelector('#app svg polyline'));
      ok('stats: mistake cost report', st.includes('Mistakes cost you about'));
      ok('stats: profit factor + DTE breakdown (owner copy = everything unlocked)', st.includes('Profit factor') && st.includes('By days to expiration'));
      click('button.tab', 'Calendar'); ok('calendar renders', d.querySelectorAll('#app .day').length >= 28);
    } else {
      ok('Free: Stats is a Plus page with the mistake total hook', st.includes('Stats is part of TradeLeak Plus') && st.includes('This month your tagged mistakes'));
      click('button.tab', 'Calendar'); ok('Free: Calendar is a Plus page', d.querySelector('#app').textContent.includes('Calendar is part of TradeLeak Plus'));
    }
    click('button.tab', 'Trades'); click('#app .card.item'); ok('trade detail opens', d.querySelector('#app').textContent.includes('Sales'));
    click('button.back');
    click('button.fab'); ok('new trade form opens', !!d.querySelector('#f_tk'));
    d.querySelector('#f_tk').value = 'msft'; d.querySelector('#f_st').value = '450'; d.querySelector('#f_ex').value = '2027-01-15';
    d.querySelector('#f_q').value = '2'; d.querySelector('#f_en').value = '3.10';
    click('#modal button', 'Save');
    ok('new trade saved', JSON.parse(w.localStorage.getItem('optjournal.v1')).trades.some((t) => t.ticker === 'MSFT' && t.qty === 2));
    click('button', 'Clear sample');
    const left = JSON.parse(w.localStorage.getItem('optjournal.v1')).trades;
    ok('clear sample keeps the real trade', left.length === 1 && left[0].ticker === 'MSFT');
    click('button', 'Import'); const m = d.querySelector('#modal').innerHTML;
    if (!sellOn) ok('import sheet: Robinhood + any-broker CSV inputs', m.includes('rhFile(this)') && m.includes('genFile(this)'));
    else ok('import sheet: CSV imports locked on Free', !m.includes('genFile(this)') && m.includes('See Plus'));
    w.eval('closeSheet()');
    if (sellOn) {
      click('button', 'Free'); ok('plan sheet opens', d.querySelector('#modal').textContent.includes('Your plan: Free'));
      d.querySelector('#lk').value = 'KEY-1'; click('#modal button', 'Check key'); await new Promise((r) => setTimeout(r, 20));
      ok('valid key unlocks Plus', d.querySelector('#lkm').textContent.includes('Plus is active') && w.eval('isPro()') === true);
      w.eval('closeSheet()'); click('button.tab', 'Stats'); ok('Plus stats unlocked after key (no See Plus notes left)', !d.querySelector('#app').innerHTML.includes('See Plus') && d.querySelector('#app').innerHTML.includes('Time of day'));
      click('button.tab', 'Calendar'); ok('Plus calendar unlocked after key', d.querySelectorAll('#app .day').length >= 28); click('button.tab', 'Trades');
    }
    // generic CSV mapping UI through the real DOM
    if (!sellOn || w.eval('isPro()')) {
      click('button', 'Import');
      w.eval(`genText=${JSON.stringify('Trade Date,Side,Description,Qty,Price,Commission\n11/20/2026,BOUGHT,QQQ 12/19/2026 500 C,1,2.00,0.65\n11/24/2026,SOLD,QQQ 12/19/2026 500 C,1,2.60,0.65')};genHead=['Trade Date','Side','Description','Qty','Price','Commission'];genMapUI()`);
      ok('column mapping UI guessed columns', d.querySelector('#gm_sym').value === '2' && d.querySelector('#gm_price').value === '4');
      click('#imr button', 'Read file'); ok('mapped CSV goes to preview', d.querySelector('#imp').value.split('\n').length === 2 && d.querySelector('#imr').textContent.includes('File read'));
    }
  } catch (e) { errors.push('THROWN: ' + e.message); }
  res.forEach((r) => console.log(r)); errors.forEach((e) => console.log('ERROR ' + e));
  console.log(`${sellOn ? 'selling on' : 'owner copy'}: ${res.filter((r) => r.startsWith('PASS')).length}/${res.length} passed, ${errors.length} errors`);
})();
