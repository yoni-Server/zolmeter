'use strict';
/* זולמטר – לוגיקת הממשק */

const STORES = {
  aliexpress: { name: 'AliExpress', he: 'אליאקספרס', color: 'var(--s-aliexpress)', url: (q) => `https://www.aliexpress.com/wholesale?SearchText=${encodeURIComponent(q)}` },
  amazon:     { name: 'Amazon',     he: 'אמזון',     color: 'var(--s-amazon)',     url: (q) => `https://www.amazon.com/s?k=${encodeURIComponent(q)}` },
  thomann:    { name: 'Thomann',    he: 'טומן',      color: 'var(--s-thomann)',    url: (q) => `https://www.thomann.de/intl/search_dir.html?sw=${encodeURIComponent(q)}` },
  ebay:       { name: 'eBay',       he: 'איביי',     color: 'var(--s-ebay)',       url: (q) => `https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(q)}` },
  temu:       { name: 'Temu',       he: 'טמו',       color: 'var(--s-temu)',       url: (q) => `https://www.temu.com/search_result.html?search_key=${encodeURIComponent(q)}` },
};
const REASON_HE = {
  blocked: 'נחסם',
  unrelated: 'תוצאות לא רלוונטיות',
  'no-hits': 'אין מוצר כזה',
  error: 'שגיאה',
};
const SYM = { USD: '$', EUR: '€', GBP: '£', ILS: '₪', CAD: 'C$', AUD: 'A$' };

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

// ---------- storage (localStorage, safe) ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); }
    catch { // quota: trim searchHist and retry
      try { const h = store.get('zm_history', []); localStorage.setItem('zm_history', JSON.stringify(h.slice(0, 8))); localStorage.setItem(k, JSON.stringify(v)); } catch {}
    }
  },
};
let favs = store.get('zm_favs', []);
let searchHist = store.get('zm_history', []);
let picked = store.get('zm_picked', Object.keys(STORES));

// ---------- state ----------
let current = null;          // last search response
const filt = { stores: new Set(), min: null, max: null, sort: 'asc', hideNoPrice: true, onlyIL: false };

// ---------- helpers ----------
const fmtILS = (v) => v == null ? '' : '₪' + Math.round(v).toLocaleString('he-IL');
const fmtOrig = (v, c) => v == null ? '' : (SYM[c] || c + ' ') + Number(v).toLocaleString('en-US', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
const toast = (msg) => { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2600); };
const relTime = (ts) => {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return 'עכשיו'; if (m < 60) return `לפני ${m} דק׳`;
  const h = Math.round(m / 60); if (h < 24) return `לפני ${h} שע׳`;
  return new Date(ts).toLocaleDateString('he-IL');
};
const dot = (k) => `<span class="dot" style="background:${STORES[k] ? STORES[k].color : '#999'}"></span>`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- store picks (which stores to search) ----------
function renderPicks() {
  $('#storePicks').innerHTML = Object.entries(STORES).map(([k, s]) =>
    `<button type="button" class="pick" data-k="${k}" aria-pressed="${picked.includes(k)}">${dot(k)}${s.name}</button>`).join('');
}
$('#storePicks').addEventListener('click', (e) => {
  const b = e.target.closest('.pick'); if (!b) return;
  const k = b.dataset.k;
  picked = picked.includes(k) ? picked.filter((x) => x !== k) : [...picked, k];
  if (!picked.length) picked = [k];
  store.set('zm_picked', picked);
  renderPicks();
});

// ---------- search ----------
$('#searchForm').addEventListener('submit', (e) => { e.preventDefault(); runSearch($('#q').value); });

