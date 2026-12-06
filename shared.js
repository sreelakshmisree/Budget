/* ===== Shared logic: used by the PWA (browser) AND the Google Apps Script backend ===== */

var CATEGORIES = ['Food & Drink', 'Groceries', 'Transport', 'Bills & Utilities', 'Shopping',
  'Entertainment', 'Health', 'Travel', 'Transfers', 'Send Home', 'Savings', 'Other'];

// Order matters: first match wins. Edit freely to suit where you spend.
var CATEGORY_RULES = [
  ['Food & Drink', /careem food|noon food|talabat|keeta|deliveroo|zomato|caribou|coffee|cafe|café|starbucks|costa|tim hortons|restaurant|kfc|mcdonald|burger|pizza|shawarma|bakery|kitchen|grill/i],
  ['Groceries', /souq al madina|madina hyper|al madina|spmkt|supmkt|sprmkt|super\s?mkt|mini\s?mart|baqala|bakala|grocer|al adil|grandiose|choithrams|carrefour|lulu|spinneys|waitrose|union coop|choithram|grocery|supermarket|hypermarket|kibsons|instashop|al maya|viva|nesto|west zone/i],
  ['Transport', /careem|uber|\brta\b|\bnol\b|salik|enoc|adnoc|eppco|emarat|petrol|fuel|parking|taxi|metro|hala/i],
  ['Bills & Utilities', /dewa|sewa|addc|fewa|etisalat|\be&|\bdu\b|virgin mobile|internet|empower|cooling|insurance/i],
  ['Entertainment', /netflix|spotify|osn|shahid|\bvox\b|reel cinema|novo|apple\.com|itunes|playstation|steam|youtube|anghami/i],
  ['Health', /pharmacy|aster|boots|clinic|hospital|medcare|dental|\bgym\b|fitness/i],
  ['Travel', /flydubai|etihad|air arabia|emirates airline|emirates\.com|booking\.com|agoda|airbnb|hotel|expedia/i],
  ['Shopping', /amazon|\bnoon\b|namshi|ikea|centrepoint|max fashion|\bmax\b|h&m|zara|sharaf dg|jumbo|\bmall\b|ace hardware|shein|daiso/i]
];

function guessCategory(merchant, text) {
  var s = (merchant || '') + ' ' + (text || '');
  for (var i = 0; i < CATEGORY_RULES.length; i++) if (CATEGORY_RULES[i][1].test(merchant || '')) return CATEGORY_RULES[i][0];
  if (/transfer|remittance|sent to|beneficiary/i.test(s)) return 'Transfers';
  for (var j = 0; j < CATEGORY_RULES.length; j++) if (CATEGORY_RULES[j][1].test(s)) return CATEGORY_RULES[j][0];
  return 'Other';
}

function pad2(n) { return (n < 10 ? '0' : '') + n; }
function isoDate(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function monthKey(dateStr) { return String(dateStr).slice(0, 7); }

var MONTHS = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];

function parseSmsDate(t, now) {
  var d = null, m;
  if ((m = t.match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\b/))) {          // 17/11/2026 (day first, UAE style)
    var y = +m[3]; if (y < 100) y += 2000;
    d = new Date(y, +m[2] - 1, +m[1]);
  } else if ((m = t.match(/\b(\d{4})-(\d{2})-(\d{2})\b/))) {                      // 2026-11-17
    d = new Date(+m[1], +m[2] - 1, +m[3]);
  } else if ((m = t.match(/\b(\d{1,2})[\s\-]?([A-Za-z]{3})[a-z]*[\s\-,]*(\d{2,4})\b/))) { // 17-Nov-26 / 17 Nov 2026
    var mi = MONTHS.indexOf(m[2].toLowerCase());
    if (mi >= 0) { var yy = +m[3]; if (yy < 100) yy += 2000; d = new Date(yy, mi, +m[1]); }
  }
  if (!d || isNaN(d)) return isoDate(now);
  var diffDays = (now - d) / 86400000;
  return (diffDays < -1 || diffDays > 60) ? isoDate(now) : isoDate(d); // ignore implausible dates
}

/**
 * Parse a bank SMS into a transaction.
 * Returns {ok:true, amount, currency, type, merchant, category, date} or {ok:false, reason}.
 */
