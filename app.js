/* نقطة بيع المعمل — تطبيق أوفلاين كامل، مفيش سيرفر ومفيش مكتبات خارجية */
'use strict';

const DB_NAME = 'labpos-mobile';
const DB_VER = 1;
const STORES = ['tests', 'patients', 'invoices', 'moves', 'meta'];
const LOW_DEFAULT = 5;

let db = null;

const state = {
  view: 'dashboard',
  patient: null,
  sex: '',
  cart: [],
  discount: 0,
  currency: 'ج.م',
  labName: 'معمل النور للتحاليل',
  tests: [],
  query: ''
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/* ------------------------------ أدوات صغيرة ------------------------------ */

function uid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* أرقام عربية إلى إنجليزية */
function num(v) {
  const map = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9', '٫': '.', '،': '' };
  const s = String(v == null ? '' : v).replace(/[٠-٩۰-۹٫،]/g, ch => map[ch] ?? '');
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}

function money(n) {
  return fmtNum(num(n)) + ' ' + state.currency;
}

function fmtNum(n) {
  const v = num(n).toFixed(2);
  const [i, d] = v.split('.');
  return i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + d;
}

function compact(n) {
  const v = num(n);
  if (v >= 1000000) return (v / 1000000).toFixed(1) + 'M';
  if (v >= 1000) return (v / 1000).toFixed(v >= 10000 ? 0 : 1) + 'k';
  return String(Math.round(v));
}

const ymd = d => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

function fmtTime(iso) {
  const d = new Date(iso);
  let h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  const suf = h < 12 ? 'ص' : 'م';
  h = h % 12 || 12;
  return `${h}:${m} ${suf}`;
}

function fmtDate(iso) {
  const d = new Date(iso);
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
}

const WEEKDAY = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];

let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