async function runSearch(q) {
  q = (q || '').trim();
  if (!q) return;
  $('#q').value = q;
  $('#q').blur();
  showView('search');
  history_replace(q);
  $('#goBtn').disabled = true;
  $('#meta').hidden = false;
  $('#meta').innerHTML = `מחפש את <b>${esc(q)}</b> ב-${picked.length} חנויות…`;
  $('#sources').hidden = true;
  $('#toolbar').hidden = true;
  $('#results').innerHTML = '<div class="skel"></div>'.repeat(4);
  renderFallback(q);

  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(q)}&stores=${picked.join(',')}`);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    current = data;
    saveHistory(data);
    resetFilters();
    renderAll();
  } catch (err) {
    const h = searchHist.find((x) => x.query.toLowerCase() === q.toLowerCase());
    if (h && h.data) {
      current = h.data; resetFilters(); renderAll();
      toast(navigator.onLine ? 'השרת לא זמין – מוצגות תוצאות שמורות' : 'אופליין – מוצגות תוצאות שמורות');
    } else {
      current = null;
      $('#meta').innerHTML = '';
      $('#results').innerHTML = `<div class="empty"><b>${navigator.onLine ? 'החיפוש נכשל' : 'אין חיבור לאינטרנט'}</b>${navigator.onLine ? 'השרת לא הגיב. נסו שוב בעוד רגע, או חפשו ישירות בחנות למטה.' : 'אין תוצאות שמורות לחיפוש הזה. כשתתחברו – נסו שוב.'}</div>`;
    }
  } finally {
    $('#goBtn').disabled = false;
  }
}
function history_replace(q) { try { const u = new URL(location); u.searchParams.set('q', q); history_api().replaceState(null, '', u); } catch {} }
function history_api() { return window.history; }

function resetFilters() {
  filt.stores = new Set();
  filt.min = filt.max = null;
  $('#minP').value = $('#maxP').value = '';
}

function renderAll() {
  const d = current;
  const en = d.translated && d.english.toLowerCase() !== d.query.toLowerCase() ? ` · חיפוש באנגלית: <b dir="ltr">${esc(d.english)}</b>` : '';
  const rate = d.rates ? ` · $1 = ₪${d.rates.USD.toFixed(2)}${d.rates.live ? '' : ' (משוער)'}` : '';
  const when = d.at ? ` · ${relTime(new Date(d.at).getTime())}` : '';
  $('#meta').innerHTML = `<b>${d.items.length}</b> תוצאות ל<b>${esc(d.query)}</b>${en}${rate}${when}`;

  $('#sources').hidden = false;
  $('#sources').innerHTML = d.sources.map((s) => s.ok
    ? `<div class="src ok">${dot(s.storeKey)}<span class="name">${esc(s.store)}</span><span class="st">✓ ${s.count}</span></div>`
    : `<div class="src bad">${dot(s.storeKey)}<span class="name">${esc(s.store)}</span><span class="st"><a href="${esc(s.searchUrl || STORES[s.storeKey].url(d.english))}" target="_blank" rel="noopener">${REASON_HE[s.reason] || 'אין'} · פתח ↗</a></span></div>`).join('');

  const counts = {};
  d.items.forEach((i) => (counts[i.storeKey] = (counts[i.storeKey] || 0) + 1));
  $('#storeFilter').innerHTML =
    `<button class="chip" data-k="" aria-pressed="${filt.stores.size === 0}">הכול <span class="n">${d.items.length}</span></button>` +
    Object.keys(STORES).filter((k) => counts[k]).map((k) =>
      `<button class="chip" data-k="${k}" aria-pressed="${filt.stores.has(k)}">${dot(k)}${STORES[k].name} <span class="n">${counts[k]}</span></button>`).join('');
  $('#toolbar').hidden = !d.items.length;
  renderFallback(d.english || d.query);
  renderResults();
}

function filtered() {
  let items = current ? current.items.slice() : [];
  if (filt.stores.size) items = items.filter((i) => filt.stores.has(i.storeKey));
  if (filt.hideNoPrice) items = items.filter((i) => i.priceILS != null);
  if (filt.onlyIL) items = items.filter((i) => i.shipsIL === true);
  if (filt.min != null) items = items.filter((i) => i.priceILS != null && i.priceILS >= filt.min);
  if (filt.max != null) items = items.filter((i) => i.priceILS != null && i.priceILS <= filt.max);
  const nullLast = (a, b, f) => (a.priceILS == null) - (b.priceILS == null) || f();
  const tot = (i) => (i.totalILS != null ? i.totalILS : i.priceILS);
  if (filt.sort === 'asc') items.sort((a, b) => nullLast(a, b, () => tot(a) - tot(b)));
  if (filt.sort === 'desc') items.sort((a, b) => nullLast(a, b, () => tot(b) - tot(a)));
  if (filt.sort === 'store') items.sort((a, b) => a.store.localeCompare(b.store) || nullLast(a, b, () => a.priceILS - b.priceILS));
  return items;
}

function renderResults() {
  const box = $('#results');
  const items = filtered();
  if (!items.length) {
    const any = current && current.items.length;
    box.innerHTML = `<div class="empty"><b>${any ? 'אין תוצאות שמתאימות לסינון' : 'לא נמצאו תוצאות'}</b>${any ? 'נסו להרחיב את טווח המחירים או לבחור חנויות נוספות.' : 'אף חנות לא החזירה מוצר עם מחיר. נסו ניסוח אחר (למשל דגם באנגלית) או חפשו ישירות בחנות למטה.'}</div>`;
    return;
  }
  // "הכי זול" – the cheapest priced item among what's shown
  let bestUrl = null;
  const priced = items.filter((i) => i.priceILS != null);
  if (priced.length) bestUrl = priced.reduce((a, b) => ((b.totalILS ?? b.priceILS) < (a.totalILS ?? a.priceILS) ? b : a)).url;
  if (bestUrl && filt.sort === 'asc') { // make sure best is first
    const bi = items.findIndex((i) => i.url === bestUrl);
    if (bi > 0) items.unshift(items.splice(bi, 1)[0]);
  }
  box.replaceChildren(...items.slice(0, 120).map((it) => card(it, it.url === bestUrl)));
}

function card(it, best) {
  const node = $('#cardTpl').content.firstElementChild.cloneNode(true);
  if (best) node.classList.add('best');
  const img = $('img', node);
  if (it.image) { img.src = it.image; img.onerror = () => node.querySelector('.thumb').classList.add('noimg'); }
  else $('.thumb', node).classList.add('noimg');
  $('.store-tag', node).innerHTML = dot(it.storeKey) + esc(it.store);
  $('.best-tag', node).hidden = !best;
  $('.title', node).textContent = it.title;
  $('.title', node).title = it.title;
  if (it.priceILS != null) {
    $('.ils', node).textContent = (it.currency === 'ILS' ? '' : '≈ ') + fmtILS(it.priceILS);
    $('.orig', node).textContent = it.currency !== 'ILS' ? fmtOrig(it.price, it.currency) : '';
  } else {
    $('.ils', node).outerHTML = '<span class="noprice">מחיר בחנות</span>';
  }
  // שורת משלוח: האם נשלח לישראל, ועלות המשלוח
  const shipEl = $('.ship', node);
  const shipCls = it.shipsIL === true ? 'ok' : it.shipsIL === false ? 'bad' : '';
  let shipTxt = it.shippingText || 'משלוח לישראל: לא נבדק';
  if (it.shippingILS != null && it.shippingILS > 0) shipTxt = `משלוח ≈ ${fmtILS(it.shippingILS)} · סה״כ ${fmtILS(it.totalILS)}`;
  else if (it.shippingILS === 0) shipTxt = 'משלוח חינם לישראל' + (it.priceILS != null ? ` · סה״כ ${fmtILS(it.totalILS)}` : '');
  if (it.shipsIL === true && it.shippingILS == null) shipTxt = '✓ נשלח לישראל · עלות משלוח לא ידועה';
  if (it.shipsIL === false) shipTxt = '✕ לא נשלח לישראל';
  shipEl.textContent = shipTxt;
  shipEl.className = 'ship ' + shipCls;
  const a = $('.go-btn', node);
  a.href = it.url;
  const fb = $('.fav-btn', node);
  const isFav = () => favs.some((f) => f.url === it.url);
  fb.setAttribute('aria-pressed', isFav());
  fb.addEventListener('click', () => {
    if (isFav()) { favs = favs.filter((f) => f.url !== it.url); toast('הוסר מהמועדפים'); }
    else { favs.unshift({ ...it, savedAt: Date.now() }); toast('נשמר במועדפים ♥'); }
    store.set('zm_favs', favs);
    fb.setAttribute('aria-pressed', isFav());
    renderSaved();
  });
  return node;
}

function renderFallback(q) {
  $('#fallback').hidden = false;
  $('#fallbackBtns').innerHTML = Object.entries(STORES).map(([k, s]) =>
    `<a class="fb" href="${esc(s.url(q))}" target="_blank" rel="noopener">${dot(k)}<span>חפש ישירות ב-${s.name}<small>${s.he}</small></span></a>`).join('');
}

// ---------- filters ----------
$('#storeFilter').addEventListener('click', (e) => {
  const c = e.target.closest('.chip'); if (!c) return;
  const k = c.dataset.k;
  if (!k) filt.stores.clear();
  else filt.stores.has(k) ? filt.stores.delete(k) : filt.stores.add(k);
  $$('.chip', $('#storeFilter')).forEach((b) => b.setAttribute('aria-pressed', b.dataset.k ? filt.stores.has(b.dataset.k) : filt.stores.size === 0));
  renderResults();
});
const numOrNull = (v) => (v === '' || isNaN(+v) ? null : +v);
$('#minP').addEventListener('input', (e) => { filt.min = numOrNull(e.target.value); renderResults(); });
$('#maxP').addEventListener('input', (e) => { filt.max = numOrNull(e.target.value); renderResults(); });
$('#sortSel').addEventListener('change', (e) => { filt.sort = e.target.value; renderResults(); });
$('#hideNoPrice').addEventListener('change', (e) => { filt.hideNoPrice = e.target.checked; renderResults(); });
$('#onlyIL').addEventListener('change', (e) => { filt.onlyIL = e.target.checked; renderResults(); });

// ---------- searchHist & favorites ----------
function saveHistory(data) {
  const slim = { ...data, items: data.items.slice(0, 60) };
  const cheapest = data.items.find((i) => i.priceILS != null);
  searchHist = searchHist.filter((h) => h.query.toLowerCase() !== data.query.toLowerCase());
  searchHist.unshift({ query: data.query, ts: Date.now(), count: data.items.length, cheapest: cheapest ? cheapest.priceILS : null, data: slim });
  searchHist = searchHist.slice(0, 25);
  store.set('zm_history', searchHist);
  renderSaved();
}

function renderSaved() {
  $('#favCount').textContent = favs.length;
  const fl = $('#favList');
  if (!favs.length) fl.innerHTML = '<div class="empty"><b>עוד לא שמרתם מוצרים</b>לחצו על ♡ בכרטיס מוצר כדי לשמור אותו כאן.</div>';
  else fl.replaceChildren(...favs.map((f) => card(f, false)));

  const hl = $('#histList');
  if (!searchHist.length) { hl.innerHTML = '<li style="cursor:default;color:var(--ink-2)">אין חיפושים אחרונים</li>'; return; }
  hl.innerHTML = searchHist.map((h, i) =>
    `<li data-i="${i}"><span class="q">${esc(h.query)}</span>${h.cheapest != null ? `<span class="cheap">מ-${fmtILS(h.cheapest)}</span>` : ''}<span class="d">${relTime(h.ts)}</span><button class="x" data-del="${i}" aria-label="מחיקה">×</button></li>`).join('');
}
$('#histList').addEventListener('click', (e) => {
  const del = e.target.closest('[data-del]');
  if (del) { searchHist.splice(+del.dataset.del, 1); store.set('zm_history', searchHist); renderSaved(); return; }
  const li = e.target.closest('li[data-i]'); if (!li) return;
  const h = searchHist[+li.dataset.i];
  if (!navigator.onLine && h.data) { // offline: show saved results
    current = h.data; $('#q').value = h.query; showView('search'); resetFilters(); renderAll(); toast('אופליין – תוצאות שמורות');
  } else runSearch(h.query);
});
$('#clearHist').addEventListener('click', () => {
  if (!searchHist.length || !confirm('למחוק את כל היסטוריית החיפושים?')) return;
  searchHist = []; store.set('zm_history', searchHist); renderSaved();
});

// ---------- tabs ----------
function showView(v) {
  $('#view-search').hidden = v !== 'search';
  $('#view-saved').hidden = v !== 'saved';
  $$('.tab').forEach((t) => { const on = t.dataset.view === v; t.classList.toggle('active', on); t.setAttribute('aria-selected', on); });
  if (v === 'saved') renderSaved();
  window.scrollTo({ top: 0 });
}
$$('.tab').forEach((t) => t.addEventListener('click', () => showView(t.dataset.view)));

// ---------- offline indicator ----------
const updOnline = () => ($('#offlineBar').hidden = navigator.onLine);
addEventListener('online', updOnline); addEventListener('offline', updOnline); updOnline();

// ---------- PWA install ----------
let deferredPrompt = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; $('#installBtn').hidden = false; });
$('#installBtn').addEventListener('click', async () => {
  if (deferredPrompt) { deferredPrompt.prompt(); await deferredPrompt.userChoice; deferredPrompt = null; $('#installBtn').hidden = true; }
  else toast('באייפון: שיתוף ⬆︎ ← "הוספה למסך הבית"');
});
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream;
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
if (isIOS && !standalone) $('#installBtn').hidden = false;

if ('serviceWorker' in navigator) {
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

// ---------- init ----------
renderPicks();
renderSaved();
const initQ = new URLSearchParams(location.search).get('q');
if (initQ) runSearch(initQ);
else if (location.hash === '#saved') showView('saved');
