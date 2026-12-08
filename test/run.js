'use strict';
// Offline tests: parsers against sample markup shaped like each site's real pages, plus a full
// end-to-end search with the network mocked. Run: npm test
const assert = require('assert');
const U = require('../lib/util');
const S = require('../lib/sources');

let pass = 0, fail = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log('  ✔', name); }
  catch (e) { fail++; console.log('  ✘', name, '\n    ', e.message); }
}

const F = {
  ebay: `<ul class="srp-results">
    <li class="s-item s-item__pl-on-bottom"><div class="s-item__image"><img src="https://i.ebayimg.com/images/g/a/s-l500.webp" alt="x"></div>
      <a href="https://www.ebay.com/itm/123456789012?hash=item1c&amp;var=0" class="s-item__link"><div class="s-item__title"><span role="heading">New Listing Sony WH-1000XM5 Wireless Noise Canceling Headphones Black</span></div></a>
      <span class="s-item__price">$248.00</span></li>
    <li class="s-item"><a href="https://www.ebay.com/itm/223456789012"><div class="s-item__title"><span>Sony WH-1000XM5 Headphones - Silver</span></div></a>
      <span class="s-item__price">ILS 812.40</span></li>
    <li class="s-item"><a href="https://ebay.com/itm/123456"><div class="s-item__title"><span>Shop on eBay</span></div></a><span class="s-item__price">$20.00</span></li>
  </ul>`,
  ebayCard: `<li class="s-card s-card--horizontal" data-listingid="1"><a href="https://www.ebay.com/itm/334455667788?x=1"><img src="https://i.ebayimg.com/a.jpg"></a>
     <div class="s-card__title"><span class="su-styled-text">Sony WH-1000XM5 Black Open Box</span></div><span class="s-card__price">$199.99</span></li>`,
  amazon: `<div data-asin="B09XS7JWHH" data-component-type="s-search-result" class="s-result-item">
      <img class="s-image" src="https://m.media-amazon.com/images/I/61.jpg">
      <h2 aria-label="Sony WH-1000XM5 The Best Wireless Noise Canceling Headphones, Black" class="a-size-mini"><a href="/Sony/dp/B09XS7JWHH"><span>Sony WH-1000XM5 The Best Wireless...</span></a></h2>
      <span class="a-price"><span class="a-offscreen">$328.00</span><span aria-hidden="true">$328<span>.00</span></span></span></div>
    <div data-asin="B0BXYZ1234" data-component-type="s-search-result"><h2><span>Sony WH-1000XM5 Midnight Blue</span></h2>
      <span class="a-price"><span class="a-offscreen">ILS 1,099.90</span></span></div>`,
  thomann: `<div class="fx-product-list-entry"><a href="https://www.thomann.de/intl/sony_wh_1000xm5_black.htm" class="product__content">
      <div class="product__image"><img src="https://thumbs.static-thomann.de/thumb/a.jpg" alt="Sony WH-1000XM5 Black"></div>
      <div class="product__details"><div class="product__title"><span class="title__manufacturer">Sony</span> <span class="title__name">WH-1000XM5 Black</span></div></div></a>
      <div class="product__price"><span class="product__price-primary">329 €</span></div></div>
    <div class="fx-product-list-entry"><a href="/intl/sony_wh_1000xm5_silver.htm?ref=search"><span class="title__manufacturer">Sony</span> <span class="title__name">WH-1000XM5 Silver</span></a>
      <div class="product__price"><span class="product__price-primary">€ 1.049,00</span></div></div>
    <a href="/intl/headphones.html">Headphones</a>`,
  ali: `<script>window._dida_config_._init_data_ = { data: {"root":{"fields":{"mods":{"itemList":{"content":[
      {"productId":"1005006123456789","image":{"imgUrl":"\\/\\/ae01.alicdn.com\\/kf\\/S1.jpg"},"title":{"displayTitle":"Replacement Ear Pads for Sony WH-1000XM5 Headphones"},"prices":{"salePrice":{"currencyCode":"USD","formattedPrice":"US $9.87","minPrice":9.87}}},
      {"productId":"1005007987654321","image":{"imgUrl":"//ae01.alicdn.com/kf/S2.jpg"},"title":{"displayTitle":"Sony WH-1000XM5 Wireless Headphones Original"},"prices":{"salePrice":{"currencyCode":"USD","minPrice":231.5}}}
    ]}}}}}};</script>`,
  temu: `<script>window.rawData={"store":{"goodsList":[{"goods_id":"601099512345678","title":"Protective Case for Sony WH-1000XM5 Headphones","thumb_url":"https://img.kwcdn.com/a.jpg","price_info":{"price_str":"$7.49"}}]}}</script>`,
  ddg: `<div class="result results_links web-result"><h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.temu.com%2Fsony-wh-1000xm5-case-g-601099599999999.html&amp;rut=x">Hard Case for Sony WH-1000XM5 - Temu</a></h2>
     <a class="result__snippet" href="#">Shop hard case for Sony WH-1000XM5 headphones. Now $5.98, free shipping.</a></div>`,
  bing: `<ol id="b_results"><li class="b_algo"><h2><a href="https://www.bing.com/ck/a?!&amp;&amp;p=abc&amp;u=a1${Buffer.from('https://www.amazon.com/Sony-WH-1000XM5/dp/B09XS7JWHH').toString('base64').replace(/=+$/, '')}&amp;ntb=1">Amazon.com: Sony WH-1000XM5 Wireless Headphones</a></h2>
     <div class="b_caption"><p>Price: $298.00 · In stock</p></div></li>
     <li class="b_algo"><h2><a href="https://www.amazon.com/s?k=sony">Amazon search page</a></h2><p>$10</p></li></ol>`,
};