/* ------------------------------ قاعدة البيانات ------------------------------ */

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('tests')) d.createObjectStore('tests', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('patients')) d.createObjectStore('patients', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('invoices')) d.createObjectStore('invoices', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('moves')) d.createObjectStore('moves', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const pReq = req => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

const dbAll = name => pReq(db.transaction(name, 'readonly').objectStore(name).getAll());
const dbPut = (name, val) => pReq(db.transaction(name, 'readwrite').objectStore(name).put(val));
const dbDel = (name, key) => pReq(db.transaction(name, 'readwrite').objectStore(name).delete(key));
const dbClear = name => pReq(db.transaction(name, 'readwrite').objectStore(name).clear());

async function metaGet(key) {
  const row = await pReq(db.transaction('meta', 'readonly').objectStore('meta').get(key));
  return row ? row.value : undefined;
}
function metaSet(key, value) {
  return dbPut('meta', { key, value });
}

/* ------------------------------ بيانات البداية ------------------------------ */

const SAMPLE_TESTS = [
  ['صورة دم كاملة (CBC)', 80, 40, 5],
  ['سكر صائم', 30, 60, 10],
  ['وظائف كبد', 150, 15, 5],
  ['وظائف كلى', 140, 12, 5],
  ['تحليل بول كامل', 40, 50, 10],
  ['فيتامين د', 350, 8, 3],
  ['هرمون الغدة (TSH)', 180, 10, 3],
  ['بروتين سي التفاعلي (CRP)', 60, 25, 5]
];

async function seed() {
  for (const [name, price, stock, lowAt] of SAMPLE_TESTS) {
    await dbPut('tests', { id: uid(), name, price, stock, lowAt, createdAt: new Date().toISOString() });
  }
  await metaSet('patientSeq', 0);
  await metaSet('invoiceSeq', { day: '', n: 0 });
  await metaSet('labName', state.labName);
  await metaSet('currency', state.currency);
  await metaSet('seeded', true);
}

/* ------------------------------ واجهة: التنقل ------------------------------ */

function switchView(view) {
  state.view = view;
  $$('.view').forEach(v => { v.hidden = v.id !== 'view-' + view; });
  $$('.tab').forEach(t => t.classList.toggle('on', t.dataset.view === view));
  window.scrollTo(0, 0);
  if (view === 'dashboard') renderDashboard();
  if (view === 'invoices') renderInvoices();
  if (view === 'tests') renderTestEditor();
  if (view === 'data') renderStats();
}

/* ------------------------------ المريض ------------------------------ */

function readPatientForm() {
  return {
    name: $('#pName').value.trim(),
    phone: $('#pPhone').value.trim(),
    age: $('#pAge').value.trim() === '' ? null : num($('#pAge').value),
    sex: state.sex || ''
  };
}

function patientFormMatches(p, f) {
  return p && p.name === f.name && (p.phone || '') === f.phone &&
    String(p.age == null ? '' : p.age) === String(f.age == null ? '' : f.age) &&
    (p.sex || '') === f.sex;
}

async function ensurePatient(force) {
  const f = readPatientForm();
  if (!f.name) { toast('اكتب اسم المريض الأول'); $('#pName').focus(); return null; }
  if (!force && patientFormMatches(state.patient, f)) return state.patient;

  const seq = (await metaGet('patientSeq') || 0) + 1;
  const patient = {
    id: uid(),
    number: seq,
    name: f.name,
    phone: f.phone,
    age: f.age,
    sex: f.sex,
    createdAt: new Date().toISOString()
  };
  await dbPut('patients', patient);
  await metaSet('patientSeq', seq);
  state.patient = patient;
  renderPatientBadge();
  return patient;
}

function renderPatientBadge() {
  const el = $('#patientNo');
  if (state.patient) {
    el.textContent = 'مريض رقم ' + state.patient.number;
    el.classList.add('warn');
  } else {
    el.textContent = 'مش محفوظ';
    el.classList.remove('warn');
  }
}

function resetPatientForm() {
  state.patient = null;
  state.sex = '';
  $('#pName').value = '';
  $('#pPhone').value = '';
  $('#pAge').value = '';
  $$('#pSex button').forEach(b => b.classList.toggle('on', b.dataset.sex === ''));
  renderPatientBadge();
}

/* ------------------------------ التحاليل + السلة ------------------------------ */

function renderTestPicker() {
  const box = $('#testResults');
  const q = state.query.trim().toLowerCase();
  const list = state.tests
    .filter(t => !q || t.name.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name, 'ar'));

  if (!list.length) {
    box.innerHTML = '<div class="empty">مفيش تحليل بالاسم ده. ضيفه من تاب «التحاليل».</div>';
    return;
  }

  box.innerHTML = list.map(t => {
    const low = num(t.stock) <= num(t.lowAt == null ? LOW_DEFAULT : t.lowAt);
    return `<button type="button" class="test-item" data-add="${esc(t.id)}">
      <span>
        <span>${esc(t.name)}</span><br>
        <span class="stocktag ${low ? 'low' : ''}">المخزون: ${num(t.stock)}</span>
      </span>
      <span class="price">${fmtNum(t.price)}</span>
    </button>`;
  }).join('');
}

function addToCart(testId) {
  const test = state.tests.find(t => t.id === testId);
  if (!test) return;
  const line = state.cart.find(l => l.testId === testId);
  if (line) line.qty += 1;
  else state.cart.push({ testId, name: test.name, price: num(test.price), qty: 1 });
  renderCart();
}

function cartSubtotal() {
  return state.cart.reduce((s, l) => s + num(l.price) * num(l.qty), 0);
}

function cartTotals() {
  const subtotal = cartSubtotal();
  const discount = Math.min(Math.max(num(state.discount), 0), subtotal);
  return { subtotal, discount, total: Math.max(subtotal - discount, 0) };
}

