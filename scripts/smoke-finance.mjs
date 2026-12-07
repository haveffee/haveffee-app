// End-to-end smoke test of the finance screens in a real headless Chrome (Chrome DevTools Protocol).
// Run:  node scripts/build-public.mjs && node scripts/smoke-finance.mjs
// Serves ./dist, drives the UI like a user, checks the numbers on screen and the console, saves screenshots.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(os.tmpdir(), 'hvf-smoke');
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 8123, DEBUG = 9333;
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  const file = path.join(DIST, p);
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT);
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${DEBUG}`, `--user-data-dir=${path.join(OUT, 'profile')}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1280,900', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });

const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail });
let ws, nextId = 0;
const pending = new Map(), events = [];
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++nextId; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
const js = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('eval failed: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
};
const waitFor = async (expression, label, ms = 6000) => {
  const start = Date.now();
  while (Date.now() - start < ms) { try { if (await js(expression)) return true; } catch { /* navigating */ } await sleep(60); }
  throw new Error('timeout waiting for: ' + label);
};
const hideToast = () => js(`(()=>{const t=document.getElementById('toast');if(t)t.hidden=true;return true})()`);
const shot = async (name) => { await hideToast(); const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.data, 'base64')); };
// Whole page (not just the first screen), so charts and lower sections are visible in the review screenshots.
const shotFull = async (name, maxHeight = 7000) => {
  await hideToast();
  const m = await send('Page.getLayoutMetrics');
  const w = Math.ceil(m.cssContentSize.width), h = Math.min(Math.ceil(m.cssContentSize.height), maxHeight);
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: w, height: h, scale: 1 } });
  fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.data, 'base64'));
};
const goTab = async (hash) => { await js(`location.hash=${JSON.stringify(hash)}`); await waitFor(`!!document.querySelector('.fin-tabs a.active[href="#${hash}"]')`, 'tab ' + hash); await sleep(450); };
const texts = async (sel) => nb(await js(`[...document.querySelectorAll(${JSON.stringify(sel)})].map(e=>e.innerText).join(' | ')`));
const kpi = async (title) => nb(await js(`(()=>{const c=[...document.querySelectorAll('.ana-kpi')].find(x=>x.querySelector('.eyebrow')?.textContent.trim()===${JSON.stringify(title)});return c?c.querySelector('strong').innerText:null})()`));
const q = (s) => JSON.stringify(s);
const go = async (hash, title) => { await js(`location.hash=${q(hash)}`); await waitFor(`(document.querySelector('#content h1')?.textContent||'').startsWith(${q(title)})`, 'screen ' + hash); await sleep(250); };
const bodyText = async () => (await js(`document.querySelector('#content').innerText`)).replace(/\u00a0/g, ' ');
const nb = (s) => String(s ?? '').replace(/\u00a0/g, ' ');
const click = (sel) => js(`(()=>{const e=document.querySelector(${q(sel)});if(!e)throw new Error('missing '+${q(sel)});e.click();return true})()`);
const fill = (name, value) => js(`(()=>{const f=document.getElementById('editorForm');const e=f.elements[${q(name)}];if(!e)throw new Error('no field '+${q(name)});e.value=${q(value)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
const submit = () => js(`document.getElementById('editorForm').requestSubmit()`);
const dialogOpen = () => waitFor(`document.getElementById('editor').open`, 'dialog opens');
const dialogClosed = async () => {
  try { await waitFor(`!document.getElementById('editor').open`, 'dialog closes'); }
  catch { throw new Error('dialog did not close; it shows: ' + await js(`document.getElementById('dialogTitle').textContent+' | err='+document.getElementById('formError').textContent`)); }
};
const formError = () => js(`document.getElementById('formError').innerText`);
const forceClose = () => js(`(()=>{const d=document.getElementById('editor');if(d.open)d.close();return true})()`);
const rows = () => js(`document.querySelectorAll('.fin-row').length`);
const setFilter = async (name, value) => {
  const ev = ['text', 'tag', 'min', 'max'].includes(name) ? 'input' : 'change';
  await js(`(()=>{const e=document.getElementById('finf-${name}');e.focus();e.value=${q(value)};e.dispatchEvent(new Event(${q(ev)},{bubbles:true}));return true})()`);
  await sleep(450);
};
const minskDate = (offsetDays = 0) => { const d = new Date(Date.now() + offsetDays * 864e5); return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Minsk', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); };
const accountIds = () => js(`(()=>{const r=Object.values(window.HVFStore.getState().records).filter(x=>x.kind==='fin-account');return Object.fromEntries(r.map(a=>[a.name,a.id]))})()`);
const balance = (name) => js(`(()=>{const c=[...document.querySelectorAll('.fin-account')].find(x=>x.querySelector('h3')?.textContent===${q(name)});return c?c.querySelector('.fin-balance').innerText:null})()`);
const bal = async (name) => { await go('accounts', 'Счета'); return nb(await balance(name)); };

async function addAccount(name, type, currency, opening) {
  await click('[data-fin="account-add"]'); await dialogOpen();
  await fill('name', name); await fill('type', type); await fill('currency', currency); await fill('opening', opening);
  await submit(); await dialogClosed();
  await waitFor(`document.querySelector('#content').innerText.includes(${q(name)})`, 'card ' + name);
}
async function step(name, fn) {
  try { await forceClose(); await fn(); }
  catch (error) { check(name + ' [STEP ABORTED]', false, error.message); }
}

try {
  let target;
  for (let i = 0; i < 60 && !target; i++) { try { target = (await (await fetch(`http://127.0.0.1:${DEBUG}/json`)).json()).find((t) => t.type === 'page'); } catch { await sleep(250); } }
  if (!target) throw new Error('Chrome did not start');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); } else events.push(m); };
  for (const domain of ['Runtime', 'Page', 'Log', 'Network']) await send(domain + '.enable');
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#accounts` });
  await waitFor(`(document.querySelector('#content h1')?.textContent||'').startsWith('Счета')`, 'accounts screen', 15000);
  await sleep(500);
  // a fresh profile shows first-run onboarding: record "skipped", exactly as the app does
  await js(`window.HVFStore.putMany([{id:'onboarding-preferences',kind:'onboarding-preferences',month:'2000-05',completed:true,skipped:true,version:1,completedAt:new Date().toISOString()}])`);
  await send('Page.reload'); await sleep(1200);
  await waitFor(`(document.querySelector('#content h1')?.textContent||'').startsWith('Счета')`, 'accounts after reload', 15000);
  await forceClose(); await sleep(300);

  await step('empty states', async () => {
    check('accounts: empty state', (await bodyText()).includes('Пока нет ни одного счёта'));
    await go('transactions', 'Транзакции');
    check('transactions: asks to add an account first', (await bodyText()).includes('Сначала добавь счёт'));
    await go('accounts', 'Счета');
  });

  let ids = {};
  await step('create accounts', async () => {
    await addAccount('Наличные', 'cash', 'BYN', '200');
    await addAccount('Карта', 'card', 'BYN', '1000');
    await addAccount('Доллары', 'savings', 'USD', '100');
    check('accounts: three balances', nb(await balance('Наличные')) === '200,00 BYN' && nb(await balance('Карта')) === '1 000,00 BYN' && nb(await balance('Доллары')) === '100,00 USD');
    const body = await bodyText();
    check('accounts: totals per currency, no mixing', body.includes('1 200,00 BYN') && body.includes('100,00 USD'));
    ids = await accountIds();
    check('accounts: three saved in store', Object.keys(ids).length === 3);
  });

  await step('duplicate account name + cancel', async () => {
    await click('[data-fin="account-add"]'); await dialogOpen();
    await fill('name', 'карта'); await fill('type', 'card'); await fill('currency', 'BYN'); await submit();
    await waitFor(`document.getElementById('formError').innerText.length>0`, 'duplicate error');
    check('accounts: duplicate name rejected with message', (await formError()).includes('уже есть'));
    await sleep(600); // let the save finish: the app refuses to close while saving
    await click('#cancelDialog');
    let closed = true; try { await dialogClosed(); } catch { closed = false; }
    check('dialog: Cancel closes the form after an error (waited 600 ms)', closed);
  });

  await step('expense + validation + income', async () => {
    await go('transactions', 'Транзакции');
    await click('[data-fin="tx-add"]'); await dialogOpen();
    await fill('amount', '50'); await fill('accountId', ids['Наличные']); await fill('categoryId', 'exp-groceries');
    await fill('title', 'Евроопт'); await fill('tags', 'еда, Магазин'); await submit(); await dialogClosed();
    await waitFor(`document.querySelector('#content').innerText.includes('Евроопт')`, 'row appears');
    const body = await bodyText();
    check('transactions: row shows −50,00 BYN', body.includes('−50,00 BYN'));
    check('transactions: expense total 50,00', /Расходы[\s\S]*50,00 BYN/.test(body));
    check('transactions: tags lowercase', body.includes('#еда') && body.includes('#магазин'));
    check('accounts: cash 150,00 after the expense', await bal('Наличные') === '150,00 BYN');
    await go('transactions', 'Транзакции');
    await click('[data-fin="tx-add"]'); await dialogOpen();
    await fill('amount', '0'); await submit(); await waitFor(`document.getElementById('formError').innerText.length>0`, 'zero error');
    check('transactions: zero rejected', (await formError()).includes('больше нуля'));
    await fill('amount', '-5'); await submit(); await sleep(250);
    check('transactions: negative rejected', (await formError()).includes('больше нуля'));
    await js(`document.querySelector('input[name="type"][value="income"]').click()`); await sleep(150);
    const cats = await js(`[...document.getElementById('finCategory').options].map(o=>o.textContent)`);
    check('transactions: toggle swaps categories to income', cats.includes('Зарплата') && !cats.includes('Продукты'));
    await fill('amount', '2 000,50'); await fill('accountId', ids['Карта']); await fill('categoryId', 'inc-salary'); await fill('title', 'Аванс'); await submit(); await dialogClosed();
    await waitFor(`document.querySelector('#content').innerText.includes('Аванс')`, 'income row');
    check('transactions: income row +2 000,50', (await bodyText()).includes('+2 000,50 BYN'));
  });

  await step('budgets', async () => {
    await go('budgets', 'Бюджеты');
    check('budgets: empty state', (await bodyText()).includes('Бюджетов пока нет'));
    await click('[data-fin="budget-add"]'); await dialogOpen();
    await fill('scope', 'category'); await fill('categoryId', 'exp-groceries'); await fill('period', 'month'); await fill('currency', 'BYN'); await fill('limit', '100'); await submit(); await dialogClosed();
    await waitFor(`document.querySelector('.fin-budget')`, 'budget card');
    let body = await bodyText();
    check('budgets: 50 of 100 BYN used, 50% / 50,00 left', body.includes('50,00 BYN') && body.includes('из 100,00 BYN') && body.includes('50%') && body.includes('Осталось 50,00 BYN'), body.slice(0, 300));
    await click('[data-fin="budget-add"]'); await dialogOpen();
    await fill('scope', 'total'); await fill('limit', '60'); await submit(); await dialogClosed();
    await waitFor(`document.querySelectorAll('.fin-budget').length===2`, 'second budget');
    body = await bodyText();
    check('budgets: total 60 BYN is at 83.3% and warns', body.includes('Общий бюджет') && body.includes('83.3%') && /Внимание/.test(body), body.slice(0, 400));
    await js(`document.querySelector('[data-fin="budget-delete"]').click()`); await sleep(300);
    check('budgets: delete offers undo', await js(`!document.getElementById('undoButton').hidden`));
    await click('#undoButton'); await waitFor(`document.querySelectorAll('.fin-budget').length===2`, 'undo budget');
    check('budgets: undo restores it', true);
  });

  await step('transfers', async () => {
    await go('transactions', 'Транзакции');
    await click('[data-fin="transfer-add"]'); await dialogOpen();
    await fill('fromId', ids['Карта']); await fill('toId', ids['Наличные']); await fill('amount', '100'); await submit(); await dialogClosed();
    await waitFor(`document.querySelector('#content').innerText.includes('Перевод на')`, 'transfer rows');
    const body = await bodyText();
    check('transfer: both halves listed', body.includes('Перевод на «Наличные»') && body.includes('Перевод с «Карта»'));
    check('transfer: expense total still 50,00', /Расходы[\s\S]{0,40}50,00 BYN/.test(body));
    check('transfer: note that 2 transfers are excluded', body.includes('Переводы (2) не учитываются'));
    check('transfer: card 2 900,50', await bal('Карта') === '2 900,50 BYN');
    check('transfer: cash 250,00', await bal('Наличные') === '250,00 BYN');
    await go('budgets', 'Бюджеты');
    check('transfer: budgets unchanged (still 50% for groceries)', (await bodyText()).includes('50%'));
    await go('transactions', 'Транзакции');
    await click('[data-fin="transfer-add"]'); await dialogOpen();
    await fill('fromId', ids['Карта']); await fill('toId', ids['Доллары']); await sleep(150);
    check('transfer: credited-amount box appears for different currencies', await js(`!document.getElementById('finToAmountBox').hidden`));
    await fill('amount', '320'); await js(`document.getElementById('editorForm').elements.toAmount.required=false`); await submit();
    await waitFor(`document.getElementById('formError').innerText.length>0`, 'rate error');
    check('transfer: no guessed rate, clear message', (await formError()).includes('Нет курса'));
    await fill('toAmount', '100'); await submit(); await dialogClosed(); await sleep(200);
    check('transfer: USD 200,00 and card 2 580,50', await bal('Доллары') === '200,00 USD' && await bal('Карта') === '2 580,50 BYN');
  });

  await step('filters', async () => {
    await go('transactions', 'Транзакции');
    check('filters: 6 operations in total', (await rows()) === 6, String(await rows()));
    await setFilter('type', 'expense'); check('filters: expense -> 1', (await rows()) === 1);
    await setFilter('type', 'transfer'); check('filters: transfer -> 4', (await rows()) === 4);
    await setFilter('type', ''); await setFilter('text', 'евро'); check('filters: search -> 1', (await rows()) === 1);
    check('filters: search keeps focus and value', await js(`document.activeElement?.id==='finf-text' && document.activeElement.value==='евро'`));
    await setFilter('text', 'zzz'); check('filters: no match -> empty state', (await bodyText()).includes('Ничего не найдено'));
    await click('[data-fin="filters-reset"]'); await waitFor(`document.querySelectorAll('.fin-row').length===6`, 'reset');
    await setFilter('accountId', ids['Доллары']); check('filters: account -> 1', (await rows()) === 1);
    await setFilter('accountId', ''); await setFilter('currency', 'USD'); check('filters: currency -> 1', (await rows()) === 1);
    await setFilter('currency', ''); await setFilter('categoryId', 'exp-groceries'); check('filters: category -> 1', (await rows()) === 1);
    await setFilter('categoryId', ''); await setFilter('min', '1000'); check('filters: amount from 1000 -> 1', (await rows()) === 1);
    await setFilter('min', ''); await setFilter('tag', 'еда'); check('filters: tag -> 1', (await rows()) === 1);
    await setFilter('tag', ''); await setFilter('sortBy', 'amount'); await setFilter('sortDir', 'desc');
    check('sort: amount desc puts the largest first', nb(await js(`document.querySelector('.fin-row .fin-amount').innerText`)).includes('2 000,50'));
    await setFilter('sortBy', 'date'); await setFilter('sortDir', 'desc');
  });

  await step('edit, duplicate, delete, undo', async () => {
    await go('transactions', 'Транзакции'); await setFilter('text', 'евро');
    await click('[data-fin="tx-edit"]'); await dialogOpen();
    check('edit: form prefilled with 50,00', (await js(`document.getElementById('editorForm').elements.amount.value`)) === '50,00');
    await fill('amount', '75,5'); await submit(); await dialogClosed(); await sleep(200);
    check('edit: cash follows the new amount (250 − 25,50)', await bal('Наличные') === '224,50 BYN');
    await go('transactions', 'Транзакции'); await setFilter('text', 'евро');
    await click('[data-fin="tx-duplicate"]'); await sleep(350);
    check('duplicate: second row', (await rows()) === 2);
    await click('[data-fin="tx-delete"]'); await sleep(350);
    check('delete: row removed + undo offered', (await rows()) === 1 && await js(`!document.getElementById('undoButton').hidden`));
    await click('#undoButton'); await sleep(350);
    check('undo: row restored', (await rows()) === 2);
  });

  await step('bulk, csv', async () => {
    await go('transactions', 'Транзакции');
    await click('[data-fin="filters-reset"]'); await waitFor(`document.querySelectorAll('.fin-row').length===7`, 'all 7 rows');
    await js(`document.querySelector('[data-fin-selectall]').click()`); await sleep(350);
    check('bulk: select all shows 7', (await bodyText()).includes('Выбрано: 7'));
    await js(`window.__blob=null;URL.createObjectURL=(b)=>{window.__blob=b;return 'blob:test'};HTMLAnchorElement.prototype.click=function(){}`);
    await click('[data-fin="export-csv"]'); await sleep(350);
    const csv = await js(`window.__blob?window.__blob.text():''`);
    const bom = await js(`window.__blob?window.__blob.slice(0,3).arrayBuffer().then(b=>[...new Uint8Array(b)].join(',')):''`);
    check('csv: starts with the UTF-8 BOM (EF BB BF)', bom === '239,187,191', bom);
    check('csv: header + 7 rows', csv.split('\r\n').filter(Boolean).length === 8, String(csv.split('\r\n').filter(Boolean).length));
    check('csv: decimal comma and marked transfers', csv.includes('Перевод (списание)') && /;2000,50;/.test(csv));
    await click('[data-fin="bulk-delete"]'); await sleep(450);
    check('bulk: all deleted', (await rows()) === 0);
    // read balances straight from the ledger right away: the "undo" toast does not wait for us
    const opening = await js(`(()=>{const r=Object.values(HVFStore.getState().records),L=HVFLedger;return L.accounts(r).map(a=>a.name+'='+L.accountBalance(r,a.id)).sort().join(', ')})()`);
    check('bulk: balances back to opening values', opening === 'Доллары=10000, Карта=100000, Наличные=20000', opening);
    const undoVisible = await js(`!document.getElementById('undoButton').hidden`);
    await click('#undoButton'); await sleep(450);
    const afterUndo = await js(`(()=>{const r=Object.values(HVFStore.getState().records),L=HVFLedger;return 'tx='+L.transactions(r).length+'; '+L.accounts(r).map(a=>a.name+'='+L.accountBalance(r,a.id)).sort().join(', ')})()`);
    check('bulk: undo restores everything (cash 149,00 = 200 - 75,50 - 75,50 + 100)', await bal('Наличные') === '149,00 BYN', 'undoVisible=' + undoVisible + '; ' + afterUndo);
  });

  await step('archive + history link', async () => {
    await go('accounts', 'Счета');
    await click(`[data-fin="account-edit"][data-id="${ids['Доллары']}"]`); await dialogOpen();
    check('account edit: currency locked after operations', await js(`document.getElementById('editorForm').elements.currency.disabled`));
    await js(`document.getElementById('editorForm').elements.archived.checked=true`); await submit(); await dialogClosed(); await sleep(250);
    const body = await bodyText();
    check('archive: moved to archive, total excludes it', body.includes('Архив (1)') && !body.includes('Всего на счетах, USD'));
    await click(`[data-fin="account-ops"][data-id="${ids['Карта']}"]`);
    await waitFor(`(document.querySelector('#content h1')?.textContent||'').startsWith('Транзакции')`, 'ops link'); await sleep(300);
    check('history link filters by account', (await js(`document.getElementById('finf-accountId').value`)) === ids['Карта']);
  });

  await step('savings goals', async () => {
    await go('savings', 'Накопления');
    check('savings: empty state', (await bodyText()).includes('Целей пока нет'));
    await click('[data-fin="goal-add"]'); await dialogOpen();
    await fill('name', 'Отпуск'); await fill('target', '1000'); await fill('currency', 'BYN'); await fill('targetDate', minskDate(100)); await submit(); await dialogClosed();
    await waitFor(`document.querySelector('.fin-goal')`, 'goal card');
    await click('[data-fin="goal-deposit"]'); await dialogOpen();
    await fill('amount', '250'); await submit(); await dialogClosed(); await sleep(300);
    let body = await bodyText();
    check('savings: 250 of 1 000 = 25%, 750 left, monthly plan shown', body.includes('25%') && body.includes('Осталось 750,00 BYN') && body.includes('в месяц'), body.slice(0, 350));
    check('savings: deposit does not change account balances', await bal('Наличные') === '149,00 BYN');
    await go('savings', 'Накопления');
    await click('[data-fin="goal-withdraw"]'); await dialogOpen();
    await fill('amount', '50'); await submit(); await dialogClosed(); await sleep(300);
    check('savings: withdraw 50 -> 200 saved, 20%', (await bodyText()).includes('20%'));
    check('savings: history has 2 entries', (await bodyText()).includes('История (2)'));
  });

  await step('recurring payments', async () => {
    await go('recurring', 'Регулярные');
    check('recurring: empty state', (await bodyText()).includes('Регулярных платежей пока нет'));
    await click('[data-fin="rec-add"]'); await dialogOpen();
    await fill('title', 'Музыка'); await fill('amount', '15'); await fill('accountId', ids['Наличные']); await fill('categoryId', 'exp-subscriptions');
    await fill('frequency', 'monthly'); await fill('interval', '1'); await fill('startDate', minskDate(-1)); await submit(); await dialogClosed();
    await waitFor(`document.querySelector('.fin-rec')`, 'recurring card'); await sleep(250);
    let body = await bodyText();
    check('recurring: due payment waits for confirmation', body.includes('Ждут подтверждения') && body.includes('Оплачено'));
    check('recurring: nothing was charged automatically (cash still 149,00)', await bal('Наличные') === '149,00 BYN');
    await go('recurring', 'Регулярные');
    await click('[data-fin="rec-confirm"]'); await dialogOpen();
    await submit(); await dialogClosed(); await sleep(300);
    check('recurring: confirm posts the expense (cash 134,00)', await bal('Наличные') === '134,00 BYN');
    await go('recurring', 'Регулярные');
    check('recurring: next payment moved to next month, no longer due', !(await bodyText()).includes('Ждут подтверждения'));
    await click('[data-fin="rec-add"]'); await dialogOpen();
    await fill('title', 'Аренда'); await fill('amount', '100'); await fill('accountId', ids['Наличные']); await fill('startDate', minskDate(-1)); await submit(); await dialogClosed(); await sleep(250);
    await click('[data-fin="rec-skip"]'); await sleep(350);
    check('recurring: skip creates no operation (cash still 134,00)', await bal('Наличные') === '134,00 BYN');
  });

  // ---- Analytics / Health / Net worth / Calendar. Expected numbers follow from the scenario above:
  // income 2 000,50; expenses 75,50 + 75,50 (today, 2nd one is the duplicate) + 15,00 (yesterday, confirmed recurring) = 166,00 BYN.
  const today = minskDate(0);
  await step('analytics', async () => {
    await goTab('analytics');
    let body = await bodyText();
    check('new tabs: tab bar has Аналитика, Здоровье, Календарь, Капитал, Курсы, Импорт, Инструменты (12 tabs)', ['Аналитика', 'Здоровье', 'Календарь', 'Капитал', 'Курсы', 'Импорт', 'Инструменты'].every((t) => body.includes(t)) && (await js(`document.querySelectorAll('.fin-tabs a').length`)) === 12);
    check('analytics: no stray "undefined" in the page header', !body.includes('undefined'));
    await click('[data-fin="ana-period"][data-id="7d"]'); await sleep(400);
    check('analytics: 7-day period is pressed and remembered', (await js(`document.querySelector('[data-fin="ana-period"][data-id="7d"]').getAttribute('aria-pressed')`)) === 'true' && (await js(`localStorage.getItem('hvf-fin-period')`)) === '7d');
    body = await bodyText();
    check('analytics: income 2 000,50 BYN', (await kpi('Доходы')) === '2 000,50 BYN', await kpi('Доходы'));
    check('analytics: expenses 166,00 BYN', (await kpi('Расходы')) === '166,00 BYN', await kpi('Расходы'));
    check('analytics: difference +1 834,50 BYN', (await kpi('Разница')) === '+1 834,50 BYN', await kpi('Разница'));
    check('analytics: savings rate 91,7%', (await kpi('Сбережения')) === '91,7%', await kpi('Сбережения'));
    check('analytics: 4 operations (transfers and goal moves excluded)', (await kpi('Операций')) === '4', await kpi('Операций'));
    check('analytics: total balance 2 714,50 BYN (archived USD account not mixed in)', (await kpi('Общий баланс')) === '2 714,50 BYN', await kpi('Общий баланс'));
    check('analytics: missing exchange rate is reported, not guessed', /нет курса/.test(body));
    const cats = await texts('.ana-split .ana-table tbody tr');
    check('analytics: categories Продукты 151,00 BYN 91% (2 ops) and Подписки 15,00 BYN 9% (1 op)', /Продукты\s+151,00 BYN\s+91%\s+2\b/.test(cats) && /Подписки\s+15,00 BYN\s+9%\s+1\b/.test(cats), cats);
    check('analytics: essential 91% + discretionary 9%, no phantom "0,1%" remainder', body.includes('Обязательные: 91%') && body.includes('Необязательные: 9%') && body.includes('Без категории: 0%') && !body.includes('0,1%'));
    const cmp = await texts('.ana-chart .ana-table tbody tr');
    check('analytics: today vs yesterday 151,00 vs 15,00 = +906,7% (nearest tenth)', /Сегодня и вчера\s+151,00 BYN\s+15,00 BYN\s+\+906,7%/.test(cmp), cmp);
    const ch = await js(`(()=>{const s=[...document.querySelectorAll('svg.fch')];return{n:s.length,labelled:s.every(x=>x.getAttribute('role')==='img'&&!!x.getAttribute('aria-label')),hits:document.querySelectorAll('.fch-hit[tabindex="0"]').length,slices:document.querySelectorAll('.fch-slice').length,expBars:[...document.querySelectorAll('.fch-bar.fch-expense')].filter(b=>+b.getAttribute('height')>0).length,tip:[...document.querySelectorAll('.fch-hit title')].some(t=>t.textContent.replace(/\\u00a0/g,' ').includes('Расходы 151,00 BYN')),bad:/NaN|undefined|Infinity/.test(document.querySelector('#content').innerHTML)}})()`);
    check('charts: 4 labelled SVG charts (bars, balance, donut, savings)', ch.n === 4 && ch.labelled, JSON.stringify(ch));
    check('charts: keyboard-focusable points; tooltip carries the real amount (Расходы 151,00 BYN)', ch.hits > 0 && ch.tip, JSON.stringify(ch));
    check('charts: donut has one slice per category (2); expense bars only for the 2 days with expenses', ch.slices === 2 && ch.expBars === 2, JSON.stringify(ch));
    check('charts: no NaN / undefined / Infinity in the SVG markup', !ch.bad);
    await hideToast(); await shotFull('desktop-analytics');
    await click('[data-fin="ana-currency"][data-id="USD"]'); await sleep(400);
    body = await bodyText();
    check('analytics: USD report does not convert BYN with an invented rate', /нет курса/.test(body) && !body.includes('2 000,50 USD'));
    await click('[data-fin="ana-currency"][data-id="BYN"]'); await sleep(400);
    await click('[data-fin="ana-cat"]');
    await waitFor(`(document.querySelector('#content h1')?.textContent||'').startsWith('Транзакции')`, 'drill-down'); await sleep(350);
    check('analytics: clicking a category opens Транзакции filtered to its 2 expenses', (await rows()) === 2, String(await rows()));
    await click('[data-fin="filters-reset"]'); await sleep(300);
    await goTab('analytics'); await click('[data-fin="ana-period"][data-id="12m"]'); await sleep(400);
    check('analytics: 12-month period switches the charts to months, numbers stay finite', (await js(`document.querySelectorAll('svg.fch').length`)) === 4 && !/NaN|undefined/.test(await bodyText()));
    await click('[data-fin="ana-period"][data-id="7d"]'); await sleep(300);
  });

  await step('financial health', async () => {
    await goTab('health');
    const body = await bodyText();
    check('health: no stray "undefined"', !body.includes('undefined'));
    const score = await texts('.ana-score-num strong'), label = await texts('.ana-score-info h2');
    check('health: score 69 «Хорошо»', score === '69' && label === 'Хорошо', score + ' / ' + label);
    const comp = await texts('.ana-components li');
    check('health: stability is excluded (needs 2 full months), others listed', /Стабильность расходов[\s\S]*не учитывается/.test(comp) && (await js(`document.querySelectorAll('.ana-components li').length`)) === 6);
    const weights = [...comp.matchAll(/вес (\d+(?:,\d+)?)%/g)].map((m) => parseFloat(m[1].replace(',', '.')));
    check('health: recalculated weights add up to 100%', weights.length === 5 && Math.abs(weights.reduce((a, b) => a + b, 0) - 100) < 0.2, weights.join('+'));
    check('health: progress bars 100 / 100 / 0 / 33 / 100', (await js(`[...document.querySelectorAll('.ana-bar')].map(b=>b.getAttribute('aria-valuenow')).join(',')`)) === '100,100,0,33,100');
    check('health: decimal comma in prose; spending 8,3% + saving 91,7% agree', !/\d\.\d/.test(comp) && comp.includes('8,3% доходов') && comp.includes('91,7% доходов'), comp.slice(0, 300));
    await hideToast(); await shotFull('desktop-health');
  });

  await step('net worth', async () => {
    await goTab('networth');
    let body = await bodyText();
    check('net worth: no stray "undefined"', !body.includes('undefined'));
    check('net worth: starts at accounts only: 2 714,50 / assets 2 714,50 / debts 0,00 / available 2 714,50', (await kpi('Чистый капитал')) === '2 714,50 BYN' && (await kpi('Активы')) === '2 714,50 BYN' && (await kpi('Обязательства')) === '0,00 BYN' && (await kpi('Доступные деньги')) === '2 714,50 BYN');
    const parts = await texts('.ana-table tr');
    check('net worth: breakdown Наличные 134,00 / Карты 2 580,50 / total 2 714,50', /Наличные\s+134,00 BYN/.test(parts) && /Карты и кошельки\s+2 580,50 BYN/.test(parts) && /Чистый капитал\s+2 714,50 BYN/.test(parts), parts);
    await click('[data-fin="nw-asset-add"]'); await dialogOpen();
    await fill('name', 'Ноутбук'); await fill('assetType', 'equipment'); await fill('amount', 'abc'); await fill('currency', 'BYN'); await submit();
    await waitFor(`document.getElementById('formError').innerText.length>0`, 'asset error');
    check('net worth: non-numeric value rejected with a message', (await formError()).includes('числом'), await formError());
    await fill('amount', '1 500,50'); await submit(); await dialogClosed(); await sleep(300);
    check('net worth: asset 1 500,50 raises net worth to 4 215,00, available money unchanged', (await kpi('Чистый капитал')) === '4 215,00 BYN' && (await kpi('Доступные деньги')) === '2 714,50 BYN', await kpi('Чистый капитал'));
    await click('[data-fin="nw-liab-add"]'); await dialogOpen();
    await fill('name', 'Долг Саше'); await fill('amount', '500'); await fill('currency', 'BYN'); await submit(); await dialogClosed(); await sleep(300);
    check('net worth: debt 500,00 lowers net worth to 3 715,00; liabilities 500,00', (await kpi('Чистый капитал')) === '3 715,00 BYN' && (await kpi('Обязательства')) === '500,00 BYN', await kpi('Чистый капитал'));
    body = await bodyText();
    check('net worth: lists show the asset (Техника) and the debt', body.includes('Ноутбук') && body.includes('Техника') && body.includes('Долг Саше'));
    await send('Page.reload'); await sleep(900);
    await waitFor(`!!document.querySelector('.fin-tabs a.active[href="#networth"]')`, 'networth after reload', 15000); await sleep(500);
    check('net worth: asset and debt survive a page reload (3 715,00)', (await kpi('Чистый капитал')) === '3 715,00 BYN', await kpi('Чистый капитал'));
    await hideToast(); await shotFull('desktop-networth');
    await click('[data-fin="nw-edit"]'); await dialogOpen();
    check('net worth: edit form is prefilled', (await js(`document.getElementById('editorForm').elements.name.value`)) === 'Ноутбук' && (await js(`document.getElementById('editorForm').elements.amount.value`)).startsWith('1500'));
    await fill('amount', '2000'); await submit(); await dialogClosed(); await sleep(300);
    check('net worth: edited asset 2 000,00 -> net worth 4 214,50', (await kpi('Чистый капитал')) === '4 214,50 BYN', await kpi('Чистый капитал'));
    await click('[data-fin="ana-currency"],[data-fin="nw-currency"][data-id="USD"]'); await sleep(400);
    body = await bodyText();
    check('net worth: USD view does not convert BYN with an invented rate', /нет курса/.test(body) && !body.includes('4 214,50 USD'));
    await click('[data-fin="nw-currency"][data-id="BYN"]'); await sleep(300);
    const stored = await js(`Object.values(HVFStore.getState().records).filter(r=>r.kind===HVFNetWorth.ASSET||r.kind===HVFNetWorth.LIABILITY).length`);
    check('net worth: asset and debt are stored as records (2)', stored === 2, String(stored));
    await js(`document.querySelectorAll('[data-fin="nw-delete"]')[0].click()`); await sleep(350);
    check('net worth: deleting the asset offers undo; net worth 2 214,50', (await js(`!document.getElementById('undoButton').hidden`)) && (await kpi('Чистый капитал')) === '2 214,50 BYN', await kpi('Чистый капитал'));
    await click('#undoButton'); await sleep(400);
    check('net worth: undo restores it (4 214,50)', (await kpi('Чистый капитал')) === '4 214,50 BYN', await kpi('Чистый капитал'));
    while (await js(`!!document.querySelector('[data-fin="nw-delete"]')`)) { await js(`document.querySelector('[data-fin="nw-delete"]').click()`); await sleep(350); }
    check('net worth: after deleting both, back to 2 714,50 and empty lists', (await kpi('Чистый капитал')) === '2 714,50 BYN' && (await bodyText()).split('Пока ничего не добавлено').length === 3);
  });

  await step('calendar', async () => {
    await goTab('calendar');
    let body = await bodyText();
    check('calendar: no stray "undefined"', !body.includes('undefined'));
    const cell = await js(`(()=>{const c=document.querySelector('.cal-cell.today');return c?{label:c.getAttribute('aria-label'),inn:c.querySelector('.cal-in')?.innerText||'',out:c.querySelector('.cal-out')?.innerText||'',sel:c.classList.contains('sel'),marks:c.querySelectorAll('.cal-marks i').length}:null})()`);
    check('calendar: today is highlighted and selected; +2 тыс. income, −151 expenses, transfer and goal marks', !!cell && cell.sel && /^\+2/.test(nb(cell.inn)) && nb(cell.out) === '\u2212151' && cell.marks === 2, JSON.stringify(cell));
    const kinds = await js(`['income','expense','transfer','goal','planned'].map(t=>t+'='+document.querySelectorAll('.cal-day .cal-entry.t-'+t).length).join(',')`);
    check('calendar: day list = 1 income, 2 expenses, 2 transfers, 2 goal moves, 0 planned', kinds === 'income=1,expense=2,transfer=2,goal=2,planned=0', kinds);
    check('calendar: day totals 2 000,50 income / 151,00 expenses', (await texts('.cal-day .cal-totals')).includes('Доходы 2 000,50 BYN · расходы 151,00 BYN'), await texts('.cal-day .cal-totals'));
    check('calendar: transfers are labelled not-income/not-expense; goal moves say the account balance is unchanged', body.includes('не доход и не расход') && body.includes('баланс счёта не меняется'));
    await hideToast(); await shotFull('desktop-calendar');
    await click('[data-fin="cal-mode"][data-id="day"]'); await sleep(300);
    await click('[data-fin="cal-prev"]'); await sleep(300);
    const prev = await texts('.cal-day .cal-entry');
    check('calendar: day view, previous day shows only the confirmed 15,00 BYN subscription', /Музыка/.test(prev) && prev.includes('15,00 BYN') && (await js(`document.querySelectorAll('.cal-day .cal-entry').length`)) === 1, prev);
    await click('[data-fin="cal-mode"][data-id="week"]'); await sleep(300);
    check('calendar: week view has 7 day sections', (await js(`document.querySelectorAll('.cal-day').length`)) === 7);
    await click('[data-fin="cal-mode"][data-id="month"]'); await sleep(300);
    await click('[data-fin="cal-today"]'); await sleep(300);
    const before = await texts('.cal-title');
    await click('[data-fin="cal-next"]'); await sleep(300);
    check('calendar: next month changes the title and drops the today highlight', (await texts('.cal-title')) !== before && !(await js(`!!document.querySelector('.cal-cell.today:not(.out)')`)));
    const nextDates = await js(`[...new Set(Object.values(HVFStore.getState().records).filter(r=>r&&r.nextDate).map(r=>r.nextDate))]`);
    if (nextDates.length === 1) {
      const target = nextDates[0];
      let guard = 0;
      while (!(await js(`!!document.querySelector('[data-fin="cal-day"][data-id="${target}"]:not(.out)')`)) && guard++ < 4) { await click('[data-fin="cal-next"]'); await sleep(250); }
      await click(`[data-fin="cal-day"][data-id="${target}"]`); await sleep(350);
      const planned = await js(`(()=>{const l=[...document.querySelectorAll('.cal-day .cal-entry.t-planned')];return{n:l.length,confirm:document.querySelectorAll('.cal-day [data-fin="rec-confirm"]').length,totals:!!document.querySelector('.cal-day .cal-totals'),txt:l.map(e=>e.innerText.replace(/\\u00a0/g,' ')).join(' | ')}})()`);
      check('calendar: next payment date shows 2 planned payments (15,00 and 100,00), not counted as spent, no confirm button yet', planned.n === 2 && planned.txt.includes('15,00 BYN') && planned.txt.includes('100,00 BYN') && !planned.totals && planned.confirm === 0, JSON.stringify(planned));
    } else check('calendar: planned payments share one next date', false, JSON.stringify(nextDates));
    // a payment that is due today must be confirmable right from the calendar and then turn into a real expense
    await goTab('recurring'); await click('[data-fin="rec-add"]'); await dialogOpen();
    await fill('title', 'Кино'); await fill('amount', '20'); await fill('accountId', ids['Наличные']); await fill('startDate', today); await submit(); await dialogClosed(); await sleep(300);
    await goTab('calendar'); await click('[data-fin="cal-today"]'); await sleep(350);
    const due = await js(`(()=>{const e=[...document.querySelectorAll('.cal-day .cal-entry.t-planned')].find(x=>x.innerText.includes('Кино'));return e?{confirm:!!e.querySelector('[data-fin="rec-confirm"]'),skip:!!e.querySelector('[data-fin="rec-skip"]')}:null})()`);
    check('calendar: a payment due today offers Подтвердить and Пропустить', !!due && due.confirm && due.skip, JSON.stringify(due));
    check('calendar: the planned payment has not touched the balance (cash 134,00)', await bal('Наличные') === '134,00 BYN');
    await goTab('calendar'); await click('[data-fin="cal-today"]'); await sleep(300);
    await js(`[...document.querySelectorAll('.cal-day .cal-entry.t-planned')].find(x=>x.innerText.includes('Кино')).querySelector('[data-fin="rec-confirm"]').click()`);
    await dialogOpen(); await submit(); await dialogClosed(); await sleep(400);
    const afterConfirm = await js(`(()=>{const ex=[...document.querySelectorAll('.cal-day .cal-entry.t-expense')].filter(x=>x.innerText.includes('Кино')).length;const pl=[...document.querySelectorAll('.cal-day .cal-entry.t-planned')].filter(x=>x.innerText.includes('Кино')).length;return ex+'/'+pl})()`);
    check('calendar: confirming turns the plan into a real expense (1 expense, 0 planned) and cash becomes 114,00', afterConfirm === '1/0' && await bal('Наличные') === '114,00 BYN', afterConfirm);
  });

  await step('tools', async () => {
    const today0 = minskDate(0);
    const fmtB = async (minor) => nb(await js("HVFMoney.format(" + minor + ",'BYN')"));
    const recs = "Object.values(HVFStore.getState().records)";
    const subsNow = async () => JSON.parse(await js("JSON.stringify(HVFTools.subscriptions(" + recs + ",{currency:'BYN',rates:HVFReport.latestRates(" + recs + "),today:'" + today0 + "'}))"));
    const ownSim = '[data-fin="tool-sim"]:not([data-id])';
    await goTab('tools');
    let body = await bodyText();
    check('tools: no stray "undefined"', !body.includes('undefined'));
    check('tools: the three calculators are there', body.includes('Сколько можно тратить в день') && body.includes('Симулятор накоплений') && body.includes('Подписки'));
    check('tools: the active tab "Инструменты" is scrolled into view', await js("(()=>{const a=document.querySelector('.fin-tabs a.active');const s=a.parentNode;const ar=a.getBoundingClientRect(),sr=s.getBoundingClientRect();return ar.left>=sr.left-1&&ar.right<=sr.right+1})()"));
    // 1) daily budget: the screen must show exactly what the pure function computes from the same data
    const endMonth = await js("HVFTools.endOfMonth('" + today0 + "')");
    const b = JSON.parse(await js("JSON.stringify(HVFTools.dailyBudget(" + recs + ",{currency:'BYN',rates:HVFReport.latestRates(" + recs + "),today:'" + today0 + "',endDate:'" + endMonth + "'}))"));
    check('tools: daily limit on screen equals the computed one', (await kpi('В день')) === await fmtB(b.freeMinor > 0 ? b.dailyMinor : 0), (await kpi('В день')) + ' vs ' + b.dailyMinor);
    check('tools: free money on screen = money on accounts minus planned payments', (await kpi('Свободно')) === await fmtB(b.freeMinor) && b.freeMinor === b.availableMinor - b.plannedExpenseMinor, String(b.freeMinor));
    await click('[data-fin="tool-period"]'); await dialogOpen();
    await fill('end', today0); await submit(); await dialogClosed(); await sleep(300);
    body = await bodyText();
    check('tools: for a single day the daily limit equals the free money', (b.freeMinor <= 0) || (body.includes('1 день') && (await kpi('В день')) === (await kpi('Свободно'))), (await kpi('В день')) + ' / ' + (await kpi('Свободно')));
    // 2) savings simulator
    await click(ownSim); await dialogOpen();
    await fill('target', 'abc'); await submit();
    await waitFor("document.getElementById('formError').innerText.length>0", 'sim error');
    check('tools: a non-numeric goal is rejected with a message', (await formError()).includes('Укажи, сколько нужно накопить'), await formError());
    await fill('target', '1200'); await fill('monthly', '100'); await fill('rate', '150'); await submit();
    await waitFor("document.getElementById('formError').innerText.length>0", 'rate error');
    check('tools: a rate above 100% is rejected', (await formError()).includes('100%'), await formError());
    await fill('rate', ''); await submit(); await dialogClosed(); await sleep(300);
    check('tools: 1 200,00 at 100,00 a month = 1 year, contributions 1 200,00', (await kpi('Срок')) === '1 год' && (await kpi('Твои взносы')) === await fmtB(120000), await kpi('Срок'));
    await click(ownSim); await dialogOpen();
    check('tools: reopening keeps the previous inputs', (await js("document.getElementById('editorForm').elements.target.value")).startsWith('1200'));
    await fill('mode', 'amount'); await fill('months', '10'); await submit(); await dialogClosed(); await sleep(300);
    check('tools: to reach 1 200,00 in 10 months you put aside 120,00 a month', (await kpi('Откладывать в месяц')) === await fmtB(12000) && (await kpi('Срок')) === '10 месяцев', await kpi('Откладывать в месяц'));
    await click(ownSim); await dialogOpen();
    await fill('mode', 'time'); await fill('target', '1000000'); await fill('monthly', '0'); await submit(); await dialogClosed(); await sleep(300);
    check('tools: no contribution and no interest says the goal is never reached', (await bodyText()).includes('не набирается'));
    await click('[data-fin="tool-sim-clear"]'); await sleep(300);
    body = await bodyText();
    check('tools: reset removes the result', !body.includes('не набирается') && !body.includes('Твои взносы'));
    const goalBtn = await js("!!document.querySelector('.nw-list [data-fin=\"tool-sim\"][data-id]')");
    if (goalBtn) {
      await click('.nw-list [data-fin="tool-sim"][data-id]'); await dialogOpen();
      check('tools: a goal pre-fills the simulator (name, target, monthly amount needed by its date)', (await js("document.getElementById('editorForm').elements.name.value")) === 'Отпуск' && (await js("document.getElementById('editorForm').elements.target.value")).startsWith('1000') && (await js("document.getElementById('editorForm').elements.monthly.value")).length > 0);
      await forceClose();
    } else check('tools: without goals the simulator says so', body.includes('Целей пока нет'));
    // 3) subscriptions
    const before = await subsNow();
    const accRec = "const recs=" + recs + ";const acc=recs.find(r=>r.kind==='fin-account'&&!r.archived&&r.currency==='BYN');";
    await js("(()=>{" + accRec + "HVFStore.applyPlan(HVFRecurring.createRecurring(recs,{id:'smoke-sub-1',title:'Облако',txType:'expense',amountMinor:1200,accountId:acc.id,categoryId:'exp-subscriptions',frequency:'monthly',startDate:'" + minskDate(10) + "',mode:'confirm',subscription:true}));return true})()");
    await sleep(300);
    await js("(()=>{" + accRec + "HVFStore.applyPlan(HVFRecurring.createRecurring(recs,{id:'smoke-sub-2',title:'Страховка',txType:'expense',amountMinor:12000,accountId:acc.id,categoryId:'exp-subscriptions',frequency:'yearly',startDate:'" + minskDate(200) + "',mode:'confirm',subscription:true}));return true})()");
    await sleep(500);
    body = await bodyText();
    check('tools: both subscriptions are listed', body.includes('Облако') && body.includes('Страховка'), body.slice(0, 200));
    check('tools: per month = before + 12,00 + 10,00 (yearly 120,00 / 12)', (await kpi('В месяц')) === await fmtB(before.monthlyMinor + 2200), (await kpi('В месяц')) + ' vs ' + (before.monthlyMinor + 2200));
    check('tools: per year is 12 times the monthly cost', (await kpi('В год')) === await fmtB((before.monthlyMinor + 2200) * 12));
    check('tools: only the monthly one (due in 10 days) is in the next 30 days', (await kpi('Ближайшие 30 дней')) === await fmtB(before.dueSoonMinor + 1200), await kpi('Ближайшие 30 дней'));
    await click('[data-fin="tool-currency"][data-id="USD"]'); await sleep(400);
    body = await bodyText();
    check('tools: in USD without a saved rate the BYN money is named as not counted, nothing is invented', body.includes('Нет курса для BYN') && (await kpi('Свободно')) === nb(await js("HVFMoney.format(0,'USD')")), body.slice(0, 200));
    await click('[data-fin="tool-currency"][data-id="BYN"]'); await sleep(300);
  });
  await step('csv import', async () => {
    const cp1251 = (str) => Buffer.from([...str].map((ch) => { const c = ch.codePointAt(0); if (c < 128) return c; if (c >= 0x410 && c <= 0x44f) return c - 0x410 + 0xC0; if (c === 0x401) return 0xA8; if (c === 0x451) return 0xB8; return 0x3F; }));
    const txCount = () => js("Object.values(HVFStore.getState().records).filter(r=>r.kind==='fin-tx').length");
    const pickFile = async (filePath) => {
      await click('[data-fin="imp-pick"]');
      const doc = await send('DOM.getDocument', { depth: 1 });
      const found = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: 'input[type=file]' });
      if (!found.nodeId) throw new Error('file input was not created');
      await send('DOM.setFileInputFiles', { files: [filePath], nodeId: found.nodeId });
      await sleep(700);
    };
    await goTab('import');
    check('tabs: the active tab "Импорт" is scrolled into view', await js("(()=>{const a=document.querySelector('.fin-tabs a.active');const s=a.parentNode;const ar=a.getBoundingClientRect(),sr=s.getBoundingClientRect();return ar.left>=sr.left-1&&ar.right<=sr.right+1})()"));
    let body = await bodyText();
    check('import: no stray "undefined"', !body.includes('undefined'));
    check('import: explains the required columns', body.includes('Обязательные колонки'));
    const acc = await js("(()=>{const a=Object.values(HVFStore.getState().records).find(r=>r.kind==='fin-account'&&!r.archived&&r.currency==='BYN');return a?a.name:null})()");
    check('import: scenario has a BYN account to import into', !!acc, String(acc));
    const csvPath = path.join(OUT, 'import-utf8.csv');
    fs.writeFileSync(csvPath, ['Дата;Сумма;Тип;Счёт;Название',
      '2026-12-01;-12,50;расход;' + acc + ';Импорт кофе',
      '2026-12-01;1000;доход;' + acc + ';Импорт аванс',
      '31.13.2026;-5;расход;' + acc + ';Плохая дата',
      '2026-12-02;abc;расход;' + acc + ';Плохая сумма',
      '2026-12-02;-3;расход;Нет такого счёта;Чужой счёт'].join('\n'), 'utf8');
    const before = await txCount();
    await pickFile(csvPath);
    body = await bodyText();
    check('import: preview shows 2 new, 0 existing, 3 with errors out of 5 rows', (await kpi('Новых')) === '2' && (await kpi('Уже есть')) === '0' && (await kpi('С ошибками')) === '3' && (await kpi('Всего строк')) === '5', body.slice(0, 300));
    check('import: every error row says why (date, amount, account)', body.includes('Неверная дата') && body.includes('Неверная сумма') && body.includes('не найден'), body.slice(0, 600));
    check('import: nothing is saved before the confirmation', (await txCount()) === before, String(await txCount()) + ' vs ' + before);
    await hideToast(); await shotFull('desktop-import');
    await click('[data-fin="imp-confirm"]'); await sleep(500);
    body = await bodyText();
    check('import: confirming adds exactly the 2 valid rows', (await txCount()) === before + 2 && body.includes('Добавлено операций: 2'), String(await txCount()) + ' / ' + body.slice(0, 160));
    await pickFile(csvPath);
    check('import: the same file again adds nothing (2 already exist) and offers no confirm button', (await kpi('Новых')) === '0' && (await kpi('Уже есть')) === '2' && (await js("!document.querySelector('[data-fin=\"imp-confirm\"]')")));
    const cpPath = path.join(OUT, 'import-1251.csv');
    fs.writeFileSync(cpPath, cp1251('Дата;Сумма;Название\n2026-12-03;-7,00;Кофе в Минске'));
    await pickFile(cpPath);
    check('import: a windows-1251 bank file is decoded and previewed (1 new)', (await kpi('Новых')) === '1', (await bodyText()).slice(0, 300));
    await click('[data-fin="imp-confirm"]'); await sleep(500);
    check('import: the windows-1251 title arrives as readable Cyrillic', await js("Object.values(HVFStore.getState().records).some(r=>r.kind==='fin-tx'&&r.title==='Кофе в Минске')"));
    const emptyPath = path.join(OUT, 'import-empty.csv');
    fs.writeFileSync(emptyPath, '');
    await pickFile(emptyPath);
    check('import: an empty file is rejected with a message', (await bodyText()).includes('Файл пустой'), (await bodyText()).slice(0, 200));
    check('import: total of 3 operations imported, nothing else changed', (await txCount()) === before + 3, String(await txCount()) + ' vs ' + before);
  });
  await step('exchange rates', async () => {
    await goTab('rates');
    check('tabs: the active tab "Курсы" is scrolled into view', await js("(()=>{const a=document.querySelector('.fin-tabs a.active');const s=a.parentNode;const ar=a.getBoundingClientRect(),sr=s.getBoundingClientRect();return ar.left>=sr.left-1&&ar.right<=sr.right+1})()"));
    let body = await bodyText();
    check('rates: no stray "undefined"', !body.includes('undefined'));
    check('rates: empty state says there are no rates yet', body.includes('Курсов пока нет'), body.slice(0, 160));
    await click('[data-fin="rates-add"]'); await dialogOpen();
    await fill('date', minskDate(0)); await fill('USD', 'abc'); await submit();
    await waitFor("document.getElementById('formError').innerText.length>0", 'rate error');
    check('rates: a non-numeric rate is rejected with a message', (await formError()).includes('положительным'), await formError());
    await fill('USD', '3,04'); await fill('EUR', '3.5'); await submit(); await dialogClosed(); await sleep(300);
    body = await bodyText();
    check('rates: manual rates are listed (1 USD = 3,0400 BYN, 1 EUR = 3,5000 BYN, RUB has no rate)', body.includes('1 USD = 3,0400 BYN') && body.includes('1 EUR = 3,5000 BYN') && /RUB[\s\S]{0,40}нет курса/.test(body), body.slice(0, 400));
    check('rates: the saved rate converts money exactly (100,00 USD -> 304,00 BYN)', (await js("HVFMoney.convert(10000,'USD','BYN',HVFReport.latestRates(Object.values(HVFStore.getState().records)))")) === 30400);
    await send('Page.reload'); await sleep(900);
    await waitFor("!!document.querySelector('.fin-tabs a.active[href=\"#rates\"]')", 'rates after reload', 15000); await sleep(500);
    body = await bodyText();
    check('rates: saved rates survive a page reload', body.includes('1 USD = 3,0400 BYN'), body.slice(0, 200));
    await js("(()=>{window.__nativeFetch=window.__nativeFetch||window.fetch.bind(window);window.fetch=(u,o)=>String(u).includes('api/rates')?Promise.resolve(new Response(JSON.stringify([{Cur_Abbreviation:'USD',Cur_Scale:1,Cur_OfficialRate:3.1,Date:'" + minskDate(0) + "T00:00:00'},{Cur_Abbreviation:'EUR',Cur_Scale:1,Cur_OfficialRate:3.6,Date:'" + minskDate(0) + "T00:00:00'},{Cur_Abbreviation:'RUB',Cur_Scale:100,Cur_OfficialRate:3.8,Date:'" + minskDate(0) + "T00:00:00'},{Cur_Abbreviation:'PLN',Cur_Scale:10,Cur_OfficialRate:8.4,Date:'" + minskDate(0) + "T00:00:00'},{Cur_Abbreviation:'JPY',Cur_Scale:100,Cur_OfficialRate:2.1,Date:'" + minskDate(0) + "T00:00:00'}]),{status:200,headers:{'Content-Type':'application/json'}})):window.__nativeFetch(u,o);return true})()");
    await click('[data-fin="rates-fetch"]');
    await waitFor("document.querySelector('#content').innerText.includes('1 RUB')", 'rates fetched', 8000); await sleep(300);
    body = await bodyText();
    check('rates: NBRB update fills all four currencies (RUB per 100 and PLN per 10 divided out)', body.includes('1 USD = 3,1000 BYN') && body.includes('1 EUR = 3,6000 BYN') && body.includes('1 RUB = 0,0380 BYN') && body.includes('1 PLN = 0,8400 BYN'), body.slice(0, 500));
    check('rates: unsupported currencies from NBRB are ignored', !body.includes('JPY'));
    await js("window.fetch=()=>Promise.reject(new Error('offline'))");
    await click('[data-fin="rates-fetch"]');
    await waitFor("(document.getElementById('toast')?.innerText||'').includes('Не удалось')", 'fetch failure toast', 8000);
    check('rates: a failed NBRB request says so and keeps the saved rates', (await bodyText()).includes('1 USD = 3,1000 BYN'));
    await hideToast(); await shotFull('desktop-rates');
    await click('[data-fin="rates-edit"]'); await dialogOpen();
    check('rates: edit form is prefilled with the saved rate', (await js("document.getElementById('editorForm').elements.USD.value")) === '3,1000');
    await forceClose();
    await click('[data-fin="rates-delete"]'); await sleep(400);
    body = await bodyText();
    check('rates: deleting the only record returns to the empty state', body.includes('Курсов пока нет'), body.slice(0, 160));
  });
  await step('regression + screenshots', async () => {
    for (const [hash, title] of [['day', 'Сегодня'], ['money', 'Бюджет'], ['goals', 'Цели'], ['week', 'Неделя'], ['settings', 'Настройки']]) {
      await js(`location.hash=${q(hash)}`); await sleep(450);
      check('regression: #' + hash + ' renders', (await js(`document.querySelector('#content h1')?.textContent||''`)).length > 0);
    }
    check('nav: Счета highlighted on a finance sub-screen', await (async () => { await js(`location.hash='budgets'`); await sleep(450); return js(`document.querySelector('[data-view="accounts"]').classList.contains('active')`); })());
    check('nav: Транзакции also highlights Счета', await (async () => { await js(`location.hash='transactions'`); await sleep(450); return js(`document.querySelector('[data-view="accounts"]').classList.contains('active')`); })());
    check('nav: no separate Операции item', await js(`!document.querySelector('[data-view="transactions"]')`));
    for (const [hash, title, name] of [['accounts', 'Счета', 'accounts'], ['transactions', 'Транзакции', 'transactions'], ['budgets', 'Бюджеты', 'budgets'], ['savings', 'Накопления', 'savings'], ['recurring', 'Регулярные', 'recurring']]) {
      await go(hash, title); await shot('desktop-' + name);
    }
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(500);
    const navOverlap = await js(`(()=>{const items=[...document.querySelectorAll('.nav a')].filter(a=>a.offsetParent);const boxes=items.map(a=>{const s=[...a.querySelectorAll('span')].filter(x=>x.children.length===0&&x.textContent.trim()&&x.offsetParent).pop();const r=s.getBoundingClientRect();return{t:s.textContent,l:r.left,r:r.right}});const bad=[];for(let i=1;i<boxes.length;i++)if(boxes[i].l<boxes[i-1].r-0.5)bad.push(boxes[i-1].t+'/'+boxes[i].t);return bad.join(', ')+' | items='+items.length})()`);
    check('mobile: bottom-nav labels do not overlap', navOverlap.startsWith(' |') || navOverlap.startsWith('|'), navOverlap);
    for (const [hash, title, name] of [['accounts', 'Счета', 'accounts'], ['transactions', 'Транзакции', 'transactions'], ['budgets', 'Бюджеты', 'budgets'], ['savings', 'Накопления', 'savings'], ['recurring', 'Регулярные', 'recurring']]) {
      await go(hash, title); await sleep(250); await shot('mobile-' + name);
      const overflow = await js(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
      check('mobile: no horizontal overflow on #' + hash, overflow <= 1, String(overflow));
    }
    await js(`location.hash='accounts'`); await sleep(400);
    await click('[data-fin="account-add"]'); await sleep(500); await shot('mobile-dialog'); await forceClose();
  });
} catch (error) {
  check('SCRIPT', false, error.message);
}

const consoleErrors = events.filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error') || (e.method === 'Log.entryAdded' && e.params.entry.level === 'error'))
  .map((e) => e.method === 'Runtime.exceptionThrown' ? (e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text)
    : e.method === 'Log.entryAdded' ? e.params.entry.text + ' ' + (e.params.entry.url || '') : e.params.args.map((a) => a.value || a.description).join(' '));
const failed = results.filter((r) => !r.ok);
console.log(`CHECKS: ${results.length - failed.length}/${results.length} passed`);
failed.forEach((r) => console.log('  FAIL: ' + r.name + (r.detail ? '  ->  ' + String(r.detail).replace(/\s+/g, ' ').slice(0, 280) : '')));
const unique = [...new Set(consoleErrors)];
console.log(`CONSOLE ERRORS: ${unique.length}`);
unique.slice(0, 8).forEach((e) => console.log('  ' + String(e).slice(0, 240)));
console.log('SCREENSHOTS: ' + OUT);
try { ws?.close(); } catch { /* ignore */ }
chrome.kill(); server.close();
setTimeout(() => process.exit(failed.length || unique.length ? 1 : 0), 300);