function parseSms(text, now) {
  now = now || new Date();
  var t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return { ok: false, reason: 'Empty message' };
  if (/\b(otp|one[- ]time (password|pin|code)|verification code|passcode|activation code)\b/i.test(t)) return { ok: false, reason: 'OTP / security message' };
  if (/\b(declined|unsuccessful|failed|was not approved|insufficient)\b/i.test(t)) return { ok: false, reason: 'Declined transaction' };
  if (/\b(offer|promo|apply now|t&cs? apply|win |get up to|limited time)\b/i.test(t)) return { ok: false, reason: 'Promotional message' };

  var CUR = '(AED|USD|EUR|GBP|SAR|INR|QAR|OMR|KWD|BHD|Dhs?)';
  var NUM = '([0-9][0-9,]*(?:\\.[0-9]{1,2})?)';
  var re = new RegExp(CUR + '\\s?\\.?\\s?' + NUM + '|' + NUM + '\\s?' + CUR, 'gi');
  var m, found = null;
  while ((m = re.exec(t))) {
    var before = t.slice(Math.max(0, m.index - 30), m.index).toLowerCase();
    if (/(avl|avail|available|bal|balance|limit|outstanding|due|minimum|min)\.?\s*(cr\.?\s*limit\s*)?(is|:|of|amt|amount)?\s*$/.test(before)) continue;
    found = m; break;
  }
  if (!found) return { ok: false, reason: 'No amount found' };

  var currency = (found[1] || found[4]).toUpperCase();
  if (/^DHS?$/.test(currency)) currency = 'AED';
  var amount = parseFloat((found[2] || found[3]).replace(/,/g, ''));
  if (!(amount > 0)) return { ok: false, reason: 'No amount found' };

  var debitRe = /\b(spent|purchase|purchased|debited|used|paid|payment|withdrawn|withdrawal|charged|deducted|txn|transaction|sent)\b/i;
  var creditRe = /\b(credited|received|refund|refunded|reversal|deposited|deposit|cashback|salary)\b/i;
  var isDebit = debitRe.test(t), isCredit = creditRe.test(t);
  if (!isDebit && !isCredit) return { ok: false, reason: 'Not a transaction message' };
  // If both appear, whichever word comes first decides.
  var type = 'expense';
  if (isCredit && (!isDebit || t.search(creditRe) < t.search(debitRe))) type = 'income';

  var merchant = '';
  var stop = '(?=\\s+on\\s|\\s+(?:received|has|was|is|for)\\b|\\s+dated|[,;]|\\.\\s|\\.$|\\s+avl|\\s+avail|\\s+available|\\s+bal|\\s+ref|\\s+using|\\s+with|\\s+via|$)';
  var patterns = type === 'income'
    ? [new RegExp('\\bfrom\\s+([A-Za-z*][^]*?)' + stop, 'i')]
    : [new RegExp('\\b(?:at|@)\\s+([A-Za-z*][^]*?)' + stop, 'gi'), new RegExp('\\b(?:to|towards)\\s+([A-Za-z*][^]*?)' + stop, 'i')];
  for (var p = 0; p < patterns.length && !merchant; p++) {
    var mm = patterns[p].exec(t);
    if (mm) merchant = mm[1];
  }
  merchant = merchant.replace(/\s*-\s*(ARE|UAE|AE)$/i, '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (/^(your|the|a\/c|account|card)\b/i.test(merchant)) merchant = '';

  return {
    ok: true, amount: Math.round(amount * 100) / 100, currency: currency, type: type,
    merchant: merchant || (type === 'income' ? 'Incoming' : 'Card payment'),
    category: type === 'income' ? 'Income' : guessCategory(merchant, t),
    date: parseSmsDate(t, now)
  };
}

/** Totals for one month (YYYY-MM). */
function summarize(txs, budgets, month, cats) {
  var byCat = {}, spent = 0, income = 0, saved = 0;
  txs.forEach(function (x) {
    if (monthKey(x.date) !== month) return;
    var a = Number(x.amount) || 0;
    if (x.type === 'transfer') return;            // moving money between your own accounts isn't spending
    if (x.type === 'income') { income += a; return; }
    byCat[x.category] = (byCat[x.category] || 0) + a;
    if (cats !== undefined && isSavingCat(x.category, cats)) { saved += a; return; }  // savings aren't spending
    spent += a;
  });
  return { month: month, spent: spent, income: income, saved: saved, byCat: byCat, overall: Number(budgets.Overall) || 0 };
}

function fmtMoney(n, cur) { return (cur || 'AED') + ' ' + (Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }

/** Short status text after adding a transaction (shown as the iPhone notification / in-app toast). */
function alertMessage(tx, txs, budgets, currency, cats) {
  var s = summarize(txs, budgets, monthKey(tx.date), cats);
  if (cats !== undefined && tx.type === 'expense' && isSavingCat(tx.category, cats))
    return '🐖 Saved ' + fmtMoney(tx.amount, currency || 'AED') + ' (' + tx.category + ')\nSaved so far: ' + fmtMoney(s.saved, currency || 'AED');
  var cur = currency || tx.currency || 'AED';
  var parts = [];
  var head = (tx.type === 'income' ? '+' : '') + fmtMoney(tx.amount, cur) + (tx.merchant ? ' · ' + tx.merchant : '') + (tx.type === 'income' ? '' : ' (' + tx.category + ')');
  parts.push(head);
  var warn = '';
  if (tx.type !== 'income') {
    var cl = Number(budgets[tx.category]) || 0;
    if (cl) {
      var cs = s.byCat[tx.category] || 0, cp = Math.round(cs / cl * 100);
      parts.push(tx.category + ': ' + fmtMoney(cs, cur) + ' / ' + fmtMoney(cl, cur) + ' (' + cp + '%)');
      if (cp >= 100) warn = '⛔ ' + tx.category + ' budget exceeded!';
      else if (cp >= 80) warn = '⚠️ ' + tx.category + ' at ' + cp + '% of budget';
    }
    var par = cats !== undefined ? parentOf(tx.category, cats) : '';
    var pl = par ? Number(budgets[par]) || 0 : 0;
    if (pl) {
      var ps = s.byCat[par] || 0;
      effectiveCategories(cats).forEach(function (c) { if (c.parent === par) ps += s.byCat[c.name] || 0; });
      var pp = Math.round(ps / pl * 100);
      parts.push(par + ' (all): ' + fmtMoney(ps, cur) + ' / ' + fmtMoney(pl, cur) + ' (' + pp + '%)');
      if (pp >= 100 && !warn) warn = '⛔ ' + par + ' budget exceeded!';
      else if (pp >= 80 && !warn) warn = '⚠️ ' + par + ' at ' + pp + '% of budget';
    }
    if (s.overall) {
      var op = Math.round(s.spent / s.overall * 100);
      parts.push('Month: ' + fmtMoney(s.spent, cur) + ' / ' + fmtMoney(s.overall, cur) + ' (' + op + '%)');
      if (op >= 100) warn = '⛔ Monthly budget exceeded!';
      else if (op >= 80 && !warn) warn = '⚠️ Monthly spend at ' + op + '%';
    }
  }
  if (warn) parts.unshift(warn);
  return parts.join('\n');
}

function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

/* ===================== Custom categories ===================== */
var DEFAULT_ICONS = {'Food & Drink':'☕','Groceries':'🛒','Transport':'🚗','Bills & Utilities':'💡','Shopping':'🛍️','Entertainment':'🎬','Health':'💊','Travel':'✈️','Transfers':'🔁','Send Home':'🇮🇳','Savings':'🐖','Other':'•'};
// Extra settings for some starting categories: kind 'saving' = not counted as spending; fx = currency the money arrives in.
var DEFAULT_EXTRA = {
  'Send Home': { fx: 'INR', keywords: 'remittance, remit, western union, al ansari, lulu exchange, uae exchange, wall street exchange, al fardan' },
  'Savings': { kind: 'saving' }
};

// Sub-categories that live under Shopping. Keywords put matching merchants there automatically.
var DEFAULT_SUBS = [
  { name: 'Home',     icon: '🏠', keywords: 'ikea, home centre, homes r us, pan emirates, ace hardware, daiso, dragon mart', parent: 'Shopping' },
  { name: 'Personal', icon: '🧴', keywords: '', parent: 'Shopping' },
  { name: 'Beauty',   icon: '💄', keywords: 'sephora, faces, bath & body, huda beauty, mac cosmetics, nykaa', parent: 'Shopping' },
  { name: 'Clothing', icon: '👗', keywords: 'max, zara, h&m, splash, r&b, lc waikiki, defacto, max fashion', parent: 'Shopping' },
  { name: 'Reyu',     icon: '🛍️', keywords: 'reyu', parent: 'Shopping' },
  { name: 'Cash savings',   icon: '💵', keywords: 'cash saving', parent: 'Savings' },
  { name: 'Online savings', icon: '💻', keywords: 'online saving', parent: 'Savings' }
];

// Shopping sites: not categories — the site name is saved as the transaction's note.
var SHOP_SITES = [
  ['Amazon', /amazon|amzn/i],
  ['Noon', /\bnoon\b(?!\s*food)/i],
  ['Namshi', /namshi/i],
  ['Shein', /shein/i],
  ['Temu', /\btemu\b/i],
  ['Trendyol', /trendyol/i],
  ['6thStreet', /6th\s*street/i],
  ['AliExpress', /aliexpress/i]
];
var SITE_NAMES = SHOP_SITES.map(function (x) { return x[0]; });
/** "AMAZON.AE MKTPLACE" → "Amazon" ('' if it isn't a known shopping site) */
function siteFor(merchant, text) {
  var s = (merchant || '') + ' ' + (text || '');
  for (var i = 0; i < SHOP_SITES.length; i++) if (SHOP_SITES[i][1].test(s)) return SHOP_SITES[i][0];
  return '';
}
/** Add the site name to a note (no duplicates). */
function noteWithSite(note, site) {
  note = String(note || '').trim();
  if (!site || note.toLowerCase().indexOf(site.toLowerCase()) >= 0) return note;
  return note ? site + ' · ' + note : site;
}

/** The starting category list, used until you save your own. */
function defaultCategories() {
  var out = [];
  CATEGORIES.forEach(function (c) {
    var ex = DEFAULT_EXTRA[c] || {};
    out.push({ name: c, icon: DEFAULT_ICONS[c] || '•', keywords: ex.keywords || '', parent: '', kind: ex.kind || '', fx: ex.fx || '' });
    DEFAULT_SUBS.forEach(function (sc) { if (sc.parent === c) out.push({ name: sc.name, icon: sc.icon, keywords: sc.keywords, parent: sc.parent }); });
  });
  return out;
}
/** The main category a category belongs to ('' if it is a main category itself). */
function parentOf(name, cats) {
  var list = effectiveCategories(cats);
  for (var i = 0; i < list.length; i++) if (list[i].name === name) {
    var p = list[i].parent || '';
    return p && list.some(function (c) { return c.name === p && !c.parent; }) ? p : '';
  }
  return '';
}
/** Category (or its main category) has a setting such as kind / fx. */
function catSetting(name, key, cats) {
  var list = effectiveCategories(cats), c = null, i;
  for (i = 0; i < list.length; i++) if (list[i].name === name) c = list[i];
  if (!c) return '';
  if (c[key]) return c[key];
  var p = parentOf(name, cats);
  for (i = 0; i < list.length; i++) if (list[i].name === p && list[i][key]) return list[i][key];
  return '';
}
function isSavingCat(name, cats) { return catSetting(name, 'kind', cats) === 'saving'; }
function effectiveCategories(cats) { return cats && cats.length ? cats : defaultCategories(); }
/** Category names, always ending with "Other". */
function categoryNames(cats) {
  var names = effectiveCategories(cats).map(function (c) { return c.name; });
  if (names.indexOf('Other') < 0) names.push('Other');
  return names;
}
function keywordHit_(kws, hay) {
  hay = ' ' + String(hay || '').toLowerCase();
  return String(kws || '').split(',').some(function (k) {
    k = k.trim().toLowerCase();
    if (!k) return false;
    var i = hay.indexOf(k);
    while (i >= 0) { if (!/[a-z0-9]/.test(hay.charAt(i - 1))) return true; i = hay.indexOf(k, i + 1); } // keyword must start a word
    return false;
  });
}
/** Like guessCategory, but your own keywords win, and it only returns categories that still exist. */
function guessCategoryFor(merchant, text, cats) {
  var list = effectiveCategories(cats);
  var hays = [merchant || '', (merchant || '') + ' ' + (text || '')];
  for (var h = 0; h < hays.length; h++)
    for (var i = 0; i < list.length; i++) if (list[i].keywords && keywordHit_(list[i].keywords, hays[h])) return list[i].name;
  var g = guessCategory(merchant, text);
  return categoryNames(cats).indexOf(g) >= 0 ? g : 'Other';
}

/* ===================== Bank statement paste ===================== */
var DATE_START_RE = /^\s*"?(\d{1,2}[\s\-\/.](?:[A-Za-z]{3,9}|\d{1,2})[\s\-\/.,]*\d{2,4}|\d{4}-\d{2}-\d{2})"?\s*(?:\t|\s{2,})/;

function parseAnyDate(s) {
  s = String(s || '').replace(/"/g, '').trim();
  var m, y;
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) return m[1] + '-' + m[2] + '-' + m[3];
  if ((m = s.match(/^(\d{1,2})[\s\-.\/]([A-Za-z]{3})[a-z]*[\s\-.\/,]*(\d{2,4})$/))) {
    var mi = MONTHS.indexOf(m[2].toLowerCase()); if (mi < 0) return null;
    y = +m[3]; if (y < 100) y += 2000; return y + '-' + pad2(mi + 1) + '-' + pad2(+m[1]);
  }
  if ((m = s.match(/^(\d{1,2})[\-.\/](\d{1,2})[\-.\/](\d{2,4})$/))) { // day first (UAE style)
    y = +m[3]; if (y < 100) y += 2000; return y + '-' + pad2(+m[2]) + '-' + pad2(+m[1]);
  }
  return null;
}
/** "-67.9" → -67.9, "(67.90)" → -67.9, "659.74 Cr" → 659.74, "12.00 Dr" → -12, "" → null */
function parseNum(s) {
  s = String(s || '').replace(/"/g, '').trim();
  if (!s) return null;
  var neg = /^\(.*\)$/.test(s) || /^-/.test(s) || /\bdr\.?$/i.test(s);
  var n = parseFloat(s.replace(/[^0-9.]/g, ''));
  if (isNaN(n)) return null;
  return neg ? -n : n;
}
function merchantFromDesc(desc) {
  var s = String(desc || '')
    .replace(/\b(card\s*no\.?|card)\s*[0-9xX*]{4,}(?:\s+[0-9xX]*\*[0-9xX*]*)*\s*/i, '') // CARD NO.4439********2705 / 4439***** ***2705
    .split(/:[A-Z]{2}\b/)[0]                                    // cut at ":AE" country code
    .replace(/\b\d{1,2}[\-\/]\d{1,2}[\-\/]\d{2,4}\b.*$/, '')     // cut at a date
    .replace(/\s\d{5,}.*$/, '')                                 // cut at reference numbers
    .replace(/\bwww\./ig, '').replace(/\.(com|ae|net|org)\b/ig, '').replace(/\*/g, ' ')
    .replace(/\s+(dubai|abu dhabi|sharjah|ajman|al ain|ras al khaimah|fujairah|uae|are)$/i, '')
    .replace(/\s+/g, ' ').trim();
  var out = [];
  s.split(' ').forEach(function (t) {                           // "KEETA KEETA-GLO" → "KEETA"
    var low = t.toLowerCase();
    if (out.some(function (o) { var ol = o.toLowerCase(); return low === ol || low.indexOf(ol) === 0; })) return;
    out.push(t);
  });
  return (out.join(' ') || String(desc || '').trim()).slice(0, 40);
}
function splitRow_(line) {
  var parts = line.indexOf('\t') >= 0 ? line.split('\t') : line.split(/\s{2,}/);
  return parts.map(function (f) { return f.replace(/^\s*"|"\s*$/g, '').replace(/""/g, '"').replace(/\s+/g, ' ').trim(); });
}

/**
 * Read pasted bank statement rows (Date | Description | Debits | Credits | Balance).
 * Returns {ok, rows:[{date, amount, type, merchant, description, category, note, raw}], skipped, reason}
 */
function parseStatement(text, cats, currency) {
  var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  var header = [], records = [], cur = null, inHeader = false;
  lines.forEach(function (ln) {
    if (DATE_START_RE.test(ln)) { cur = [ln]; records.push(cur); inHeader = false; return; }
    if (/^\s*"?\s*(date|transaction date|posting date|value date)\b/i.test(ln)) { inHeader = true; if (!records.length) header = [ln]; return; }
    if (inHeader) { if (records.length === 0) header.push(ln); return; }
    if (cur) cur.push(ln); else if (ln.trim()) header.push(ln);
  });
  if (!records.length) return { ok: false, rows: [], skipped: 0, reason: 'No rows starting with a date were found' };

  var col = { date: 0, desc: 1, debit: -1, credit: -1, amount: -1 }, gotDate = false;
  var hdr = header.length ? splitRow_(header.join(' ')) : [];
  if (hdr.length >= 3) {
    hdr.forEach(function (h, i) {
      h = h.toLowerCase();
      if (/date/.test(h) && !gotDate) { col.date = i; gotDate = true; }
      else if (/desc|detail|narration|particular|remark/.test(h)) col.desc = i;
      else if (/debit|withdraw|money out|paid out/.test(h)) col.debit = i;
      else if (/credit|deposit|money in|paid in/.test(h)) col.credit = i;
      else if (/amount/.test(h)) col.amount = i;
    });
  }
  var rows = [], skipped = 0;
  records.forEach(function (rec) {
    var f = splitRow_(rec.join(' '));
    if (col.debit < 0 && col.credit < 0 && col.amount < 0) {          // no header: guess by column count
      if (f.length >= 5) { col.debit = 2; col.credit = 3; } else col.amount = 2;
    }
    var date = parseAnyDate(f[col.date]), desc = f[col.desc] || '';
    var amt = 0, type = 'expense', d, c, a;
    if (col.debit >= 0 && (d = parseNum(f[col.debit]))) { amt = Math.abs(d); type = 'expense'; }
    else if (col.credit >= 0 && (c = parseNum(f[col.credit]))) { amt = Math.abs(c); type = 'income'; }
    else if (col.amount >= 0 && (a = parseNum(f[col.amount]))) { amt = Math.abs(a); type = a < 0 ? 'expense' : 'income'; }
    if (!date || !(amt > 0)) { skipped++; return; }

    // Card lines carry the real purchase date: "... 05-12-2026 67.90,AED"
    var txDate = date, m = desc.match(/\b(\d{1,2})-(\d{1,2})-(\d{4})\b/);
    if (m) {
      var inner = m[3] + '-' + pad2(+m[2]) + '-' + pad2(+m[1]);
      var gap = (new Date(date) - new Date(inner)) / 86400000;
      if (gap >= 0 && gap <= 10) txDate = inner;
    }
    var note = '', fx = desc.match(/([0-9][0-9,]*\.\d{2}),\s?([A-Z]{3})\b/);
    if (fx && currency && fx[2] !== currency) note = 'Charged ' + fx[2] + ' ' + fx[1];

    var merchant = merchantFromDesc(desc);
    note = noteWithSite(note, siteFor(merchant, desc));
    rows.push({
      date: txDate, amount: Math.round(amt * 100) / 100, type: type, merchant: merchant, description: desc, note: note,
      category: type === 'income' ? 'Income' : guessCategoryFor(merchant, desc, cats),
      raw: ('stmt|' + date + '|' + amt.toFixed(2) + '|' + desc).slice(0, 500)
    });
  });
  return { ok: rows.length > 0, rows: rows, skipped: skipped, reason: rows.length ? '' : 'No amounts found in the Debit/Credit columns' };
}

if (typeof module !== 'undefined') module.exports = { CATEGORIES: CATEGORIES, parseSms: parseSms, guessCategory: guessCategory, guessCategoryFor: guessCategoryFor, parseStatement: parseStatement, summarize: summarize, alertMessage: alertMessage, isoDate: isoDate };