function renderCart() {
  const box = $('#cartList');
  if (!state.cart.length) {
    box.innerHTML = '<div class="empty">اضغط على تحليل من فوق عشان يتضاف للفاتورة.</div>';
  } else {
    box.innerHTML = state.cart.map((l, i) => `
      <div class="cart-row">
        <div class="ctop">
          <span class="cname">${esc(l.name)}</span>
          <button type="button" class="remove" data-remove="${i}" aria-label="شيل">✕</button>
        </div>
        <div class="cline">${fmtNum(l.price)} × ${num(l.qty)} = <b>${fmtNum(num(l.price) * num(l.qty))}</b></div>
        <div class="qty">
          <button type="button" data-minus="${i}" aria-label="أقل">−</button>
          <b>${num(l.qty)}</b>
          <button type="button" data-plus="${i}" aria-label="أكتر">+</button>
        </div>
      </div>`).join('');
  }

  const t = cartTotals();
  const count = state.cart.reduce((s, l) => s + num(l.qty), 0);
  $('#cartCount').textContent = count + ' تحليل';
  $('#tSubtotal').textContent = money(t.subtotal);
  $('#tTotal').textContent = money(t.total);
  $('#saveInvoice').disabled = !state.cart.length;
}

/* ------------------------------ حفظ الفاتورة ------------------------------ */

async function saveInvoice() {
  if (!state.cart.length) { toast('ضيف تحليل واحد على الأقل'); return; }

  const f = readPatientForm();
  if (!f.name) { toast('اكتب اسم المريض الأول'); switchView('pos'); $('#pName').focus(); return; }

  const patient = await ensurePatient(false);
  if (!patient) return;

  const t = cartTotals();
  const now = new Date();
  const dayKey = ymd(now);

  let seqObj = await metaGet('invoiceSeq');
  if (!seqObj || seqObj.day !== dayKey) seqObj = { day: dayKey, n: 0 };
  seqObj = { day: dayKey, n: seqObj.n + 1 };
  await metaSet('invoiceSeq', seqObj);

  const invoice = {
    id: uid(),
    number: `${dayKey}-${String(seqObj.n).padStart(3, '0')}`,
    seq: seqObj.n,
    day: dayKey,
    createdAt: now.toISOString(),
    patientId: patient.id,
    patientNumber: patient.number,
    patientName: patient.name,
    patientPhone: patient.phone,
    items: state.cart.map(l => ({ testId: l.testId, name: l.name, price: num(l.price), qty: num(l.qty) })),
    subtotal: t.subtotal,
    discount: t.discount,
    total: t.total,
    currency: state.currency,
    labName: state.labName
  };
  await dbPut('invoices', invoice);

  /* المخزون بينقص لوحده */
  for (const line of invoice.items) {
    const test = state.tests.find(x => x.id === line.testId);
    if (!test) continue;
    test.stock = num(test.stock) - num(line.qty);
    await dbPut('tests', test);
    await dbPut('moves', {
      id: uid(),
      testId: test.id,
      name: test.name,
      delta: -num(line.qty),
      reason: 'فاتورة',
      ref: invoice.number,
      at: now.toISOString()
    });
  }

  state.cart = [];
  state.discount = 0;
  $('#discount').value = '';
  resetPatientForm();
  await refresh();
  switchView('invoices');
  openInvoiceSheet(invoice);
  toast('اتحفظت فاتورة ' + invoice.number);
}

/* ------------------------------ الفواتير ------------------------------ */

