'use strict';
// בדיקת משלוח לישראל ועלות המשלוח מתוך דף המוצר.
// מחזיר: shipsIL (true | false | null = לא ידוע), shippingILS (מספר | 0 = חינם | null = לא ידוע), shippingText.
const U = require('./util');
const { toILS } = require('./services');

const NOT_SHIP = /(does not|doesn'?t|do not|cannot|can'?t|won'?t) ship (to|outside)[^.]{0,30}(israel)|not (available|eligible) (for|to) (shipping )?(to )?israel|ships? only (within|to) (the )?(united states|usa|us)\b|אין משלוח לישראל|לא נשלח לישראל/i;
const SHIP_IL = /ships? (worldwide|internationally)?[^.]{0,30}israel|ships? to israel|(shipping|delivery) to israel|משלוח לישראל|delivers? to israel|to israel[^.]{0,40}(shipping|delivery)|ישראל[^.]{0,20}משלוח/i;
const FREE_SHIP = /free (international )?(shipping|delivery)|shipping[^.]{0,20}\bfree\b|משלוח חינם|free shipping/i;
// shipping label followed (within ~90 chars) by a price
const SHIP_COST = /(?:shipping|delivery|postage|import charges?|משלוח)[^.\n]{0,90}?((?:US\s?\$|C\$|€|£|₪|\$|USD|EUR|GBP|ILS|NIS)\s?\d[\d.,]*|\d[\d.,]*\s?(?:€|₪|\$|USD|EUR|GBP|ILS|NIS))/i;

function textOf(html) {
  return U.stripTags(String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ')).slice(0, 400000);
}

// Strict rules: "ships to Israel" is only trusted when the page states it explicitly.
// A shipping fee is only shown when the page confirms Israel delivery (generic/US fees are not Israel fees).
function interpret(text, rates) {
  const out = { shipsIL: null, shippingILS: null, shippingText: '' };
  if (NOT_SHIP.test(text)) {
    out.shipsIL = false;
    out.shippingText = '✕ לא נשלח לישראל';
    return out;
  }
  const mentionsIL = /israel|ישראל/i.test(text);
  if (SHIP_IL.test(text)) out.shipsIL = true;
  // Amazon: "No Import Charges & $15.68 Shipping to Israel" / "FREE delivery ... to Israel on orders over $49"
  const beforeLabel = /(US\s?\$|\$|€|£|₪)\s?(\d[\d.,]*)\s*(?:shipping|delivery) to israel/i.exec(text);
  const freeOver = /free delivery[^.]{0,120}?to israel/i.exec(text);
  if (beforeLabel || freeOver) out.shipsIL = true;
  // AliExpress: the page shows Free shipping + a delivery date, and prices in ₪ (Israel storefront)
  const aliIL = /free shipping/i.test(text) && /delivery:\s*[A-Za-z]{3,}\s*\d/i.test(text) && /₪/.test(text);
  if (aliIL) out.shipsIL = true;

  if (out.shipsIL === true && beforeLabel) {
    const p = U.firstPrice(beforeLabel[1] + beforeLabel[2]);
    if (p) {
      out.shippingILS = toILS(p.value, p.currency, rates);
      out.shippingText = `משלוח לישראל ≈ ${beforeLabel[1]}${beforeLabel[2]}` + (freeOver ? ' (חינם מעל סכום מסוים)' : '');
      return out;
    }
  }
  if (out.shipsIL === true && aliIL && !beforeLabel) {
    out.shippingILS = 0;
    out.shippingText = 'משלוח חינם לישראל (לפי דף המוצר בשקלים)';
    return out;
  }
  if (out.shipsIL === true && freeOver && !beforeLabel) {
    out.shippingText = 'משלוח חינם לישראל מעל סכום מסוים';
    return out;
  }
  if (out.shipsIL === true) {
    const cost = SHIP_COST.exec(text);
    if (FREE_SHIP.test(text) && !cost) {
      out.shippingILS = 0;
      out.shippingText = 'משלוח חינם לישראל';
    } else if (cost) {
      const p = U.firstPrice(cost[1]);
      if (p) {
        out.shippingILS = toILS(p.value, p.currency, rates);
        out.shippingText = `משלוח לישראל ≈ ${U.decodeEntities(cost[1]).trim()}`;
      }
    }
    if (out.shippingILS == null && out.shippingText === '') out.shippingText = '✓ נשלח לישראל · עלות לא ידועה';
  } else {
    out.shippingText = mentionsIL ? 'לא ברור אם נשלח לישראל – בדקו בחנות' : 'לא ברור אם נשלח לישראל – בדקו בחנות';
  }
  return out;
}

async function checkShipping(url, rates) {
  let html;
  try {
    const headers = /amazon\./.test(url) ? { Cookie: 'i18n-prefs=ILS; lc-acbil=en_IL; lc-main=en_US' } : /aliexpress\./.test(url) ? { Cookie: 'aep_usuc_f=site=glo&c_tp=ILS&region=IL&b_locale=en_US' } : {};
    ({ text: html } = await U.fetchText(url, { timeout: 7000, headers }));
  } catch (e) {
    return { shipsIL: null, shippingILS: null, shippingText: 'לא נבדק (החנות לא ענתה)' };
  }
  return interpret(textOf(html), rates);
}

// Runs checks with a small concurrency limit.
async function checkMany(items, rates, limit = 4) {
  let i = 0;
  const worker = async () => {
    while (i < items.length) {
      const it = items[i++];
      Object.assign(it, await checkShipping(it.url, rates).catch(() => ({ shipsIL: null, shippingILS: null, shippingText: 'לא נבדק' })));
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return items;
}

module.exports = { interpret, checkShipping, checkMany, NOT_SHIP, SHIP_IL, FREE_SHIP, SHIP_COST };