(async () => {
  console.log('\nPrice parsing');
  await t('US $1,234.56', () => assert.deepStrictEqual(U.firstPrice('Only US $1,234.56 today'), { value: 1234.56, currency: 'USD' }));
  await t('1.049,00 € (European format)', () => assert.deepStrictEqual(U.firstPrice('1.049,00 €'), { value: 1049, currency: 'EUR' }));
  await t('329 €', () => assert.deepStrictEqual(U.firstPrice('329 €'), { value: 329, currency: 'EUR' }));
  await t('₪ 89.90', () => assert.deepStrictEqual(U.firstPrice('₪ 89.90'), { value: 89.9, currency: 'ILS' }));
  await t('ILS 1,099.90', () => assert.deepStrictEqual(U.firstPrice('ILS 1,099.90'), { value: 1099.9, currency: 'ILS' }));
  await t('12,99 € decimal comma', () => assert.deepStrictEqual(U.firstPrice('12,99 €'), { value: 12.99, currency: 'EUR' }));
  await t('149 ש"ח', () => assert.deepStrictEqual(U.firstPrice('149 ש"ח'), { value: 149, currency: 'ILS' }));
  await t('no price in text', () => assert.strictEqual(U.firstPrice('Model 1000 XM5'), null));

  console.log('\nStore parsers');
  await t('Amazon search results', () => {
    const r = S.parseAmazon(F.amazon);
    assert.strictEqual(r.length, 2);
    assert.strictEqual(r[0].url, 'https://www.amazon.com/dp/B09XS7JWHH');
    assert.ok(r[0].title.startsWith('Sony WH-1000XM5 The Best Wireless Noise'));
    assert.deepStrictEqual([r[0].price, r[1].price, r[1].currency], [328, 1099.9, 'ILS']);
  });
  await t('Thomann product list', () => {
    const r = S.parseThomann(F.thomann);
    assert.strictEqual(r.length, 2, JSON.stringify(r));
    const black = r.find((x) => x.url.endsWith('sony_wh_1000xm5_black.htm'));
    const silver = r.find((x) => x.url.endsWith('sony_wh_1000xm5_silver.htm'));
    assert.deepStrictEqual([black.price, black.currency, silver.price], [329, 'EUR', 1049]);
    assert.ok(/WH-1000XM5/.test(black.title));
  });
  await t('Thomann bootstrap JSON (articles with nested price)', () => {
    const page = `<script>tho.bootstrapModule('search.index', [{"headline":"Shure SM58","articles":[{"manufacturer":{"name":"Shure"},"model":"SM58-LCE","relativeLink":"shure_sm58_lce.htm","price":{"primary":{"price":"99.00","currency":{"isoCode":"EUR"}},"rawPrice":99}},{"manufacturer":"Shure","model":"SM58 Wireless","relativeLink":"shure_sm58_wireless.htm?ref=x","price":{"primary":{"rawPrice":249.5}}}]}]);</script>`;
    const r = S.parseThomann(page);
    assert.strictEqual(r.length, 2, JSON.stringify(r));
    assert.deepStrictEqual([r[0].title, r[0].url, r[0].price, r[0].currency], ['Shure SM58-LCE', 'https://www.thomann.de/intl/shure_sm58_lce.htm', 99, 'EUR']);
    assert.deepStrictEqual([r[1].title, r[1].price], ['Shure SM58 Wireless', 249.5]);
  });
  console.log('\nStrict Israel shipping rules');
  const SHP = require('../lib/shipping');
  const R = { USD: 1, EUR: 0.9, ILS: 3.3 };
  await t('generic "free shipping" does NOT mean ships to Israel', () => {
    const r = SHP.interpret('Free shipping on orders over $25. Ships from USA.', R);
    assert.strictEqual(r.shipsIL, null);
    assert.strictEqual(r.shippingILS, null);
  });
  await t('explicit "does not ship to Israel" -> false', () => {
    assert.strictEqual(SHP.interpret('Sorry, this item does not ship to Israel.', R).shipsIL, false);
  });
  await t('explicit "ships to Israel" + fee -> true with fee in shekels', () => {
    const r = SHP.interpret('Shipping to Israel: US $12.50 standard', R);
    assert.strictEqual(r.shipsIL, true);
    assert.strictEqual(r.shippingILS, 41.25);
  });
  await t('ships to Israel, free shipping -> 0', () => {
    const r = SHP.interpret('Ships to Israel. Free shipping', R);
    assert.deepStrictEqual([r.shipsIL, r.shippingILS], [true, 0]);
  });
  await t('Amazon "No Import Charges & $15.68 Shipping to Israel"', () => {
    const r = SHP.interpret('No Import Charges & $15.68 Shipping to Israel Details', R);
    assert.deepStrictEqual([r.shipsIL, r.shippingILS], [true, 51.74]);
  });
  await t('Amazon "FREE delivery ... to Israel on eligible orders over $49"', () => {
    const r = SHP.interpret('FREE delivery Monday, December 21 to Israel on eligible orders over $49', R);
    assert.strictEqual(r.shipsIL, true);
    assert.strictEqual(r.shippingILS, null);
  });
  await t('AliExpress: free shipping + delivery date + ₪ prices -> ships to Israel, free', () => {
    const r = SHP.interpret('Free shipping Delivery: Dec 17 - 22 ₪2.30 ₪22.63', R);
    assert.deepStrictEqual([r.shipsIL, r.shippingILS], [true, 0]);
  });
  await t('"ships worldwide" alone is not confirmed for Israel', () => {
    assert.strictEqual(SHP.interpret('We ship worldwide.', R).shipsIL, null);
  });

  console.log('\nShipping rules');
  const SH = require('../lib/shipping');
  await t('"does not ship to Israel" -> not shipped', () => assert.ok(SH.NOT_SHIP.test('Sorry, this seller does not ship to Israel.')));
  await t('"ships to Israel" -> shipped', () => assert.ok(SH.SHIP_IL.test('Free delivery: we ship worldwide including Israel')));
  await t('free shipping text', () => assert.ok(SH.FREE_SHIP.test('Free shipping to Israel')));
  await t('shipping cost with USD sign', () => {
    const m = SH.SHIP_COST.exec('Shipping: US $12.50 to Israel');
    assert.ok(m && /12\.50/.test(m[1]));
  });
  await t('shipping cost in shekels', () => {
    const m = SH.SHIP_COST.exec('משלוח 35 ₪ לכל הארץ');
    assert.ok(m && /35/.test(m[1]));
  });

  await t('AliExpress embedded JSON', () => {
    const r = S.parseAliExpress(F.ali);
    assert.strictEqual(r.length, 2);
    assert.deepStrictEqual([r[0].price, r[0].currency, r[1].price], [9.87, 'USD', 231.5]);
    assert.strictEqual(r[1].url, 'https://www.aliexpress.com/item/1005007987654321.html');
    assert.ok(r[0].image.startsWith('https://ae01.alicdn.com'));
  });
  await t('DuckDuckGo HTML results', () => {
    const r = S.parseDuckDuckGo(F.ddg);
    assert.strictEqual(r[0].url, 'https://www.temu.com/sony-wh-1000xm5-case-g-601099599999999.html');
    assert.ok(r[0].snippet.includes('$5.98'));
  });
  await t('Bing results + /ck/a redirect decoding', () => {
    const r = S.parseBing(F.bing);
    assert.strictEqual(r[0].url, 'https://www.amazon.com/Sony-WH-1000XM5/dp/B09XS7JWHH');
    assert.ok(r[0].snippet.includes('$298.00'));
  });
  await t('relevance filter', () => {
    const q = S.tokens('Sony WH-1000XM5');
    assert.strictEqual(S.relevance({ title: 'Sony WH1000XM5 headphones' }, q), 1);
    assert.strictEqual(S.relevance({ title: 'Bose QC45' }, q), 0);
  });

  console.log('\nEnd-to-end (network mocked, Amazon & AliExpress "blocked" so search engines must fill in)');
  const realFetch = global.fetch;
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    const body = String(opts.body || '');
    const html = (s, status = 200) => new Response(s, { status, headers: { 'content-type': 'text/html' } });
    if (u.includes('translate.googleapis.com')) return new Response(JSON.stringify([[['Sony WH-1000XM5 headphones', 'x']]]));
    if (u.includes('open.er-api.com')) return new Response(JSON.stringify({ rates: { USD: 1, ILS: 3.5, EUR: 0.9, GBP: 0.8 }, time_last_update_utc: 'now' }));
    if (u.includes('bing.com') && /amazon/.test(decodeURIComponent(u))) return html(F.bing);
    if (u.includes('bing.com') && /aliexpress/.test(decodeURIComponent(u)))
      return html(`<li class="b_algo"><h2><a href="https://www.aliexpress.com/item/1005001111111111.html">Sony WH-1000XM5 Headphones - AliExpress</a></h2><p>US $219.00 · 4.8 stars</p></li>`);
    if (u.includes('bing.com') || u.includes('duckduckgo')) return html('<html></html>');
    if (u.includes('amazon.com/s')) return html('<html>Robot Check validateCaptcha</html>', 503);
    if (u.includes('thomann.de')) return html(F.thomann);
    if (u.includes('aliexpress.com')) return html('<html>x5secdata punish</html>');
    if (u.includes('bing.com') && /amazon/.test(decodeURIComponent(u))) return html(F.bing);
    if (u.includes('bing.com') && /aliexpress/.test(decodeURIComponent(u)))
      return html(`<li class="b_algo"><h2><a href="https://www.aliexpress.com/item/1005001111111111.html">Sony WH-1000XM5 Headphones - AliExpress</a></h2><p>US $219.00 · 4.8 stars</p></li>`);
    return html('<html></html>');
  };
  try {
    delete require.cache[require.resolve('../server')];
    const { doSearch } = require('../server');
    const d = await doSearch('אוזניות Sony WH-1000XM5', ['aliexpress', 'amazon', 'thomann']);
    await t('Hebrew query translated to English', () => assert.strictEqual(d.english, 'Sony WH-1000XM5 headphones'));
    await t('all 3 stores returned priced results', () => {
      for (const s of d.sources) assert.ok(d.items.some((i) => i.storeKey === s.storeKey && i.priceILS != null), `${s.store}: ${s.error}`);
    });
    await t('blocked stores were filled by search engines', () => {
      const amz = d.sources.find((s) => s.storeKey === 'amazon');
      const ali = d.sources.find((s) => s.storeKey === 'aliexpress');
      assert.deepStrictEqual([amz.methods, ali.methods], [['search-engine'], ['search-engine']]);
    });
    await t('ILS conversion (USD×3.5, EUR via cross-rate)', () => {
      const th = d.items.find((i) => i.url.endsWith('sony_wh_1000xm5_black.htm'));
      assert.strictEqual(th.priceILS, Math.round((329 / 0.9) * 3.5 * 100) / 100);
    });
    await t('sorted cheapest → most expensive', () => {
      const p = d.items.filter((i) => i.priceILS != null).map((i) => i.priceILS);
      assert.deepStrictEqual(p, [...p].sort((a, b) => a - b));
    });
    await t('irrelevant/accessory-only results are still allowed but junk filtered', () => {
      assert.ok(!d.items.some((i) => /Shop on eBay/.test(i.title)));
    });
    console.log('\n  Sample output:');
    d.items.slice(0, 8).forEach((i) => console.log(`   ₪${String(Math.round(i.priceILS)).padStart(5)}  ${i.store.padEnd(10)} ${i.title.slice(0, 60)}`));
  } finally {
    global.fetch = realFetch;
  }

  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