function todayInvoices(invoices) {
  const key = ymd(new Date());
  return invoices.filter(i => i.day === key).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function renderInvoices() {
  const box = $('#invoiceList');
  if (!state.invoicesCache) return;
  const list = todayInvoices(state.invoicesCache);

  $('#dayTotal').textContent = money(list.reduce((s, i) => s + num(i.total), 0));
  $('#dayCount').textContent = String(list.length);

  if (!list.length) {
    box.innerHTML = '<div class="empty">مفيش فواتير النهاردة لسه.</div>';
    return;
  }
  box.innerHTML = list.map(inv => `
    <button type="button" class="inv" data-inv="${esc(inv.id)}">
      <span class="meta">
        <span class="who">${esc(inv.patientName)}</span>
        <span class="sub">فاتورة ${esc(inv.number)} · ${fmtTime(inv.createdAt)} · ${inv.items.reduce((s, it) => s + num(it.qty), 0)} تحليل</span>
      </span>
      <span class="amt">${fmtNum(inv.total)}</span>
    </button>`).join('');
}

function invoiceText(inv) {
  const lines = [];
  lines.push((inv.labName || state.labName));
  lines.push('فاتورة رقم: ' + inv.number);
  lines.push('التاريخ: ' + fmtDate(inv.createdAt) + ' — ' + fmtTime(inv.createdAt));
  lines.push('المريض: ' + inv.patientName + ' (رقم ' + inv.patientNumber + ')');
  if (inv.patientPhone) lines.push('التليفون: ' + inv.patientPhone);
  lines.push('—————————');
  for (const it of inv.items) {
    lines.push(`${it.name} × ${it.qty} = ${fmtNum(num(it.price) * num(it.qty))}`);
  }
  lines.push('—————————');
  lines.push('المجموع: ' + fmtNum(inv.subtotal));
  if (num(inv.discount) > 0) lines.push('الخصم: ' + fmtNum(inv.discount));
  lines.push('المطلوب: ' + fmtNum(inv.total) + ' ' + (inv.currency || state.currency));
  lines.push('شكرًا لزيارتكم');
  return lines.join('\n');
}

function openInvoiceSheet(inv) {
  $('#sheetTitle').textContent = 'فاتورة ' + inv.number;
  const rows = inv.items.map(it =>
    `<div class="line"><span>${esc(it.name)} × ${num(it.qty)}</span><b>${fmtNum(num(it.price) * num(it.qty))}</b></div>`).join('');
  $('#sheetBody').innerHTML = `
    <div class="kv"><span>المريض</span><b>${esc(inv.patientName)} — رقم ${inv.patientNumber}</b></div>
    <div class="kv"><span>التاريخ</span><b>${fmtDate(inv.createdAt)} ${fmtTime(inv.createdAt)}</b></div>
    ${inv.patientPhone ? `<div class="kv"><span>التليفون</span><b>${esc(inv.patientPhone)}</b></div>` : ''}
    ${rows}
    <div class="kv"><span>المجموع</span><b>${money(inv.subtotal)}</b></div>
    ${num(inv.discount) > 0 ? `<div class="kv"><span>الخصم</span><b>− ${money(inv.discount)}</b></div>` : ''}
    <div class="total"><span>المطلوب</span><b>${money(inv.total)}</b></div>`;

  $('#sheetActions').innerHTML = `
    <button type="button" class="btn btn-primary" id="shareInv">مشاركة</button>
    <button type="button" class="btn btn-ghost" id="downloadInv">تنزيل</button>
    <button type="button" class="btn btn-ghost full" id="closeSheet">قفل</button>`;

  $('#shareInv').onclick = () => shareText(invoiceText(inv), 'فاتورة ' + inv.number);
  $('#downloadInv').onclick = () => downloadFile(
    new Blob([invoiceText(inv)], { type: 'text/plain;charset=utf-8' }),
    `فاتورة-${inv.number}.txt`
  );
  $('#closeSheet').onclick = closeSheet;
  $('#sheet').hidden = false;
}

function closeSheet() { $('#sheet').hidden = true; }

async function shareText(text, title) {
  if (navigator.share) {
    try { await navigator.share({ title: title || 'فاتورة', text }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(text);
    toast('اتنقلت الفاتورة — الصقها في واتساب أو أي مكان');
  } catch (e) {
    toast('المشاركة مش متاحة على المتصفح ده');
  }
}

function downloadFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
}

/* ------------------------------ لوحة التحكم ------------------------------ */

function renderDashboard() {
  const invoices = state.invoicesCache || [];
  const today = todayInvoices(invoices);
  const total = today.reduce((s, i) => s + num(i.total), 0);
  const items = today.reduce((s, i) => s + i.items.reduce((x, it) => x + num(it.qty), 0), 0);
  const count = today.length;

  $('#dTodayTotal').textContent = money(total);
  $('#dTodayCount').textContent = String(count);
  $('#dTodayItems').textContent = String(items);
  $('#dTodayAvg').textContent = count ? fmtNum(total / count) : '0.00';

  /* آخر ٧ أيام */
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    days.push({ key: ymd(d), date: d, total: 0 });
  }
  for (const inv of invoices) {
    const slot = days.find(x => x.key === inv.day);
    if (slot) slot.total += num(inv.total);
  }
  const max = Math.max(...days.map(d => d.total), 1);
  const todayKey = ymd(new Date());
  $('#dWeekTotal').textContent = money(days.reduce((s, d) => s + d.total, 0));
  $('#dChart').innerHTML = days.map(d => {
    const h = d.total > 0 ? Math.max(6, Math.round(d.total / max * 100)) : 3;
    const cls = 'bar' + (d.total > 0 ? ' has' : '') + (d.key === todayKey ? ' today' : '');
    return `<div class="bar-wrap">
      <span class="bar-val">${d.total > 0 ? compact(d.total) : ''}</span>
      <div class="${cls}" style="height:${h}%"></div>
      <span class="bar-day">${WEEKDAY[d.date.getDay()].slice(0, 4)}</span>
    </div>`;
  }).join('');

  /* الأكثر مبيعًا النهاردة */
  const agg = new Map();
  for (const inv of today) {
    for (const it of inv.items) {
      const cur = agg.get(it.name) || { qty: 0, amount: 0 };
      cur.qty += num(it.qty);
      cur.amount += num(it.price) * num(it.qty);
      agg.set(it.name, cur);
    }
  }
  const top = Array.from(agg.entries()).sort((a, b) => b[1].qty - a[1].qty).slice(0, 5);
  $('#dTop').innerHTML = top.length
    ? top.map(([name, v]) => `<div class="trow"><span class="name">${esc(name)}</span><span class="num">عدد ${v.qty} · ${fmtNum(v.amount)}</span></div>`).join('')
    : '<div class="empty">لسه مفيش مبيعات النهاردة.</div>';

  /* تنبيهات المخزون */
  const low = state.tests
    .filter(t => num(t.stock) <= num(t.lowAt == null ? LOW_DEFAULT : t.lowAt))
    .sort((a, b) => num(a.stock) - num(b.stock));
  $('#dLowCount').textContent = String(low.length);
  $('#dLow').innerHTML = low.length
    ? low.map(t => `<div class="low-item"><span>${esc(t.name)}</span><b>${num(t.stock)} باقي</b></div>`).join('')
    : '<div class="empty">كل حاجة مخزونها تمام.</div>';
}

/* ------------------------------ محرر التحاليل والمخزون ------------------------------ */

function renderTestEditor() {
  const box = $('#testEditor');
  const list = state.tests.slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  box.innerHTML = list.map(t => {
    const lowAt = num(t.lowAt == null ? LOW_DEFAULT : t.lowAt);
    const low = num(t.stock) <= lowAt;
    return `<div class="erow" data-id="${esc(t.id)}">
      <div class="ename">
        <input type="text" value="${esc(t.name)}" data-field="name" aria-label="اسم التحليل">
        <button type="button" class="del" data-del="${esc(t.id)}" aria-label="مسح"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16"/><path d="M9 6V4h6v2"/><path d="M6.5 6l1 14h9l1-14"/><path d="M10 10v6"/><path d="M14 10v6"/></svg></button>
      </div>
      <div class="erow2">
        <div class="mini">
          <label>السعر</label>
          <input type="number" inputmode="decimal" min="0" step="1" value="${num(t.price)}" data-field="price" aria-label="السعر">
        </div>
        <div class="mini">
          <label>تنبيه عند</label>
          <input type="number" inputmode="numeric" min="0" step="1" value="${lowAt}" data-field="lowAt" aria-label="حد التنبيه">
        </div>
      </div>
      <div class="stockline">
        <span class="stocklabel">المخزون</span>
        <input type="number" inputmode="numeric" step="1" value="${num(t.stock)}" data-field="stock" class="stockinput ${low ? 'low' : ''}" aria-label="المخزون">
        <button type="button" data-addstock="${esc(t.id)}">+ 10</button>
        ${low ? '<span class="stocktag low">قرب يخلص</span>' : ''}
      </div>
    </div>`;
  }).join('');
  renderMoves();
}

function renderMoves() {
  const box = $('#moveList');
  const list = (state.movesCache || []).slice().sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);
  box.innerHTML = list.length
    ? list.map(m => `<div class="trow">
        <span class="name">${esc(m.name)}</span>
        <span class="num">${m.delta > 0 ? '+' : ''}${num(m.delta)} · ${esc(m.reason)}${m.ref ? ' · ' + esc(m.ref) : ''}</span>
      </div>`).join('')
    : '<div class="empty">مفيش حركات مخزون لسه.</div>';
}

