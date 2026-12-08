#!/usr/bin/env node
// בדיקה חיה מהטרמינל: node check.js "Sony WH-1000XM5"
const { doSearch } = require('./server');
const q = process.argv.slice(2).join(' ') || 'Sony WH-1000XM5';
console.log(`\nבודק את "${q}" בכל 5 החנויות...\n`);
doSearch(q, ['aliexpress', 'amazon', 'thomann', 'ebay', 'temu']).then((d) => {
  console.log(`חיפוש באנגלית: ${d.english} | $1 = ₪${d.rates.USD.toFixed(2)}${d.rates.live ? '' : ' (משוער)'}\n`);
  let ok = 0;
  for (const s of d.sources) {
    const items = d.items.filter((i) => i.storeKey === s.storeKey && i.priceILS != null);
    if (items.length) ok++;
    const best = items[0];
    console.log(`${items.length ? '✔' : '✘'} ${s.store.padEnd(11)} ${String(items.length).padStart(2)} מחירים  [${(s.methods || []).join('+') || '-'}]  ${best ? `₪${Math.round(best.priceILS)} (${best.price} ${best.currency}) – ${best.title.slice(0, 60)}` : s.error || ''}`);
  }
  console.log(`\n${ok}/5 חנויות החזירו מחירים.\n`);
  process.exit(0);
});