async function logMove(test, delta, reason) {
  if (!delta) return;
  await dbPut('moves', { id: uid(), testId: test.id, name: test.name, delta, reason, ref: '', at: new Date().toISOString() });
}

/* ------------------------------ بيانات / نسخة احتياطية ------------------------------ */

function renderStats() {
  const inv = state.invoicesCache || [];
  const all = state.patientsCache || [];
  $('#stats').innerHTML = `
    <div><span>مرضى</span><b>${all.length}</b></div>
    <div><span>فواتير</span><b>${inv.length}</b></div>
    <div><span>تحاليل</span><b>${state.tests.length}</b></div>`;
  $('#labName').value = state.labName;
  $('#currency').value = state.currency;
}

async function exportBackup() {
  const data = {
    app: 'lab-pos-mobile',
    version: 1,
    exportedAt: new Date().toISOString(),
    meta: {
      labName: state.labName,
      currency: state.currency,
      patientSeq: (await metaGet('patientSeq')) || 0,
      invoiceSeq: (await metaGet('invoiceSeq')) || { day: '', n: 0 }
    },
    tests: await dbAll('tests'),
    patients: await dbAll('patients'),
    invoices: await dbAll('invoices'),
    moves: await dbAll('moves')
  };
  const name = `lab-pos-backup-${ymd(new Date())}.json`;
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });

  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'نسخة احتياطية', text: 'نسخة من بيانات نقطة البيع' });
      toast('جاهزة — اختار مكان الحفظ');
      return;
    } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  downloadFile(blob, name);
  toast('اتنزلت النسخة: ' + name);
}

async function importBackup(file) {
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch (e) {
    toast('الملف مش JSON صالح');
    return;
  }
  if (!data || data.app !== 'lab-pos-mobile' || !Array.isArray(data.tests) || !Array.isArray(data.invoices)) {
    toast('الملف ده مش نسخة من التطبيق');
    return;
  }
  const patients = Array.isArray(data.patients) ? data.patients : [];
  const moves = Array.isArray(data.moves) ? data.moves : [];
  const ok = window.confirm(
    `الاستيراد هيستبدل كل اللي على الموبايل حاليًا بـ:\n` +
    `${data.tests.length} تحليل، ${patients.length} مريض، ${data.invoices.length} فاتورة.\nتكمل؟`
  );
  if (!ok) return;

  for (const s of ['tests', 'patients', 'invoices', 'moves', 'meta']) await dbClear(s);
  for (const t of data.tests) await dbPut('tests', t);
  for (const p of patients) await dbPut('patients', p);
  for (const i of data.invoices) await dbPut('invoices', i);
  for (const m of moves) await dbPut('moves', m);

  const m = data.meta || {};
  await metaSet('seeded', true);
  await metaSet('labName', m.labName || state.labName);
  await metaSet('currency', m.currency || state.currency);
  await metaSet('patientSeq', num(m.patientSeq));
  await metaSet('invoiceSeq', m.invoiceSeq || { day: '', n: 0 });

  state.labName = m.labName || state.labName;
  state.currency = m.currency || state.currency;
  state.cart = [];
  state.discount = 0;
  $('#discount').value = '';
  resetPatientForm();
  await refresh();
  switchView('dashboard');
  toast('تم الاستيراد: ' + data.invoices.length + ' فاتورة');
}

async function wipeAll() {
  if (!window.confirm('هيتم مسح كل البيانات من الموبايل. متأكد؟')) return;
  if (!window.confirm('آخر تأكيد: مفيش رجوع بعد المسح إلا من نسخة احتياطية. أمسح؟')) return;
  for (const s of STORES) await dbClear(s);
  state.cart = [];
  state.discount = 0;
  $('#discount').value = '';
  await seed();
  resetPatientForm();
  await refresh();
  switchView('dashboard');
  toast('اتمسحت البيانات ورجعنا لقائمة التحاليل المبدئية');
}

/* ------------------------------ تحديث الحالة ------------------------------ */

async function refresh() {
  state.tests = await dbAll('tests');
  state.invoicesCache = await dbAll('invoices');
  state.patientsCache = await dbAll('patients');
  state.movesCache = await dbAll('moves');
  $('#appTitle').textContent = state.labName;
  document.title = state.labName + ' — نقطة بيع';
  renderPatientBadge();
  renderTestPicker();
  renderCart();
  renderDashboard();
  renderInvoices();
  renderStats();
  if (state.view === 'tests') renderTestEditor();
}

/* ------------------------------ ربط الأحداث ------------------------------ */

function bind() {
  $$('.tab').forEach(t => t.addEventListener('click', () => switchView(t.dataset.view)));

  $('#pSex').addEventListener('click', e => {
    const b = e.target.closest('button[data-sex]');
    if (!b) return;
    state.sex = b.dataset.sex;
    $$('#pSex button').forEach(x => x.classList.toggle('on', x === b));
  });

  $('#savePatient').addEventListener('click', async () => {
    const p = await ensurePatient(true);
    if (p) toast('اتحفظ — مريض رقم ' + p.number);
  });

  $('#testSearch').addEventListener('input', e => { state.query = e.target.value; renderTestPicker(); });

  $('#testResults').addEventListener('click', e => {
    const b = e.target.closest('[data-add]');
    if (b) addToCart(b.dataset.add);
  });

  $('#cartList').addEventListener('click', e => {
    const plus = e.target.closest('[data-plus]');
    const minus = e.target.closest('[data-minus]');
    const rm = e.target.closest('[data-remove]');
    if (plus) { state.cart[+plus.dataset.plus].qty += 1; renderCart(); }
    else if (minus) {
      const i = +minus.dataset.minus;
      state.cart[i].qty -= 1;
      if (state.cart[i].qty <= 0) state.cart.splice(i, 1);
      renderCart();
    } else if (rm) { state.cart.splice(+rm.dataset.remove, 1); renderCart(); }
  });

  $('#discount').addEventListener('input', e => { state.discount = num(e.target.value); renderCart(); });
  $('#saveInvoice').addEventListener('click', saveInvoice);

  $('#invoiceList').addEventListener('click', e => {
    const b = e.target.closest('[data-inv]');
    if (!b) return;
    const inv = (state.invoicesCache || []).find(x => x.id === b.dataset.inv);
    if (inv) openInvoiceSheet(inv);
  });

  $('#sheetClose').addEventListener('click', closeSheet);
  $('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });

  /* محرر التحاليل */
  $('#testEditor').addEventListener('change', async e => {
    const row = e.target.closest('.erow');
    if (!row) return;
    const test = state.tests.find(t => t.id === row.dataset.id);
    if (!test) return;
    const field = e.target.dataset.field;
    if (!field) return;

    if (field === 'name') {
      const v = e.target.value.trim();
      if (!v) { e.target.value = test.name; return; }
      test.name = v;
    } else if (field === 'price') {
      test.price = Math.max(num(e.target.value), 0);
      e.target.value = num(test.price);
    } else if (field === 'lowAt') {
      test.lowAt = Math.max(num(e.target.value), 0);
      e.target.value = num(test.lowAt);
    } else if (field === 'stock') {
      const target = num(e.target.value);
      const delta = target - num(test.stock);
      test.stock = target;
      await dbPut('tests', test);
      await logMove(test, delta, 'تعديل يدوي');
      await refresh();
      toast('المخزون بقى ' + num(test.stock));
      return;
    }
    await dbPut('tests', test);
    await refresh();
    toast('اتحفظ');
  });

  $('#testEditor').addEventListener('click', async e => {
    const add = e.target.closest('[data-addstock]');
    const del = e.target.closest('[data-del]');

    if (add) {
      const test = state.tests.find(t => t.id === add.dataset.addstock);
      if (!test) return;
      test.stock = num(test.stock) + 10;
      await dbPut('tests', test);
      await logMove(test, 10, 'إضافة مخزون');
      await refresh();
      toast('اتضاف ١٠ — المخزون ' + num(test.stock));
      return;
    }

    if (del) {
      const test = state.tests.find(t => t.id === del.dataset.del);
      if (!test) return;
      if (!window.confirm('تحذف «' + test.name + '» من قائمة التحاليل؟ الفواتير القديمة مش هتتأثر.')) return;
      await dbDel('tests', test.id);
      state.cart = state.cart.filter(l => l.testId !== test.id);
      await refresh();
      toast('اتحذف');
    }
  });

  $('#addTest').addEventListener('click', async () => {
    const test = { id: uid(), name: 'تحليل جديد', price: 0, stock: 0, lowAt: LOW_DEFAULT, createdAt: new Date().toISOString() };
    await dbPut('tests', test);
    await refresh();
    const rows = $$('#testEditor .erow');
    const last = rows.find(r => r.dataset.id === test.id);
    if (last) { const input = $('input[data-field="name"]', last); input.focus(); input.select(); }
  });

  /* البيانات */
  $('#exportBtn').addEventListener('click', exportBackup);
  $('#importBtn').addEventListener('click', () => $('#importInput').click());
  $('#importInput').addEventListener('change', async e => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (f) await importBackup(f);
  });
  $('#wipeBtn').addEventListener('click', wipeAll);

  $('#labName').addEventListener('change', async e => {
    const v = e.target.value.trim() || 'معمل النور للتحاليل';
    state.labName = v;
    await metaSet('labName', v);
    $('#appTitle').textContent = v;
    toast('اتحفظ');
  });
  $('#currency').addEventListener('change', async e => {
    const v = e.target.value.trim() || 'ج.م';
    state.currency = v;
    await metaSet('currency', v);
    await refresh();
    toast('اتحفظ');
  });

  /* حالة النت */
  const setNet = () => { $('#netBadge').hidden = navigator.onLine; };
  window.addEventListener('online', setNet);
  window.addEventListener('offline', setNet);
  setNet();
}

/* ------------------------------ التشغيل ------------------------------ */

async function init() {
  db = await openDB();

  const labName = await metaGet('labName');
  const currency = await metaGet('currency');
  if (labName) state.labName = labName;
  if (currency) state.currency = currency;

  if (!(await metaGet('seeded'))) await seed();

  bind();
  await refresh();
  switchView('dashboard');

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* لو اتفتح من file:// مفيش SW */ });
  }
}

init().catch(err => {
  console.error(err);
  toast('حصلت مشكلة في التشغيل: ' + err.message);
});
