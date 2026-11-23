import { html, render, useState, useEffect, useRef } from 'https://unpkg.com/htm@3.1.1/preact/standalone.module.js';
import { api, DEMO, SHOW, TABLES, enterShowMode, exitShowMode, loadSample } from './data.js';
import { DEFAULT_SHOPPING, CATEGORIES } from './defaults.js';
import { Buddy, Walker, Party, celebrate, dailyFace, faceFor } from './animals.js';
import { VAPID_PUBLIC_KEY, APP_NAME, SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

// ---------- Yardımcılar ----------

const tlFmt = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', minimumFractionDigits: 0, maximumFractionDigits: 2 });
const usdFmt = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2 });
const tlFmt2 = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Tam sayıysa kuruşsuz (₺1.200), değilse iki hane (₺245,90) */
const tl = v => { const n = Number(v) || 0; return (Math.round(n * 100) % 100 ? tlFmt2 : tlFmt).format(n); };
/** Ekranın sol kenarından başlayan dokunuş: geri gitme hareketi için ayrılır */
const EDGE_PX = 24;
/** Bakiye satırı: 0 ise işaretsiz, değilse + (yeşil) ya da − (kırmızı) */
const signed = (v, plus = Number(v) > 0) => {
  const n = Math.round((Number(v) || 0) * 100) / 100;
  if (!n) return { text: tl(0), tone: '' };
  return plus ? { text: `+ ${tl(Math.abs(n))}`, tone: 'pos' } : { text: `− ${tl(Math.abs(n))}`, tone: 'neg' };
};
const usd = v => usdFmt.format(Number(v) || 0);
const eurFmt = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 0, maximumFractionDigits: 2 });
const eur = v => eurFmt.format(Number(v) || 0);

/** "1.250,50", "1250,5", "4.900" (binlik), "₺2.500 TL" ve "1250.5" girişlerini okur */
function parseAmount(s) {
  let t = String(s || '').replace(/[^\d.,]/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  const n = parseFloat(t);
  return isNaN(n) ? 0 : n;
}
const plain = v => (Number(v) ? Number(v).toLocaleString('tr-TR', { useGrouping: false, maximumFractionDigits: 2 }) : '');

const CATS = ['Market', 'Yeme-içme', 'Ulaşım', 'Ev ve faturalar', 'Kira', 'Giyim', 'Sağlık', 'Eğlence', 'Eğitim', 'Teknoloji', 'Diğer'];
const AYLAR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const pad = n => String(n).padStart(2, '0');
/** Bugünün takvim tarihi ("2026-11-03") */
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const mk = d => (d ? String(d).slice(0, 7) : null);
/** Kasım 2026'dan itibaren bütçe ayı maaş gününde başlar: maaştan önceki günler önceki aya sayılır */
const PERIOD_START = '2026-11';
/** Bir tarihin bütçe ayı: 3 Kasım (maaş 5 Kasım) → Ekim */
const bm = d => {
  if (!d) return null;
  const s = String(d).slice(0, 10), m = s.slice(0, 7);
  return s.length < 10 || m < PERIOD_START || s >= payday(m) ? m : addM(m, -1);
};
/** Maaşın yattığı an: App her çizimde kullanıcının banka kayıtlarını ve gelirini buraya koyar */
const SAL = { uid: null, evs: null, income: 0, members: [] };
const dayOf = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/** Maaş sayılacak en düşük giriş: gelirin yarısı (gelir girilmediyse 5.000) */
const salaryMin = () => Math.max(5000, (Number(SAL.income) || 0) * 0.5);
/** Bu banka hareketi maaş mı: maaş günü kullanıcının hesabına gelirinin en az yarısı kadar giriş */
const isSalaryEv = e => !!e && e.kind === 'in' && e.owner_id === SAL.uid && !!e.occurred_at
  && Number(e.amount) >= salaryMin() && dayOf(e.occurred_at) === payday(dayOf(e.occurred_at).slice(0, 7));
/** O ayın maaşının bankaya ilk geliş anı (ms) ya da null */
function salaryAt(m) {
  const hit = (SAL.evs || []).filter(e => isSalaryEv(e) && dayOf(e.occurred_at) === payday(m)).map(e => Date.parse(e.occurred_at));
  return hit.length ? Math.min(...hit) : null;
}
/** Elle "Maaş geldi" denen an (Ben ekranı): kişinin ayarlarında { "2026-11": ISO } olarak tutulur, tüm cihazlarında geçerli */
function manualSalaryAt(m) {
  const v = (SAL.members || []).find(x => x.user_id === SAL.uid)?.notify_prefs?.salary_at?.[m];
  return v ? Date.parse(v) : null;
}
/** Banka mesajları bağlı mı (bağlı değilse maaş görülemez, öğlen 12 kuralı kullanılır) */
const bankLinked = () => (SAL.evs || []).some(e => e.owner_id === SAL.uid);
/** Bir anın bütçe günü: maaş günü maaş bankaya yatana kadar önceki güne yazılır.
 *  Banka mesajı bağlı değilse öğlen 12'ye kadar; maaş gün boyu görünmezse o gün tümüyle önceki aya sayılır. */
const budgetDay = (t = new Date()) => {
  const d = new Date(t);
  const s = dayOf(d), m = s.slice(0, 7);
  if (m < PERIOD_START || s !== payday(m)) return s;
  // Elle "Maaş geldi" denildiyse o an esas; yoksa bankadan görülen maaş; banka bağlı değilse öğlen 12
  const at = manualSalaryAt(m) ?? (bankLinked() ? salaryAt(m) : null);
  const paid = at != null ? d.getTime() >= at : !bankLinked() && d.getHours() >= 12;
  if (paid) return s;
  const y = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
  return dayOf(y);
};
/** İçinde bulunduğumuz bütçe ayı (maaş günü maaş yatana kadar önceki ay; maaş gelmezse ertesi gün geçilir) */
const thisMonth = () => bm(budgetDay());
/** Bütçe ayının ilk günü */
const monthStart = m => (m >= PERIOD_START ? payday(m) : `${m}-01`);
function addM(k, n) {
  const [y, m] = k.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`;
}
/** Maaş günü: ayın 5'i; hafta sonuna denk gelirse takip eden pazartesi ("2026-11-05") */
function payday(m) {
  const [y, mo] = m.split('-').map(Number);
  const wd = new Date(y, mo - 1, 5).getDay();
  return `${m}-${pad(wd === 6 ? 7 : wd === 0 ? 6 : 5)}`;
}
function diffM(a, b) {
  const [y1, m1] = a.split('-').map(Number);
  const [y2, m2] = b.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
}
/** Uygulamanın başlangıç ayı: daha önceki aylara gidilmez */
const FIRST_MONTH = '2026-09';
const monthName = k => { const [y, m] = k.split('-').map(Number); return `${AYLAR[m - 1]} ${y}`; };
const shortMonth = k => { const [y, m] = k.split('-').map(Number); return k.slice(0, 4) === thisMonth().slice(0, 4) ? AYLAR[m - 1] : `${AYLAR[m - 1]} ${y}`; };

/** Giriş yapan kişi; tikler kişiye özel tutulur ("YYYY-MM:kullanıcı") */
let ME = null;
const paidKey = (m, who) => `${m}:${who}`;
/** Harcamanın ödeneceği ay (hesaplaşma bu aya göre); ödeme tarihi yoksa harcama tarihi */
const payMonth = e => (e.pay_date ? mk(e.pay_date) : bm(e.date));
/** Kartı ödeyenin hesap kesim günü (Ayarlar > Kredi kartı). Kişinin kendi girdiği esas; girmediyse eşinin onun için girdiği. */
const cutDayOf = (members, uid) => {
  const own = Number((members || []).find(m => m.user_id === uid)?.notify_prefs?.cut_day);
  if (own) return own;
  for (const m of members || []) { const v = Number(m.notify_prefs?.cut_days?.[uid]); if (v) return v; }
  return null;
};
/** Kart harcamasının ekstre (harcama) ayı: kesim gününden sonraki harcama sonraki ekstreye girer.
 *  Kesim 1: 6 Ekim ve 1 Kasım → Ekim (1 Kasım ekstresi), 3 Kasım → Kasım (1 Aralık ekstresi).
 *  Kesim 25: 20 Ekim → Ekim, 28 Ekim → Kasım. Kesim günü bilinmiyorsa takvim ayı. O ekstre bir sonraki ay ödenir. */
const cardMonthOf = (e, members = SAL.members) => {
  const m = mk(e.date), cut = cutDayOf(members, e.payer_id);
  if (!cut) return m;
  const cm = Number(String(e.date).slice(8, 10)) > cut ? addM(m, 1) : m;
  return cut <= 20 ? addM(cm, -1) : cm;
};
/** Kayıtlar'da harcamanın ayı: kartla ödenenler ekstre ayında, diğerleri bütçe ayında */
const expMonth = e => (e.on_card === true ? cardMonthOf(e) : bm(e.date));
/** Hesaplaşma günü: kart ekstresinin ödendiği ayın 5'i. Kesim gününden sonraki harcama bir sonraki ekstreye girer
 *  (kesim 25: 20 Ekim → 5 Kasım, 28 Ekim → 5 Aralık). Kesim günü bilinmiyorsa harcamadan sonraki ayın 5'i. */
const settleDay = (date, cut) => `${addM(mk(date), cut && Number(String(date).slice(8, 10)) > cut ? 2 : 1)}-05`;
/** O ay bu kişi ödedi mi? (Eski, kişisiz "YYYY-MM" tikleri de sayılır) */
const isPaid = (item, m, who = ME) => {
  const p = item.paid_months || [];
  // Maaş günü kuralından önce girilen harcamalar takvim ayıyla tiklenmişti ("2026-11" → artık Ekim bütçesinde)
  if (p.includes(paidKey(m, who)) || p.includes(m)) return true;
  // Tarihli harcama tek bir aya aittir: takvim, bütçe ya da ekstre ayıyla tiklenmiş olması yeter
  if (!item.date) return false;
  const ms = [mk(item.date), bm(item.date), ...(item.on_card === true ? [cardMonthOf(item)] : [])];
  return ms.some(x => p.includes(paidKey(x, who)));
};

const inst = {
  first: i => mk(i.first_month),
  last: i => mk(i.last_month),
  total: i => diffM(mk(i.first_month), mk(i.last_month)) + 1,
  active: (i, m) => m >= mk(i.first_month) && m <= mk(i.last_month),
  /** Bu ay dahil (ödenmediyse) kalan taksit sayısı */
  remaining(i, m) {
    const f = mk(i.first_month), l = mk(i.last_month);
    if (m > l) return 0;
    if (m < f) return inst.total(i);
    return diffM(m, l) + 1 - (isPaid(i, m) ? 1 : 0);
  },
};

/** Ortak kayıtta bana düşen pay */
function share(item, amount, uid) {
  if (!item.shared) return amount;
  if (item.split === 'half') return amount / 2;
  if (item.split === 'other') return item.payer_id === uid ? 0 : amount;
  return item.payer_id === uid ? amount : 0;
}
/** Kartı ödemeyenin kart sahibine borcu: yarı yarıya → yarısı; tamamı diğerine ait ('other') → tamamı */
const owesPayer = it => !!it.shared && (it.split === 'half' || it.split === 'other');
const debtOf = (it, amount) => (it.split === 'other' ? amount : amount / 2);

function sharedLabel(item, ctx) {
  if (!item.shared) return null;
  const payer = item.payer_id === ctx.uid ? 'senin kartın' : `${ctx.names[item.payer_id] || 'eşin'} kartı`;
  if (item.split === 'half') return `Ortak · yarı yarıya · ${payer}`;
  if (item.split === 'other') return item.payer_id === ctx.uid ? `Tamamı ${ctx.names[(ctx.members || []).find(x => x.user_id !== ctx.uid)?.user_id] || 'eşin'} · senin kartın` : `Tamamı senin · ${payer}`;
  return `Ortak · tamamı ${payer}`;
}

const sumBy = (arr, f) => arr.reduce((s, x) => s + f(x), 0);

/** O ay için kendi kredi kartı ödeme kaydım */
const cardFor = (rows, uid, m) => rows.card_payments.find(c => c.owner_id === uid && c.month === m);
/** O ay ödenen ekstre kapandı mı: o ayın kart ödemesi en az asgari kadar. Asgari ekstreden (yüklendiyse) bilinir;
 *  bilinmiyorsa dönem borcunun %20'si. Borç da bilinmiyorsa herhangi bir kart ödemesi yeter. */
const STMT_MIN = 'tf-stmt-min';
/** O ay ödenecek ekstrenin asgari tutarı: yüklenen ekstreden; yoksa (bu ay ve gelecek ay için) dönem borcunun %20'si */
const storedMin = payM => { try { const v = Number(JSON.parse(localStorage.getItem(STMT_MIN) || '{}')[payM]); return v > 0 ? v : null; } catch { return null; } };
function cardMinFor(fin, payM, guess = true) {
  const v = storedMin(payM);
  if (v) return v;
  const debt = Number(fin?.card_debt) || 0;
  return guess && debt > 0 && payM >= thisMonth() && payM <= addM(thisMonth(), 1) ? Math.round(debt * 20) / 100 : null;
}
function cardStmtPaid(rows, fin, uid, payM) {
  const paid = Number(cardFor(rows, uid, payM)?.amount) || 0;
  if (!(paid > 0)) return false;
  return paid + 0.005 >= (cardMinFor(fin, payM) ?? 0);
}
/** Kart kaydının ödendi durumu (Kayıtlar > Kredi kartı): elle tik yok, ekstrenin kart ödemesiyle belli olur.
 *  Görünen ay L'deki harcama ve aylık ödeme L+1'de ödenen ekstrededir; taksit o ayın kart ödemesindedir. */
function cardRecPaid(ctx, x, m) {
  const payM = x.table === 'expenses' ? addM(cardMonthOf(x.it), 1) : x.table === 'fixed_payments' ? addM(m, 1) : m;
  return cardStmtPaid(ctx.rows, ctx.fin, ctx.uid, payM);
}
/** O aya devredilen nakit bakiye (manuel karar; 0 = devretme) */
const carryFor = (rows, uid, m) => (rows.carryovers || []).find(c => c.owner_id === uid && c.month === m);
/** Bir ayın nakit bakiyesi (devir dahil). Ekim 2026 öncesi veriler güvenilir değil, hesaba katılmaz. */
function nakitLeftFor(rows, uid, m, income, members) {
  return nakitBreakdown(rows, uid, m, income, members).left;
}
/** O ay kart ödemesi girildiyse, benim kartımdan ödenen taksit ödemenin içindedir; ayrıca sayılmaz.
 *  Eşin kartındaki taksitler sayılmaya devam eder (payı ayın 5'inde eşe gönderilir). */
/** Kayıt kartla mı ödeniyor? Taksitlerde varsayılan kart, harcama ve "her ay"da varsayılan nakit. */
const onCardItem = (it, table = 'installments') => (table === 'installments' ? it.on_card !== false : it.on_card === true);
const coveredByCard = (it, uid, card, table = 'installments') => it.payer_id === uid && onCardItem(it, table);
/** O ay kart ödememe dahil olan kayıtlar (kendi kartım) */
function cardItems(rows, uid, m) {
  return [
    ...rows.installments.filter(i => inst.active(i, m) && i.payer_id === uid && onCardItem(i, 'installments')).map(it => ({ it, table: 'installments', kind: 'Taksit', amount: Number(it.monthly_amount) })),
    ...rows.fixed_payments.filter(f => f.payer_id === uid && onCardItem(f, 'fixed_payments')).map(it => ({ it, table: 'fixed_payments', kind: 'Her ay', amount: Number(it.amount) })),
    ...rows.expenses.filter(e => e.payer_id === uid && onCardItem(e, 'expenses') && addM(cardMonthOf(e), 1) === m).map(it => ({ it, table: 'expenses', kind: 'Harcama', amount: Number(it.amount) })),
  ];
}

/** Ortak "yarı yarıya" kalemlerden m ayı için kimin kime ne kadar göndereceği (mahsuplaşmış).
 *  Kartı kim ödediyse diğeri yarısını borçlanır. */
function settlementFor(rows, members, m) {
  if (members.length < 2) return null;
  const [A, B] = members.map(x => x.user_id);
  const owe = { [A]: 0, [B]: 0 };
  const lines = [];
  const sentDirect = [];
  const settled = (rows.settlements || []).some(x => x.month === m && (x.sent_at || x.received_at));
  const add = (it, amount, kind, when) => {
    if (!owesPayer(it) || !(it.payer_id in owe) || !amount) return;
    // Borçlu ortak harcamayı ay içinde "gönderdim" diye tiklediyse ayın 5'ine girmez.
    // ":sent" açık işarettir; işaretsiz eski tikler, o ayın hesaplaşması henüz işaretlenmediyse gönderilmiş sayılır.
    if (kind === 'Harcama') {
      const debtorKey = paidKey(mk(it.date), it.payer_id === A ? B : A);
      const p = it.paid_months || [];
      const legacy = p.includes(debtorKey) && !p.includes(`${debtorKey}:settled`) && !settled;
      if (p.includes(`${debtorKey}:sent`) || legacy) {
        sentDirect.push({ id: it.id, name: it.name, amount, debt: debtOf(it, amount), payer: it.payer_id, when });
        return;
      }
    }
    const full = it.split === 'other';
    const debt = debtOf(it, amount);
    owe[it.payer_id === A ? B : A] += debt;
    lines.push({ id: it.id, name: it.name, kind, table: KIND_TABLE[{ Harcama: 'expense', Taksit: 'installment', 'Her ay': 'fixed' }[kind]], amount, debt, full, payer: it.payer_id, when });
  };
  rows.expenses.filter(e => payMonth(e) === m)
    .forEach(e => add(e, Number(e.amount), 'Harcama', `${Number(e.date.slice(8, 10))} ${AYLAR[Number(e.date.slice(5, 7)) - 1]}`));
  rows.installments.filter(i => inst.active(i, m))
    .forEach(i => add(i, Number(i.monthly_amount), 'Taksit', `${diffM(inst.first(i), m) + 1}/${inst.total(i)}. taksit`));
  rows.fixed_payments.forEach(f => add(f, Number(f.amount), 'Her ay', 'her ay tekrar eder'));
  const net = owe[A] - owe[B];
  return { lines, sentDirect, owe, A, B, from: net > 0 ? A : B, to: net > 0 ? B : A, amount: Math.round(Math.abs(net) * 100) / 100 };
}
const pick = a => a[Math.floor(Math.random() * a.length)];

/** Hesaplaşmada açılacak ay: bir ayın hesaplaşması o ayın 5'inde yapılır.
 *  Gönderildi/alındı işaretlenmiş en son hesaplaşmanın sonraki ayı; hiç yoksa bu ay. */
function defaultSettleMonth(rows) {
  const done = (rows.settlements || []).filter(x => x.sent_at || x.received_at).map(x => x.month).sort();
  return done.length ? addM(done[done.length - 1], 1) : thisMonth();
}

// ---------- Ortak bileşenler ----------

// Açık pencere varken arkadaki sayfa kaymasın (iPhone'da body'yi sabitleyerek)
let sheetLocks = 0;
let lockedY = 0;
function lockScroll() {
  if (sheetLocks++ > 0) return;
  lockedY = window.scrollY;
  Object.assign(document.body.style, { position: 'fixed', top: `-${lockedY}px`, left: '0', right: '0', overflow: 'hidden' });
}
function unlockScroll() {
  if (--sheetLocks > 0) return;
  Object.assign(document.body.style, { position: '', top: '', left: '', right: '', overflow: '' });
  window.scrollTo(0, lockedY);
}

function Sheet({ title, onClose, right, children, full }) {
  useEffect(() => { lockScroll(); return unlockScroll; }, []);
  return html`
    <div class=${'backdrop' + (full ? ' full' : '')} onClick=${onClose}>
      <div class=${'sheet' + (full ? ' full' : '')} onClick=${e => e.stopPropagation()}>
        <div class="sheet-head">
          <button class="link" onClick=${onClose}>${full ? '‹ Geri' : 'Vazgeç'}</button>
          <b>${title}</b>
          ${right || html`<span class="spacer"></span>`}
        </div>
        <div class="sheet-body">${children}</div>
      </div>
    </div>`;
}

function MoneyInput({ value, onInput, suffix = '₺', placeholder = '0' }) {
  const [text, setText] = useState(plain(value));
  useEffect(() => { if (parseAmount(text) !== Number(value || 0)) setText(plain(value)); }, [value]);
  const update = e => { setText(e.target.value); onInput(parseAmount(e.target.value)); };
  return html`
    <span class="money">
      <input inputmode="decimal" placeholder=${placeholder} value=${text} data-amount
        onInput=${update} onChange=${update} onBlur=${update} />
      <span class="muted">${suffix}</span>
    </span>`;
}

const Seg = ({ value, options, onChange }) => html`
  <div class="seg">
    ${options.map(([v, label]) => html`<button type="button" class=${v === value ? 'on' : ''} onClick=${() => onChange(v)}>${label}</button>`)}
  </div>`;

const Group = ({ title, total, children, action }) => html`
  <div class="group">
    <div class="group-head">
      <span>${title}</span>
      ${action || (total != null && html`<span>${tl(total)}</span>`)}
    </div>
    <div class="card">${children}</div>
  </div>`;

/** Başlığına dokununca açılıp kapanan grup; durumu cihazda hatırlanır */
function FoldGroup({ id, title, count, total, children }) {
  const key = `tf-fold-${id}`;
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(key) !== '0'; } catch { return true; } });
  const toggle = () => {
    setOpen(!open);
    try { localStorage.setItem(key, open ? '0' : '1'); } catch { /* yok say */ }
  };
  return html`
    <div class="group">
      <button class="group-head fold" onClick=${toggle} aria-expanded=${open}>
        <span><span class=${'chev' + (open ? ' open' : '')}>›</span>${title}${count != null ? ` (${count})` : ''}</span>
        ${total != null && html`<span>${tl(total)}</span>`}
      </button>
      ${open && html`<div class="card">${children}</div>`}
    </div>`;
}

const REDUCE = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Tutar yeni değerine sayarak gelir (ease-out); hareket azaltılmışsa doğrudan yazılır */
function CountUp({ value }) {
  const to = Number(value) || 0;
  const [shown, setShown] = useState(REDUCE ? to : 0);
  const from = useRef(REDUCE ? to : 0);
  useEffect(() => {
    if (REDUCE) { setShown(to); return; }
    const a = from.current, t0 = performance.now(), dur = 900;
    let raf;
    const step = t => {
      const p = Math.min(1, (t - t0) / dur);
      const v = a + (to - a) * (1 - Math.pow(1 - p, 4));
      setShown(p < 1 ? v : to);
      from.current = v;
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    // Sayfa arka plandayken kare çizilmez; süre dolunca son değer her durumda yazılsın
    const done = setTimeout(() => { cancelAnimationFrame(raf); setShown(to); from.current = to; }, dur + 80);
    return () => { cancelAnimationFrame(raf); clearTimeout(done); };
  }, [to]);
  return html`<span class="num">${tl(Math.round(shown * 100) / 100)}</span>`;
}
/** Durum etiketi: tamamlananlarda tik kendini çizer, bekleyenlerde nokta yanıp söner */
const Chip = ({ status }) => {
  const ok = status.tone === 'pos';
  return html`<span class=${'chip ' + (ok ? 'ok' : 'wait')}>${ok
    ? html`<svg viewBox="0 0 12 12" aria-hidden="true"><path pathLength="1" d="M2 6.5l2.5 2.5L10 3.5" /></svg>`
    : html`<i aria-hidden="true"></i>`}${status.text.replace(/\s*✓$/, '')}</span>`;
};
/** Ayın ne kadarı harcandı: gelire göre dolan halka */
const Ring = ({ ratio, label }) => html`
  <svg class="ring" viewBox="0 0 84 84" aria-label=${`Gelirin yüzde ${Math.round(ratio * 100)} kadarı`}>
    <defs><linearGradient id="ring-g" x1="0" x2="1"><stop offset="0" stop-color="var(--pos)" /><stop offset="1" stop-color="var(--accent-2)" /></linearGradient></defs>
    <circle class="ring-track" cx="42" cy="42" r="34" />
    <circle class=${'ring-val' + (ratio > 1 ? ' over' : '')} cx="42" cy="42" r="34" pathLength="100" transform="rotate(-90 42 42)"
      style=${`stroke-dashoffset:${100 - Math.min(1, ratio) * 100}`} />
    <text x="42" y="44" class="ring-num">%${Math.round(ratio * 100)}</text>
    <text x="42" y="56" class="ring-sub">${label}</text>
  </svg>`;

const Empty = ({ children }) => html`<div class="empty"><span class="mini">${faceFor(children)}</span>${children}</div>`;

function PayRow({ title, sub, amount, full, paid, onToggle, onOpen }) {
  return html`
    <div class="item">
      ${onToggle
        ? html`<button class=${'check' + (paid ? ' on' : '')} onClick=${onToggle} aria-label="Ödendi">${paid ? '✓' : ''}</button>`
        : html`<span class="bullet"></span>`}
      <div class="grow" onClick=${onOpen}>
        <div class=${'title' + (paid ? ' done' : '')}>${title}</div>
        ${sub && html`<div class="sub">${sub}</div>`}
      </div>
      <div class="amt" onClick=${onOpen}>
        <div class=${paid ? 'done' : ''}>${tl(amount)}</div>
        ${full != null && full !== amount && html`<div class="sub">toplam ${tl(full)}</div>`}
      </div>
    </div>`;
}

// ---------- Ekle / düzenle formu (harcama, taksit, aylık ödeme) ----------

const KIND_TABLE = { expense: 'expenses', installment: 'installments', fixed: 'fixed_payments' };

function ItemForm({ ctx, kind: initialKind, item, preset, month, onClose, onSaved }) {
  const { uid, members, actions } = ctx;
  const src = item || preset || {};
  const base = month || thisMonth();
  const [kind, setKind] = useState(initialKind);
  const [name, setName] = useState(src.name || '');
  const [amount, setAmount] = useState(Math.abs(Number(src.monthly_amount ?? src.amount ?? 0)));
  const [date, setDate] = useState(src.date || (base === thisMonth() ? budgetDay() : monthStart(base)));
  const [first, setFirst] = useState(mk(src.first_month) || base);
  const [last, setLast] = useState(mk(src.last_month) || addM(base, 2));
  // Harcama kimin: benim / yarı yarıya / eşimin. Kimin kartıyla ödendiği ayrı seçilir.
  const [whose, setWhose] = useState(() => {
    if (!src.shared) return 'me';
    if (src.split === 'half' || !src.split) return 'half';
    const owner = src.split === 'payer' ? src.payer_id : (src.payer_id === uid ? 'x' : uid);
    return owner === uid ? 'me' : 'partner';
  });
  const [payer, setPayer] = useState(src.payer_id || uid);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [methodPick, setMethod] = useState(null);
  const [category, setCategory] = useState(src.category || 'Diğer');
  const [payPick, setPayPick] = useState(null);
  const formRef = useRef(null);
  const partnerId = members.find(x => x.user_id !== uid)?.user_id;
  const nameOf = id => members.find(x => x.user_id === id)?.display_name || 'eşin';
  // Kayda dönüşüm: kendi kartımla kendi harcamam ortak değildir; diğer her durum iki ekranda da görünür
  const shared = !!partnerId && !(whose === 'me' && payer === uid);
  const split = whose === 'half' ? 'half' : (whose === 'me') === (payer === uid) ? 'payer' : 'other';

  // Son taksit ilk taksitten önceye düşerse (ör. Ocak seçilip yıl değişmemişse) bir sonraki yıla al
  const pickLast = e => {
    let v = e.target.value || last;
    while (v < first && diffM(v, first) < 24) v = addM(v, 12);
    setLast(v);
    setErr('');
  };
  const count = diffM(first, last) + 1;
  const left = last < thisMonth() ? 0 : diffM(first > thisMonth() ? first : thisMonth(), last) + 1;
  const table = KIND_TABLE[kind];
  // Ödeme şekli: kart (kart ödemesine dahil) / nakit / henüz ödenmedi (sadece harcama)
  const initialMethod = item
    ? (onCardItem(item, table) ? 'card' : kind === 'expense' && !isPaid(item, bm(item.date)) ? 'unpaid' : 'cash')
    : kind === 'fixed' || src.on_card === false ? 'cash' : 'card';
  let method = methodPick || initialMethod;
  if (method === 'unpaid' && kind !== 'expense') method = 'cash';
  const showMethod = !shared || payer === uid;
  // Ortak yarı yarıya harcamada payın ne zaman ödeneceği: hesaplaşma günü (sonraki ayın 5'i) ya da harcama günü (doğrudan)
  const showPay = kind === 'expense' && shared && split !== 'payer' && !!partnerId;
  const debtor = payer === uid ? partnerId : uid;
  const sentKey = `${paidKey(mk(date), debtor)}:sent`;
  const cut = cutDayOf(members, payer);
  const payDay = settleDay(date, cut);
  const initialPay = item
    ? (item.pay_date ? (item.pay_date === item.date ? 'now' : 'settle') : (item.paid_months || []).includes(sentKey) ? 'now' : 'legacy')
    : payer === uid && method !== 'card' ? 'now' : 'settle';
  const payMode = payPick || initialPay;

  async function save() {
    if (busy) return;
    // iPhone'da bazı girişler state'e geç düşebiliyor; son hali ekrandan oku
    const el = formRef.current;
    const nm = (el?.querySelector('[data-name]')?.value ?? name).trim();
    const amt = parseAmount(el?.querySelector('[data-amount]')?.value ?? '') || amount;
    if (!nm) return setErr('Ne aldığını yaz');
    if (!(amt > 0)) return setErr(kind === 'installment' ? 'Aylık taksit tutarını yaz' : 'Tutarı yaz');
    if (kind === 'installment' && count < 1) return setErr('Son taksit, ilk taksitten önce olamaz');
    setErr('');
    setBusy(true);
    // Eksi tutarlı düzeltmeler (bakiye eşitleme) düzenlenirken işaret korunur
    const amount_ = item && Number(item.amount ?? item.monthly_amount) < 0 ? -amt : amt;
    const row = { name: nm, shared, split: shared ? split : 'half', payer_id: shared ? payer : uid, category };
    if (kind === 'expense') Object.assign(row, { amount: amount_, date });
    if (kind === 'fixed') Object.assign(row, { amount: amount_ });
    if (kind === 'installment') Object.assign(row, { monthly_amount: amount_, first_month: `${first}-01`, last_month: `${last}-01` });
    row.on_card = showMethod && method === 'card';
    if (kind === 'expense' && !item) row.paid_months = showMethod && method === 'cash' ? [paidKey(mk(date), uid)] : [];
    if (kind === 'expense' && !showPay) row.pay_date = null;
    if (showPay && payMode !== 'legacy') {
      row.pay_date = payMode === 'settle' ? payDay : date;
      // Doğrudan ödenen payı "gönderildi" işaretle; hesaplaşmaya alınırsa işaret kalkar (hesaplaşmada kapandıysa dokunma)
      const k = paidKey(mk(date), debtor);
      const p = row.paid_months || item?.paid_months || [];
      if (!p.includes(`${k}:settled`)) {
        const rest = p.filter(x => x !== k && x !== `${k}:sent`);
        row.paid_months = payMode === 'now' ? [...rest, k, `${k}:sent`] : rest;
      }
    }
    const ok = item ? await actions.patch(table, item.id, row) : await actions.add(table, row);
    if (ok !== false) {
      if (onSaved) await onSaved();
      onClose();
    }
    setBusy(false);
  }

  async function remove() {
    if (!confirm(`"${item.name}" silinsin mi?${item.shared ? '\n\nOrtak kayıt; ikinizin ekranından da kalkar.' : ''}`)) return;
    if (await actions.del(table, item.id) !== false) onClose();
  }

  const titles = { expense: 'Harcama', installment: 'Taksit', fixed: 'Aylık Ödeme' };
  return html`
    <${Sheet} title=${(item ? '' : 'Yeni ') + titles[kind]} onClose=${onClose}
      right=${html`<button class="link strong" disabled=${busy} onClick=${save}>Kaydet</button>`}>
      ${err && html`<p class="error">${err}</p>`}
      ${!item && html`<${Seg} value=${kind} onChange=${setKind}
        options=${[['expense', 'Peşin'], ['installment', 'Taksitli'], ['fixed', 'Her ay']]} />`}
      <div class="card form" ref=${formRef}>
        <label class="field"><input data-name placeholder=${kind === 'fixed' ? 'Ne için? (ör. Kira)' : 'Ne aldın?'} value=${name}
          onInput=${e => { setName(e.target.value); setErr(''); }} onChange=${e => setName(e.target.value)} /></label>
        <label class="field"><span>${kind === 'installment' ? 'Aylık taksit' : 'Tutar'}</span><${MoneyInput} value=${amount} onInput=${v => { setAmount(v); setErr(''); }} /></label>
        <label class="field"><span>Kategori</span><select value=${category} onChange=${e => setCategory(e.target.value)}>${CATS.map(c => html`<option value=${c}>${c}</option>`)}</select></label>
        ${kind === 'expense' && html`
          <label class="field"><span>Harcama tarihi<small>Alışverişi yaptığın gün. Hangi aya yazılacağını bu belirler.</small></span><input type="date" value=${date} onInput=${e => setDate(e.target.value || date)} onChange=${e => setDate(e.target.value || date)} /></label>`}
        ${kind === 'installment' && html`
          <label class="field"><span>İlk taksit</span><input type="month" value=${first} onInput=${e => setFirst(e.target.value || first)} onChange=${e => setFirst(e.target.value || first)} /></label>
          <label class="field"><span>Son taksit</span><input type="month" value=${last} onInput=${pickLast} onChange=${pickLast} /></label>`}
      </div>
      ${showMethod && html`
        <div class="field col method">
          <span>${kind === 'expense' ? 'Parayı şimdi ödediniz mi?' : 'Nasıl ödeniyor?'}</span>
          ${kind === 'expense' && html`
            <${Seg} value=${method === 'unpaid' ? 'no' : 'yes'}
              onChange=${v => { setMethod(v === 'no' ? 'unpaid' : (method === 'unpaid' ? 'cash' : method)); setErr(''); }}
              options=${[['yes', 'Evet, ödedim'], ['no', 'Henüz değil']]} />`}
          ${method !== 'unpaid' && html`
            <${Seg} value=${method} onChange=${v => { setMethod(v); setErr(''); }}
              options=${[['card', '💳 Kredi kartıyla'], ['cash', kind === 'expense' ? '💵 Nakit / havale' : '💵 Nakit / havale']]} />`}
          <small class="muted">${{
            card: 'Bakiyenden hemen düşer. Ay başında kart ödemesini girince kart ödemesinin içine geçer ve otomatik ödendi olur.',
            cash: kind === 'expense' ? 'Bakiyenden hemen düşer ve ödendi olarak işaretlenir.' : 'Her ay bakiyenden düşer; ödediğinde tikini sen atarsın.',
            unpaid: 'Bakiyenden düşer ama "henüz ödenmedi" olarak kalır. Ödediğinde tikle.',
          }[method]}</small>
        </div>`}
      ${kind === 'installment' && html`
        <p class="hint">${count < 1 ? 'Son taksit, ilk taksitten önce olamaz.'
          : `${count} taksit · toplam ${tl(amount * count)}${left !== count ? ` · bu ay dahil ${left} kaldı` : ''}`}</p>`}

      <div class="card form">
        ${partnerId && html`
          <div class="field col">
            <span>Harcama kimin?</span>
            <${Seg} value=${whose} onChange=${setWhose} options=${[['me', 'Benim'], ['half', 'Ortak · yarı yarıya'], ['partner', nameOf(partnerId)]]} />
          </div>
          <div class="field col">
            <span>Kimin kartıyla / hesabından ödendi?</span>
            <${Seg} value=${payer} onChange=${setPayer} options=${[[uid, 'Benim'], [partnerId, nameOf(partnerId)]]} />
            <small class="muted">${whose === 'half' ? `İkinizin ekranında görünür; ${payer === uid ? `${nameOf(partnerId)} yarısını sana` : `sen yarısını ${nameOf(payer)}'a`} öder.`
              : whose === 'me' && payer !== uid ? `Senin harcaman: tamamı senin bütçene yazılır, parayı hesaplaşmada ${nameOf(payer)}'a gönderirsin.`
              : whose === 'partner' && payer === uid ? `${nameOf(partnerId)} harcaması: tamamını hesaplaşmada sana öder.`
              : whose === 'partner' ? `${nameOf(partnerId)} kendi harcaması; senin bütçene yazılmaz.` : 'Sadece senin harcaman.'}</small>
          </div>`}
        ${showPay && html`
          <div class="field col">
            <span>${payer === uid ? 'Eşinin payı ne zaman ödenecek?' : 'Payını ne zaman ödeyeceksin?'}</span>
            <${Seg} value=${payMode === 'legacy' ? '' : payMode} onChange=${v => { setPayPick(v); setErr(''); }}
              options=${[['settle', `Hesaplaşmada · ${fmtDate(payDay)}`], ['now', 'Harcama günü']]} />
            <small class="muted">${{
              settle: `Ödeme tarihi ${fmtDate(payDay)}: ${monthName(mk(payDay))} hesaplaşmasına girer, o ayın nakdinden düşer.${cut ? ` Kartın hesap kesim günü ${cut}; ${cut}'inden sonraki harcamalar bir sonraki ekstreye girer.` : ' Kartın hesap kesim günü girilmemiş (Ben > Ayarlar > Kredi kartı).'}`,
              now: 'Pay aynı gün gönderilir: hesaplaşmaya girmez, harcama ayının nakdinden düşer.',
              legacy: `Şu an ${monthName(bm(date))} hesaplaşmasında. Değiştirmek için birini seç.`,
            }[payMode]}</small>
          </div>`}
      </div>
      ${item && (item.owner_id === uid || item.shared) && html`<button class="danger" onClick=${remove}>🗑️ ${{ expense: 'Harcamayı', installment: 'Taksiti', fixed: 'Aylık ödemeyi' }[kind]} sil</button>`}
    <//>`;
}

// ---------- Bu Ay ----------

/** Bir kaydın o ay için ödendi tikini açar/kapatır (eşin kartındaki ortak harcamada tik = payımı gönderdim) */
function makeToggle(ctx, m) {
  const { uid, actions } = ctx;
  return (table, it) => {
    const p = it.paid_months || [];
    // Harcama tikleri takvim ayıyla tutulur (eşe borç anahtarıyla aynı); bütçe ayı farklı olsa da isPaid ikisini de tanır
    // Kendi kartımla ödenen harcama ekstre ayıyla tiklenir (kart ödemesiyle aynı anahtar)
    const ownCard = table === 'expenses' && it.date && it.on_card === true && it.payer_id === uid;
    const key = paidKey(table === 'expenses' && it.date ? (ownCard ? cardMonthOf(it) : mk(it.date)) : m, uid);
    const was = isPaid(it, m);
    if (was && (it.paid_months || []).includes(`${key}:settled`)) {
      alert('Bu ödeme hesaplaşmada gönderildi, işareti kaldırılamaz.');
      return;
    }
    // Eşin kartından ödenen ortak harcamada tik = payımı ona gönderdim (ayın 5'ine girmez)
    if (!was && table === 'expenses' && owesPayer(it) && it.payer_id !== uid) {
      const payerName = ctx.names[it.payer_id] || 'eşin';
      if (!confirm(`"${it.name}" harcamasında payın ${tl(debtOf(it, Number(it.amount)))}. Kartı ödeyen: ${payerName}.\n\nBu parayı gönderdin mi?\n\nTamam: gönderdim, hesaplaşmaya eklenmez.\nVazgeç: tiklenmez, hesaplaşmada kalır.`)) return;
    }
    if (!was) celebrate(pick(['Ödendi!', 'Bir tane daha bitti!', 'Aferin bize!', 'Tıkır tıkır!']));
    const partnerPaid = table === 'expenses' && owesPayer(it) && it.payer_id !== uid;
    const sentToPartner = !was && partnerPaid;
    actions.patch(table, it.id, {
      paid_months: was
        ? p.filter(x => ![key, paidKey(m, uid), m, `${key}:settled`, `${key}:sent`,
          ...(table === 'expenses' && it.date ? [paidKey(mk(it.date), uid), paidKey(bm(it.date), uid), ...(ownCard ? [paidKey(cardMonthOf(it), uid)] : [])] : [])].includes(x))
        : [...p, key, ...(sentToPartner ? [`${key}:sent`] : [])],
      // Gönderdim: ödeme günü harcama günü olur; geri alınırsa hesaplaşma gününe döner
      ...(partnerPaid ? { pay_date: was ? settleDay(it.date, cutDayOf(ctx.members, it.payer_id)) : it.date } : {}),
    });
  };
}

function MonthScreen({ ctx }) {
  const { rows, uid, actions, fin } = ctx;
  const [m, setM] = useState(thisMonth());
  // Bütçe ayı değişince (maaş yattı, gün döndü) ekran da yeni aya geçer; elle başka aya bakılıyorsa o da bu aya döner
  const cur = thisMonth();
  const seen = useRef(cur);
  useEffect(() => { if (seen.current !== cur) { seen.current = cur; setM(cur); } }, [cur]);
  const [form, setForm] = useState(null);


  const card = cardFor(rows, uid, m);
  const cardAmt = card ? Number(card.amount) || 0 : 0;
  const [cardOpen, setCardOpen] = useState(false);
  const [balOpen, setBalOpen] = useState(false);
  const [endOpen, setEndOpen] = useState(false);
  const [partOpen, setPartOpen] = useState(false);
  const [taksitOpen, setTaksitOpen] = useState(false);
  const [detail, setDetail] = useState(null);
  const [page, setPage] = useState(0);
  const touchX = useRef(null);
  const onTouchStart = e => { touchX.current = e.touches[0].clientX < EDGE_PX ? null : e.touches[0].clientX; };
  const onTouchEnd = e => {
    if (touchX.current == null) return;
    const dx = e.changedTouches[0].clientX - touchX.current;
    touchX.current = null;
    if (dx < -50) setPage(1);
    if (dx > 50) setPage(0);
  };
  // Kart harcaması: kartta bu ay yapılan tüm harcamalar (tam tutar). Nakit bakiyeden düşmez; kart ödemesiyle borçtan düşer.
  const cardSpend = sumBy(cardItems(rows, uid, m), x => x.amount);
  const [limitOpen, setLimitOpen] = useState(false);
  const cardLimit = Number(fin.card_limit) || 0;
  // Kullanılan limit: bankadan girilen tutar + bilgi tarihinden sonra girilen kart harcamaları − bilgi tarihinden sonra girilen kart ödemeleri
  const usedAt = fin.card_used_at ? String(fin.card_used_at).slice(0, 10) : null;
  const newSpend = usedAt ? sumBy(rows.expenses.filter(e => e.payer_id === uid && onCardItem(e, 'expenses') && String(e.date).slice(0, 10) > usedAt), e => Number(e.amount) || 0) : 0;
  const paidSince = usedAt ? sumBy((rows.card_payments || []).filter(c => c.owner_id === uid && c.created_at && new Date(c.created_at).toLocaleDateString('sv-SE') > usedAt), c => Number(c.amount) || 0) : 0;
  const cardUsed = (Number(fin.card_used) || 0) + newSpend - paidSince;
  const cardRemain = Math.max(0, (Number(fin.card_debt) || 0) - cardAmt);
  const inCard = card ? cardItems(rows, uid, m).length : 0;
  const cardTag = it => (it.payer_id === uid && onCardItem(it, it.monthly_amount != null ? 'installments' : it.date ? 'expenses' : 'fixed_payments')
    ? (card ? '💳 karta dahil, toplama eklenmez' : '💳 kartla') : null);

  // Bütçe ayının hesaplaşması maaş günü yapılır: maaştan sonraki 10 gün içinde bekliyorsa hatırlat,
  // yapıldıysa ay boyunca ne gönderildiğini göster (maaştan önceki günlerde bir sonraki ayınki gösterilmez)
  const settleRec = m === thisMonth() ? rows.settlements.find(x => x.month === m && (x.sent_at || x.received_at)) : null;
  const inWindow = m === thisMonth() && Date.parse(today()) - Date.parse(monthStart(m)) < 10 * 86400000;
  const settle = inWindow && !settleRec ? settlementFor(rows, ctx.members, m) : null;
  const settleDue = settle && settle.amount >= 1;
  const income = Number(fin.income) || 0;
  const carry = carryFor(rows, uid, m);
  const carryAmt = carry ? Number(carry.amount) || 0 : 0;
  const b = nakitBreakdown(rows, uid, m, income, ctx.members);
  // Devir kararı (maaştan sonra sorulur) verilene kadar geçen aydan kalan nakit bu aya geçmiş sayılır
  const prev = addM(m, -1);
  const prevLeft = !carry && prev >= '2026-10' ? Math.max(0, Math.round(nakitLeftFor(rows, uid, prev, income, ctx.members))) : 0;
  const left = b.left + prevLeft;
  // Üst karttaki hesap: gelir + geçen aydan gelen − giden = kalan (giden, aşağıdaki kırmızı kalemlerin toplamı)
  const settleGot = Math.max(0, b.settle);
  // Eksi tutarlı kayıtlar (bankadan "bakiyeme ekle" ile gelen para, bakiye eşitleme) gider değil, gelen paradır
  // Bakiye eşitleme harcama değil: üst kartta ayrı satır (artı ya da eksi); diğer eksi tutarlı kayıtlar gelen para
  const isAdj = x => /bakiye eşitleme/.test(x.it.name || '');
  const adjust = Math.round(-sumBy(b.items.expense.filter(isAdj), x => x.amt) * 100) / 100;
  const extraIn = -sumBy(b.items.expense.filter(x => x.amt < 0 && !isAdj(x)), x => x.amt);
  const spent = Math.round((income + carryAmt + prevLeft + settleGot + extraIn + adjust - left) * 100) / 100;
  // Sadece bu ayın kendi artısı (devir/geçen aydan kalan hariç)
  const net = b.left - b.carry;
  // Bankanın e-postayla bildirdiği son bakiye (sadece bu ay ekranında); fark = banka − uygulamaya göre şu an olması gereken
  const bank = m === thisMonth() && fin.bank_balance != null ? Number(fin.bank_balance) : null;
  // Maaş yatmadan önce bankada bu ayın geliri yok
  const prePay = m === thisMonth() && today() < payday(m);
  const expected = left + b.unpaid - b.pendingIn - (prePay ? income : 0);
  // Üst kart: bankadaki para (son bakiye + sonraki hareketler) ve ondan ay sonuna: ödenmemişler düşülür, gelecekler eklenir
  const bankNow = bank != null ? (bankSince(rows, fin, uid).now ?? bank) : null;
  const endLeft = bankNow != null ? Math.round((bankNow - b.unpaid + b.pendingIn + (prePay ? income : 0)) * 100) / 100 : null;

  const toggle = makeToggle(ctx, m);
  const partner = ctx.members.find(x => x.user_id !== uid);
  /** Ortak kalemde eşin o ay kendi tikini attı mı */
  const partnerTag = it => (it.shared && partner
    ? `${partner.display_name} ${isPaid(it, m, partner.user_id) ? 'ödedi ✓' : 'ödemedi'}` : null);
  const allPaid = b.out > 0 && b.unpaid < 1;
  const debtNow = sumBy(rows.installments, i => share(i, Number(i.monthly_amount), uid) * inst.remaining(i, thisMonth()));
  const say = !income ? 'Merhaba! Önce Ben → Birikimim bölümüne gelirini yazalım mı? 🥕'
    : allPaid ? 'Bu ayın bütün ödemeleri tamam, harikasınız! 🎉'
    : net >= 0 ? `Bu ay ${tl(net)} artıyor, süpersiniz! ✨`
    : left >= 0 ? `Bu ay gelirden ${tl(-net)} fazla harcandı, geçen aydan kalan kapatıyor 🙂`
    : `Eyvah, ${tl(-left)} eksideyiz 🙈`;
  const settledTag = it => ((it.paid_months || []).includes(`${paidKey(m, uid)}:settled`) ? 'hesaplaşmada gönderildi 🔒' : null);
  const subOf = (extra, it) => [extra, sharedLabel(it, ctx), partnerTag(it), settledTag(it)].filter(Boolean).join(' · ');

  return html`
    <header class="top">
      <div class="month-nav">
        <button class="icon" disabled=${m <= FIRST_MONTH} onClick=${() => setM(addM(m, -1))} aria-label="Önceki ay">‹</button>
        <h1>${monthName(m)}</h1>
        <button class="icon" onClick=${() => setM(addM(m, 1))} aria-label="Sonraki ay">›</button>
      </div>
      ${m !== thisMonth() && html`<button class="link small" onClick=${() => setM(thisMonth())}>Bu aya dön</button>`}
    </header>
    <${Buddy} face=${dailyFace(0)} say=${say} />

    ${settleDue && html`
      <button class="banner" onClick=${ctx.goSettle}>
        <span class="banner-icon">💸</span>
        <span class="grow"><b>Hesaplaşma zamanı</b><span class="sub">${ctx.names[settle.from] || 'Eşin'} → ${ctx.names[settle.to] || 'Eşin'} · ${tl(settle.amount)}</span></span>
        <span class="pill on">Gör</span>
      </button>`}
    ${settleRec && Number(settleRec.amount) >= 1 && html`
      <button class="banner" onClick=${ctx.goSettle}>
        <span class="banner-icon">✅</span>
        <span class="grow"><b>Hesaplaşma yapıldı</b><span class="sub">${ctx.names[settleRec.from_id] || 'Eşin'} → ${ctx.names[settleRec.to_id] || 'Eşin'} · ${tl(Number(settleRec.amount))} · ${new Date(settleRec.sent_at || settleRec.received_at).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' })}</span></span>
        <span class="pill">Gör</span>
      </button>`}

    <div class="carousel" onTouchStart=${onTouchStart} onTouchEnd=${onTouchEnd}>
      <div class="track" style=${`transform: translateX(${page === 0 ? 0 : -50}%)`}>
        <section class="page">
      ${bankNow != null ? html`<div class="card hero glass">
        <div class="hero-top">
          <div class="grow">
            <div class="muted">Bankadaki bakiye</div>
            <div class=${'big ' + (bankNow < 0 ? 'neg' : '')}><${CountUp} value=${bankNow} /></div>
            <div class="sub">Bankanın son mesajı ${whenShort(fin.bank_balance_at)}: ${tl(bank)}${bankNow !== bank ? ' · sonrasındaki hareketler düşüldü' : ''}</div>
          </div>
          ${income > 0 && html`<${Ring} ratio=${b.out / income} label="harcandı" />`}
        </div>
        <div class="rows">
          <${BankSinceRows} ctx=${ctx} hideNow=${true} />
          <button class="row end-row" onClick=${() => setEndOpen(!endOpen)} aria-expanded=${endOpen}>
            <span><span class=${'chev' + (endOpen ? ' open' : '')}>›</span>Ay sonunda kalan</span><b class=${endLeft < 0 ? 'neg' : 'pos'}>${tl(endLeft)}</b></button>
          ${endOpen && html`
            <div class="row sub-row"><span>Bankadaki bakiye<small class="muted"> · ${bankNow !== bank ? 'tahmini şu an' : 'son mesaj'}</small></span><b>${tl(bankNow)}</b></div>
            ${b.unpaidList.length > 0 && html`<div class="row head-row"><small class="muted">Henüz ödenmeyenler düşülür</small></div>`}
            ${b.unpaidList.map((x, k) => html`<div class="row sub-row" key=${'u' + k}><span>${x.name}</span><b class="neg">${signed(-x.amt).text}</b></div>
              ${x.card && m === thisMonth() && html`<div class="row sub-row"><button class="link small" onClick=${() => markMinPaid(ctx, m, b.cardMin)}>✓ Bankada ödenmiş görünüyorsa: Asgariyi ödedim</button></div>`}`)}
            ${b.pendingIn >= 0.01 && html`<div class="row sub-row"><span>Hesaplaşmadan gelecek</span><b class="pos">${signed(b.pendingIn).text}</b></div>`}
            ${prePay && income > 0 && html`<div class="row sub-row"><span>Maaş<small class="muted"> · henüz yatmadı</small></span><b class="pos">${signed(income).text}</b></div>`}
            ${!b.unpaidList.length && b.pendingIn < 0.01 && !prePay && html`<div class="row sub-row"><small class="muted">Ödenmemiş kalem yok; bankadaki para ay sonuna kadar kalır</small></div>`}
            <div class="row total"><span>= Ay sonunda kalan</span><b class=${endLeft < 0 ? 'neg' : 'pos'}>${tl(endLeft)}</b></div>
            ${Math.abs(endLeft - left) >= 1 && html`<div class="row sub-row"><small class="muted">Kayıtlara göre (aşağıdaki hesap) ay sonu ${tl(left)}. Aradaki ${tl(Math.abs(endLeft - left))} fark, uygulamaya girilmemiş ya da tiklenmemiş bir hareketten olabilir; "Bakiye eşitle" ile düzeltebilirsin.</small></div>`}
            <div class="row-gap"></div>
            <div class="row head-row"><small class="muted">Kayıtlara göre ayın hesabı</small></div>
          <div class="row"><span>Gelir${prePay && income > 0 ? html`<small class="muted"> · maaş günü ${new Date(payday(m)).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' })}</small>` : ''}</span><b class=${income > 0 ? 'pos' : ''}>${signed(income).text}</b></div>
          ${carryAmt !== 0 && html`<div class="row"><span>${AYLAR[Number(prev.slice(5)) - 1]} ayından devir</span><b class=${signed(carryAmt).tone}>${signed(carryAmt).text}</b></div>`}
          ${prevLeft > 0 && html`<div class="row"><span>${AYLAR[Number(prev.slice(5)) - 1]} ayından kalan</span><b class="pos">${signed(prevLeft).text}</b></div>`}
          ${settleGot > 0 && html`<div class="row"><span>Hesaplaşmadan gelen</span><b class="pos">${signed(settleGot).text}</b></div>`}
          ${extraIn >= 0.01 && html`<div class="row"><span>Gelen para</span><b class="pos">${signed(extraIn).text}</b></div>`}
          ${Math.abs(adjust) >= 0.01 && html`<div class="row"><span>Bakiye eşitleme<small class="muted"> · bankayla aynı olsun diye</small></span><b class=${signed(adjust).tone}>${signed(adjust).text}</b></div>`}
          ${spent >= 0.01 && html`<div class="row"><span>Giden<small class="muted"> · aşağıdaki kalemler</small></span><b class="neg">${signed(-spent).text}</b></div>`}
          <div class="row total"><span>= Kalan</span><b class=${left < 0 ? 'neg' : 'pos'}>${tl(left)}</b></div>`}
        </div>
      </div>` : html`      <div class="card hero glass">
        <div class="hero-top">
          <div class="grow">
            <div class="muted">Ay sonunda kalan</div>
            <div class=${'big ' + (left < 0 ? 'neg' : 'pos')}><${CountUp} value=${left} /></div>
          </div>
          ${income > 0 && html`<${Ring} ratio=${b.out / income} label="harcandı" />`}
        </div>
        ${!income && html`<div class="sub">Ben → Birikimim bölümüne aylık gelirini yaz</div>`}
        <div class="rows">
          <div class="row"><span>Gelir${prePay && income > 0 ? html`<small class="muted"> · maaş günü ${new Date(payday(m)).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' })}</small>` : ''}</span><b class=${income > 0 ? 'pos' : ''}>${signed(income).text}</b></div>
          ${carryAmt !== 0 && html`<div class="row"><span>${AYLAR[Number(prev.slice(5)) - 1]} ayından devir</span><b class=${signed(carryAmt).tone}>${signed(carryAmt).text}</b></div>`}
          ${prevLeft > 0 && html`<div class="row"><span>${AYLAR[Number(prev.slice(5)) - 1]} ayından kalan</span><b class="pos">${signed(prevLeft).text}</b></div>`}
          ${settleGot > 0 && html`<div class="row"><span>Hesaplaşmadan gelen</span><b class="pos">${signed(settleGot).text}</b></div>`}
          ${extraIn >= 0.01 && html`<div class="row"><span>Gelen para</span><b class="pos">${signed(extraIn).text}</b></div>`}
          ${Math.abs(adjust) >= 0.01 && html`<div class="row"><span>Bakiye eşitleme<small class="muted"> · bankayla aynı olsun diye</small></span><b class=${signed(adjust).tone}>${signed(adjust).text}</b></div>`}
          ${spent >= 0.01 && html`<div class="row"><span>Giden<small class="muted"> · aşağıdaki kalemler</small></span><b class="neg">${signed(-spent).text}</b></div>`}
          <div class="row total"><span>= Kalan</span><b class=${left < 0 ? 'neg' : 'pos'}>${tl(left)}</b></div>
          ${bank != null && html`<div class="row-gap"></div>
            <div class="row"><span>Son banka bakiyesi<small class="muted"> · ${whenShort(fin.bank_balance_at)}</small></span><b>${tl(bank)}</b></div>
            <${BankSinceRows} ctx=${ctx} />`}
        </div>
      </div>`}
          <${OzetGroups} ctx=${ctx} m=${m} view="nakit" />
          ${m === thisMonth() && html`<button class="item link-row" onClick=${() => setBalOpen(true)}>⚖️ Bakiye eşitle<span class="sub">Bankadaki bakiyenle aynı olsun</span></button>
          <button class="item link-row" onClick=${() => setPartOpen(true)}>💳 Kart borcunun bir kısmını öde<span class="sub">Nakitten düşer, kart limitin açılır</span></button>`}
        </section>
        <section class="page">
          <${CardPanel} ctx=${ctx} m=${m} onLimit=${() => setLimitOpen(true)} onCard=${() => setCardOpen(true)} />
          <${OzetGroups} ctx=${ctx} m=${m} view="kart" />
        </section>
      </div>
      <div class="dots page-dots">
        <i class=${page === 0 ? 'on' : ''} onClick=${() => setPage(0)}></i>
        <i class=${page === 1 ? 'on' : ''} onClick=${() => setPage(1)}></i>
      </div>
    </div>
    <div class="row pad"><button class="link small" onClick=${() => setTaksitOpen(true)}>Tüm taksitler ve bitenler ›</button></div>


    ${form && html`<${ItemForm} ctx=${ctx} ...${form} month=${m} onClose=${() => setForm(null)} />`}
    ${cardOpen && html`<${CardSheet} ctx=${ctx} month=${m} onClose=${() => setCardOpen(false)} />`}
    ${limitOpen && html`<${CardLimitSheet} ctx=${ctx} onClose=${() => setLimitOpen(false)} />`}
    ${detail && html`<${RecordDetail} ctx=${ctx} m=${m} rec=${detail} onClose=${() => setDetail(null)} onEdit=${() => { setForm({ kind: detail.kind, item: detail.it }); setDetail(null); }} />`}
    ${taksitOpen && html`<${TaksitSheet} ctx=${ctx} onAdd=${() => setForm({ kind: 'installment' })} onClose=${() => setTaksitOpen(false)} />`}
    ${partOpen && html`<${CardPartSheet} ctx=${ctx} onClose=${() => setPartOpen(false)} />`}
    ${balOpen && bankNow != null && html`<${BalanceSheet} ctx=${ctx} expected=${bankNow} bankMsg=${bank} initial=${bankNow} onClose=${() => setBalOpen(false)} />`}
    ${balOpen && bankNow == null && html`<${BalanceSheet} ctx=${ctx} expected=${expected} note=${prePay ? 'geçen aydan kalan − bu ay ödenenler; maaş henüz yatmadı' : prevLeft ? 'gelir + geçen aydan kalan − bu ay ödenenler' : 'gelir − bu ay ödenenler'} initial=${bank ?? undefined} onClose=${() => setBalOpen(false)} />`}`;
}

// ---------- Bakiye eşitleme ----------

/** Bankadaki gerçek bakiyeyi girince farkı tek bir "Diğer" harcamasıyla kapatır */
function BalanceSheet({ ctx, expected, note, initial, bankMsg, onClose }) {
  const { uid, actions } = ctx;
  const [real, setReal] = useState(initial ?? 0);
  const [touched, setTouched] = useState(initial != null);
  const [busy, setBusy] = useState(false);
  const diff = Math.round((expected - real) * 100) / 100;

  async function save() {
    if (!touched || busy || !diff) return;
    setBusy(true);
    const ok = await actions.add('expenses', {
      name: 'Diğer (bakiye eşitleme)', amount: diff, date: budgetDay(), shared: false, split: 'half',
      payer_id: uid, paid_months: [paidKey(thisMonth(), uid)],
    });
    if (ok !== false) { celebrate('Bakiye eşitlendi!'); onClose(); }
    setBusy(false);
  }

  return html`
    <${Sheet} title="⚖️ Bakiye eşitle" onClose=${onClose}>
      <div class="card rows">
        ${bankMsg != null ? html`
          <div class="row"><span>Bankanın son mesajındaki bakiye<small class="muted"> · ${whenShort(ctx.fin.bank_balance_at)}</small></span><b>${tl(bankMsg)}</b></div>
          <${BankSinceRows} ctx=${ctx} hideNow=${true} />
          <div class="row"><span><b>Şu an olması gereken</b></span><b>${tl(expected)}</b></div>`
        : html`<div class="row"><span>Uygulamaya göre hesabında olması gereken<small class="muted"> (${note})</small></span><b>${tl(expected)}</b></div>`}
      </div>
      <div class="card form">
        <label class="field"><span>Bankadaki gerçek bakiye</span><${MoneyInput} value=${real} onInput=${v => { setReal(v); setTouched(true); }} /></label>
      </div>
      ${touched && html`
        <div class="card hero center-text">
          ${!diff ? html`<div class="big">🎉</div><div class="muted">Zaten eşit, eklenecek bir şey yok</div>`
            : diff > 0 ? html`<div class="muted">Takip edilmemiş harcama</div><div class="big neg">${tl(diff)}</div>
                <div class="sub">"Diğer (bakiye eşitleme)" adıyla ödenmiş harcama olarak eklenecek</div>`
            : html`<div class="muted">Bankada beklenenden fazla para var</div><div class="big pos">${tl(-diff)}</div>
                <div class="sub">Eksi tutarlı bir düzeltme olarak eklenecek; kalan paran artacak</div>`}
          ${!!diff && html`<button class="primary" disabled=${busy} onClick=${save}>Eşitle</button>`}
        </div>`}
      <p class="hint">Sadece sen görürsün. Yanlış eklersen Harcamalar'dan dokunup silebilirsin.</p>
    <//>`;
}

// ---------- Kart limiti ----------

/** Bankanın uygulamasındaki limit bilgisi: limit ve kullanılan tutar. Ayda bir (ör. 5'inde) girmek yeterli. */
function CardLimitSheet({ ctx, onClose }) {
  const { fin, saveFin, rows, uid } = ctx;
  const [limit, setLimit] = useState(Number(fin.card_limit) || 0);
  // Bankadaki kullanılabilir limit yazılır; kullanılan = limit − kullanılabilir (bugünün bilgisi)
  const [avail, setAvail] = useState(Math.max(0, (Number(fin.card_limit) || 0) - cardUsedNowFor(fin, rows, uid)));
  const [debt, setDebt] = useState(Number(fin.card_debt) || 0);
  const [at, setAt] = useState(today());
  const [busy, setBusy] = useState(false);
  const used = Math.max(0, limit - avail);
  async function save() {
    if (busy || !(limit > 0)) return;
    setBusy(true);
    await saveFin({ ...fin, card_limit: limit, card_used: used, card_debt: debt, card_used_at: at });
    onClose();
  }
  return html`
    <${Sheet} title="💳 Kart bilgileri" onClose=${onClose}
      right=${html`<button class="link strong" disabled=${busy || !(limit > 0)} onClick=${save}>Kaydet</button>`}>
      <div class="card form">
        <label class="field"><span>Kart limiti</span><${MoneyInput} value=${limit} onInput=${setLimit} /></label>
        <label class="field"><span>Kullanılabilir limit<small>Bankada şu an görünen</small></span><${MoneyInput} value=${avail} onInput=${v => { setAvail(v); setAt(today()); }} /></label>
        <label class="field"><span>Borcun tamamı<small>Bu ayki kart borcu</small></span><${MoneyInput} value=${debt} onInput=${setDebt} /></label>
        <label class="field"><span>Bu bilgi tarihi</span><input type="date" value=${at} onInput=${e => setAt(e.target.value || at)} onChange=${e => setAt(e.target.value || at)} /></label>
      </div>
      <div class="card rows">
        <div class="row"><span>Kullanılan limit</span><b class="warn">${tl(used)}</b></div>
        <div class="row"><span>Kullanılabilir limit</span><b class="pos">${tl(Math.min(avail, limit))}</b></div>
      </div>
      <p class="hint">Bankadaki kullanılabilir limiti yazman yeterli; kullanılanı uygulama hesaplar. Bu tarihten sonra girdiğin kart harcamaları limitten otomatik düşer. Sadece sen görürsün.</p>
    <//>`;
}

// ---------- Kredi kartı ödemesi ----------

/** O ayın kart ödemesini kaydeder; ödeme varsa o ay kartımdan ödenen her şey (taksit, her ay, harcama) ödenmiş olur.
 *  Kullanılabilir limit ve kalan borç bu ödemeye göre kendiliğinden güncellenir. */
async function saveCardPayment(ctx, month, paid) {
  const { rows, uid, actions } = ctx;
  const card = cardFor(rows, uid, month);
  const row = { amount: paid, includes_installments: true };
  const ok = card ? await actions.patch('card_payments', card.id, row)
    : await actions.add('card_payments', { ...row, month, owner_id: uid });
  if (ok !== false && paid > 0) {
    const key = paidKey(month, uid);
    // Aylık ödemeler kartta görülünce (banka SMS'i eşleşince) ödendi olur; kart ödemesi onları işaretlemez
    for (const { it, table } of cardItems(rows, uid, month).filter(c => c.table !== 'fixed_payments')) {
      const key = table === 'expenses' ? paidKey(cardMonthOf(it), uid) : paidKey(month, uid);
      if (!(it.paid_months || []).includes(key)) await actions.patch(table, it.id, { paid_months: [...(it.paid_months || []), key] });
    }
    if (!card) celebrate('Kart ödemesi girildi!');
  }
  return ok;
}

/** Kart borcuna ödeme (ay içinde ara ödeme ya da bankadan gelen ödeme SMS'i): o ayın kart ödemesine eklenir,
 *  nakitten düşer ve kullanılan limit ödenen kadar azalır. rebase=false: limit bankanın SMS'inden zaten güncellendi. */
/** Ayın kart ödemesini verilen tutara getirir. Fark kullanılabilir limite yansır: eski tutar ister limit güncellemesinden
 *  önce (bankanın limitinde) ister sonra (uygulamanın hesabında) sayılmış olsun, şu anki kullanılan = şimdiki + eski − yeni.
 *  Limit tarihi bugüne çekilir; böylece bu ödeme bir daha düşülmez. */
async function setCardPayment(ctx, month, next) {
  const { rows, uid, fin, saveFin } = ctx;
  const prev = Number(cardFor(rows, uid, month)?.amount) || 0;
  const usedNow = cardUsedNowFor(fin, rows, uid);
  const ok = await saveCardPayment(ctx, month, next);
  if (ok !== false && Number(fin.card_limit) > 0 && Math.abs(next - prev) >= 0.01) {
    await saveFin({ ...fin, card_used: Math.max(0, Math.round((usedNow + prev - next) * 100) / 100), card_used_at: today() });
  }
  return ok;
}

/** "Asgariyi ödedim": banka ödemeyi zaten gördüğü için sadece ayın kart ödemesi asgariye getirilir, limit değişmez */
async function markMinPaid(ctx, month, min) {
  if (!confirm(`Bankada asgari ödenmiş görünüyorsa bu ayın kart ödemesi ${tl(min)} olarak kaydedilir.\n\nKullanılabilir limit değişmez; farklıysa "Kart bilgilerini güncelle"den bankadaki limiti yaz.`)) return;
  if (await saveCardPayment(ctx, month, min) !== false) celebrate('Asgari ödendi ✓');
}

async function payCard(ctx, amount, month = thisMonth(), rebase = true) {
  const { rows, uid, fin, saveFin } = ctx;
  const prev = Number(cardFor(rows, uid, month)?.amount) || 0;
  if (await saveCardPayment(ctx, month, prev + amount) === false) return false;
  if (rebase && Number(fin.card_limit) > 0) {
    await saveFin({ ...fin, card_used: Math.max(0, cardUsedNowFor(fin, rows, uid) - amount), card_used_at: today(), card_debt: fin.card_debt });
  }
  try { localStorage.setItem('tf-cardpay-manual', JSON.stringify({ day: today(), amount })); } catch { /* yok say */ }
  return true;
}

function CardPartSheet({ ctx, onClose }) {
  const { rows, uid, fin } = ctx;
  const m = thisMonth();
  const paidNow = Number(cardFor(rows, uid, m)?.amount) || 0;
  const debtLeft = Math.max(0, (Number(fin.card_debt) || 0) - paidNow);
  const limit = Number(fin.card_limit) || 0;
  const avail = Math.max(0, limit - cardUsedNowFor(fin, rows, uid));
  const [amount, setAmount] = useState(0);
  const [busy, setBusy] = useState(false);
  async function save() {
    if (busy || !(amount > 0)) return;
    setBusy(true);
    if (await payCard(ctx, amount, m) !== false) { celebrate('Kart borcu azaldı!'); onClose(); }
    setBusy(false);
  }
  return html`
    <${Sheet} title="💳 Kart borcunun bir kısmını öde" onClose=${onClose}
      right=${html`<button class="link strong" disabled=${busy || !(amount > 0)} onClick=${save}>Kaydet</button>`}>
      <div class="card form">
        <label class="field"><span>Ödediğin tutar<small>Bankadan karta yaptığın ödeme</small></span><${MoneyInput} value=${amount} onInput=${setAmount} /></label>
      </div>
      <div class="card rows">
        <div class="row"><span>Kalan kart borcu</span><b class="warn">${tl(debtLeft)}${amount > 0 ? html` → ${tl(Math.max(0, debtLeft - amount))}` : ''}</b></div>
        ${limit > 0 && html`<div class="row"><span>Kullanılabilir limit</span><b class="pos">${tl(avail)}${amount > 0 ? html` → ${tl(Math.min(limit, avail + amount))}` : ''}</b></div>`}
        <div class="row"><span>Bu ayın kart ödemesi</span><b>${tl(paidNow)}${amount > 0 ? html` → ${tl(paidNow + amount)}` : ''}</b></div>
      </div>
      <p class="hint">Tutar ${monthName(m)} nakdinden düşer ve kart ödemesine eklenir; limitin hemen açılır. Bankadan bu ödemenin SMS'i gelirse uygulama sorar, o zaman "Yok say" demen yeterli.</p>
    <//>`;
}

function CardSheet({ ctx, month, prompt, onClose }) {
  const { rows, uid, actions } = ctx;
  const card = cardFor(rows, uid, month);
  const [amount, setAmount] = useState(Number(card?.amount || 0));
  const included = cardItems(rows, uid, month);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(value) {
    if (busy) return;
    if (value == null && !(amount > 0)) return setErr('Ödediğin tutarı yaz (ödeme yoksa aşağıdan seç)');
    setBusy(true);
    const ok = await setCardPayment(ctx, month, Number(value ?? amount) || 0);
    if (ok !== false) onClose();
    setBusy(false);
  }
  async function remove() {
    if (!confirm('Bu ayın kart ödemesi silinsin mi?')) return;
    await actions.del('card_payments', card.id);
    onClose();
  }

  return html`
    <${Sheet} title="💳 Kart ödemesi" onClose=${onClose}
      right=${html`<button class="link strong" disabled=${busy} onClick=${() => save()}>Kaydet</button>`}>
      ${prompt && html`<p class="lead">Yeni ay başladı! Bu ay kredi kartına ne kadar ödedin?</p>`}
      ${err && html`<p class="error">${err}</p>`}
      <div class="card form">
        <label class="field"><span>Bu ay ödediğin</span><${MoneyInput} value=${amount} onInput=${v => { setAmount(v); setErr(''); }} /></label>
      </div>
      <p class="hint">Bu tutar bu ayın nakit bakiyesinden düşer.</p>
      <${Group} title="Bu ay tiklenecek kartlı kayıtlar" total=${sumBy(included, x => x.amount)}>
        ${included.map(({ it, kind, amount: a }) => html`<div class="row pad" key=${it.id}><span>${it.name}<small class="muted"> · ${kind}${it.shared ? ' · ortak, yarısı eşinden gelir' : ''}</small></span>
          <b>${tl(a)}</b></div>`)}
        ${!included.length && html`<${Empty}>Bu ay kartla ödenen kayıt yok<//>`}
      <//>
      ${!card && html`<button class="primary ghost" disabled=${busy} onClick=${() => save(0)}>Bu ay kart ödemem yok</button>`}
      ${prompt && !card && html`<button class="link small" onClick=${onClose}>Sonra gireceğim</button>`}
      ${card && html`<button class="danger" onClick=${remove}>Sil</button>`}
    <//>`;
}

// ---------- Hesaplaşma (ayın 5'i) ----------

const LOG_LABEL = { sent: 'Gönderdim', unsent: '"Gönderdim" işaretini kaldırdı', received: 'Parayı aldım', unreceived: '"Aldım" işaretini kaldırdı' };

/** Hesaplaşmaya "Gönderdim" / "Parayı aldım" işaretini koyar ya da kaldırır; her adım log'a yazılır.
 *  İşaret konunca o ayın ortak kalemlerinde borçlu "ödedi" olur. Banka hareketinden eşleştirmede de kullanılır. */
async function settleMark(ctx, m, kind, on) {
  const { rows, members, names, uid, actions } = ctx;
  const s = settlementFor(rows, members, m);
  if (!s) return false;
  const rec = rows.settlements.find(x => x.month === m);
  const now = new Date().toISOString();
  const entry = { at: now, by: uid, action: on ? kind : `un${kind}`, amount: s.amount };
  const patch = kind === 'sent'
    ? { sent_at: on ? now : null, sent_by: on ? uid : null }
    : { received_at: on ? now : null, received_by: on ? uid : null };
  const base = { amount: s.amount, from_id: s.from, to_id: s.to };
  const ok = rec
    ? await actions.patch('settlements', rec.id, { ...base, ...patch, log: [...(rec.log || []), entry] })
    : await actions.add('settlements', { month: m, ...base, ...patch, log: [entry] });
  if (ok !== false && on) {
    for (const l of s.lines) {
      const debtor = l.payer === s.A ? s.B : s.A;
      const it = rows[l.table].find(x => x.id === l.id);
      const key = paidKey(l.table === 'expenses' && it?.date ? mk(it.date) : m, debtor);
      const p = it?.paid_months || [];
      if (it && !p.includes(`${key}:settled`)) {
        await actions.patch(l.table, l.id, { paid_months: [...p.filter(x => x !== key), key, `${key}:settled`] });
      }
    }
    celebrate(kind === 'sent' ? 'Gönderildi!' : 'Hesaplar kapandı!');
    const me = names[uid] || 'Eşin';
    api.notify({
      type: 'settle',
      title: '💸 Hesaplaşma',
      body: kind === 'sent' ? `${me}: ${monthName(m)} için ${tl(s.amount)} gönderdim` : `${me}: ${tl(s.amount)} geldi, aldım ✓`,
    }).catch(() => {});
  }
  return ok;
}

function SettleView({ ctx }) {
  const { rows, members, names, uid, actions } = ctx;
  const [m, setM] = useState(() => defaultSettleMonth(rows));
  const [review, setReview] = useState(false);
  const s = settlementFor(rows, members, m);
  const rec = rows.settlements.find(x => x.month === m);
  const who = id => (id === uid ? 'Sen' : names[id] || 'Eşin');
  const when = t => new Date(t).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  /** Gönderdim / Aldım işaretini koyar ya da kaldırır */
  async function mark(kind, on) {
    const question = {
      sent: `${who(s.to)} kişisine ${tl(s.amount)} gönderdin mi?`,
      received: `${who(s.from)} kişisinden ${tl(s.amount)} aldın mı?`,
    }[kind];
    if (!confirm(on ? question : 'İşaret kaldırılsın mı?')) return;
    await settleMark(ctx, m, kind, on);
  }

  const status = (label, at, by) => html`
    <div class="row"><span>${label}</span>
      ${at ? html`<b class="pos">✓ ${when(at)}${by ? ` · ${who(by)}` : ''}</b>` : html`<b class="warn">Bekliyor</b>`}</div>`;

  return html`
    <div class="group" id="settle">
      <div class="group-head"><span>💸 Hesaplaşma · ayın 5'i</span></div>
      <div class="card hero center-text">
        <div class="month-nav small">
          <button class="icon" disabled=${m <= FIRST_MONTH} onClick=${() => setM(addM(m, -1))} aria-label="Önceki ay">‹</button>
          <h2>${monthName(m)}</h2>
          <button class="icon" onClick=${() => setM(addM(m, 1))} aria-label="Sonraki ay">›</button>
        </div>
        <div class="sub">Ödeme günü: 5 ${AYLAR[Number(m.slice(5, 7)) - 1]} · ${monthName(m)} nakit bakiyesinden düşer</div>
        ${!s ? html`<${Empty}>Eşin aileye katılınca burada hesaplanır<//>`
          : s.amount < 1 ? html`<div class="big">🎉</div><div class="muted">Bu ay kimsenin kimseye borcu yok</div>`
          : html`
            <div class="transfer"><span>${who(s.from)}</span><span class="arrow">→</span><span>${who(s.to)}</span></div>
            <div class=${'big ' + (rec?.received_at ? 'muted' : 'pos')}>${tl(s.amount)}</div>
            <div class="rows">
              <div class="row"><span>${who(s.B)} → ${who(s.A)}</span><b>${tl(s.owe[s.B])}</b></div>
              <div class="row"><span>${who(s.A)} → ${who(s.B)}</span><b>${tl(s.owe[s.A])}</b></div>
              <div class="row"><span>Mahsuplaşınca</span><b>${tl(s.amount)}</b></div>
              ${status('Gönderildi', rec?.sent_at, rec?.sent_by)}
              ${status('Alındı', rec?.received_at, rec?.received_by)}
            </div>
            ${rec && Number(rec.amount) !== s.amount && html`<p class="error">İşaretlendikten sonra tutar değişti: ${tl(rec.amount)} → ${tl(s.amount)}</p>`}
            <button class="primary" onClick=${() => setReview(true)}>Kalem kalem kontrol et</button>`}
      </div>
    </div>
    ${s && html`
      ${rec?.log?.length > 0 && html`
        <${FoldGroup} id="settle-log" title="Kayıt geçmişi" count=${rec.log.length}>
          ${[...rec.log].reverse().map((e, k) => html`
            <div class="item" key=${k}>
              <div class="grow"><div class="title">${who(e.by)}: ${LOG_LABEL[e.action] || e.action}</div>
                <div class="sub">${when(e.at)}</div></div>
              <div class="amt">${tl(e.amount)}</div>
            </div>`)}
        <//>`}`}
    <p class="hint">Sadece "Ortak alım · yarı yarıya" kalemler hesaba girer; karşılıklı borçlar birbirinden düşülür. Gönderdim/Aldım işaretleri bütçeni etkilemez, sadece takip için kaydedilir.</p>
    ${review && s && html`<${SettleSummary} ctx=${ctx} s=${s} rec=${rec} month=${m} who=${who} uid=${uid}
      onMark=${async (kind, on) => { await mark(kind, on); }} onClose=${() => setReview(false)} />`}`;
}

/** Gönderimden önce kontrol: her yöndeki borç kalem kalem, ara toplamlar ve net tutar */
function SettleSummary({ ctx, s, rec, month, who, uid, onMark, onClose }) {
  const [detail, setDetail] = useState(null);
  const [form, setForm] = useState(null);
  const KIND_OF = { expenses: 'expense', installments: 'installment', fixed_payments: 'fixed' };
  /** Kaleme dokununca kaydın detayı (harcamada tik ayı harcama ayıdır) */
  const open = (table, id, amount) => {
    const it = (ctx.rows[table] || []).find(x => x.id === id);
    if (it) setDetail({ rec: { it, table, kind: KIND_OF[table], amt: amount }, m: table === 'expenses' ? bm(it.date) : month });
  };
  const side = (debtor, creditor) => {
    const lines = s.lines.filter(l => l.payer === creditor);
    return html`
      <div class="group">
        <div class="group-head"><span>${who(debtor)} → ${who(creditor)}</span><span>${tl(s.owe[debtor])}</span></div>
        <div class="card">
          ${lines.map(l => html`
            <div class="item tappable" key=${l.id} onClick=${() => open(l.table, l.id, l.amount)}>
              <div class="grow"><div class="title">${l.name} <span class="chev-r">›</span></div>
                <div class="sub">${l.kind} · ${l.when} · ${creditor === uid ? 'sen ödedin' : `${who(creditor)} ödedi`} · toplam ${tl(l.amount)}</div></div>
              <div class="amt"><b>${tl(l.debt)}</b><div class="sub">${l.full ? 'tamamı' : 'yarısı'}</div></div>
            </div>`)}
          ${!lines.length && html`<${Empty}>Bu yönde borç yok<//>`}
          <div class="row pad total-row"><span>Ara toplam</span><b>${tl(s.owe[debtor])}</b></div>
        </div>
      </div>`;
  };

  return html`
    <${Sheet} full title=${`💸 ${monthName(month)} özeti`} onClose=${onClose}
      right=${html`<span class="spacer"></span>`}>
      <p class="hint">${monthName(month)} ayının "yarı yarıya" ortak kalemleri. Kartı kim ödediyse diğeri yarısını borçlanır.</p>
      ${side(s.B, s.A)}
      ${side(s.A, s.B)}
      ${s.sentDirect.length > 0 && html`
        <div class="group">
          <div class="group-head"><span>Ay içinde gönderilenler (hesaba girmedi)</span></div>
          <div class="card">
            ${s.sentDirect.map(l => html`
              <div class="item tappable" key=${l.id} onClick=${() => open('expenses', l.id, l.amount)}>
                <div class="grow"><div class="title done">${l.name} <span class="chev-r">›</span></div>
                  <div class="sub">Harcama · ${l.when} · ${l.payer === uid ? 'sen ödedin' : `${who(l.payer)} ödedi`} · payı ay içinde gönderildi ✓</div></div>
                <div class="amt muted">${tl(l.debt)}</div>
              </div>`)}
          </div>
        </div>`}
      <div class="card hero center-text">
        <div class="rows">
          <div class="row"><span>${who(s.B)} → ${who(s.A)}</span><b>${tl(s.owe[s.B])}</b></div>
          <div class="row"><span>${who(s.A)} → ${who(s.B)}</span><b>− ${tl(s.owe[s.A])}</b></div>
        </div>
        <div class="muted">Mahsuplaşınca gönderilecek</div>
        <div class="transfer"><span>${who(s.from)}</span><span class="arrow">→</span><span>${who(s.to)}</span></div>
        <div class="big pos">${tl(s.amount)}</div>
        ${s.amount >= 1 && uid === s.from && (rec?.sent_at
          ? html`<button class="link small" onClick=${() => onMark('sent', false)}>"Gönderdim" işaretini kaldır</button>`
          : html`<button class="primary" onClick=${() => onMark('sent', true)}>Kontrol ettim, gönderdim</button>`)}
        ${s.amount >= 1 && uid === s.to && (rec?.received_at
          ? html`<button class="link small" onClick=${() => onMark('received', false)}>"Aldım" işaretini kaldır</button>`
          : html`<button class="primary" onClick=${() => onMark('received', true)}>Kontrol ettim, parayı aldım</button>`)}
      </div>
      ${detail && html`<${RecordDetail} ctx=${ctx} m=${detail.m} rec=${detail.rec} onClose=${() => setDetail(null)}
        onEdit=${() => { setForm({ kind: detail.rec.kind, item: detail.rec.it, month: detail.m }); setDetail(null); }} />`}
      ${form && html`<${ItemForm} ctx=${ctx} kind=${form.kind} item=${form.item} month=${form.month} onClose=${() => setForm(null)} />`}
    <//>`;
}

// ---------- Rapor ----------

/** Etiketli yatay çubuklar; renk kimlik taşımaz, isim ve tutar her satırda yazılı */
function Bars({ items, total }) {
  const max = Math.max(...items.map(i => i.value), 1);
  return items.map(i => html`
    <div class="bar-row" key=${i.label}>
      <div class="line"><span class="title">${i.label}</span><b>${tl(Math.round(i.value))}</b></div>
      <div class="hbar"><div style=${`width:${Math.max(2, (i.value / max) * 100)}%`}></div></div>
      ${(i.sub || total) && html`<div class="sub">${[total ? `%${Math.round((i.value / total) * 100)}` : '', i.sub].filter(Boolean).join(' · ')}</div>`}
    </div>`);
}

function ReportView({ ctx }) {
  const { rows, uid } = ctx;
  const [span, setSpan] = useState(3);
  const now = thisMonth();
  const months = Array.from({ length: span }, (_, k) => addM(now, k - span + 1)).filter(m => m >= FIRST_MONTH);
  const mine = (x, a) => share(x, Number(a), uid);

  const perMonth = months.map(m => {
    const card = cardFor(rows, uid, m);
    const c = card ? Number(card.amount) || 0 : 0;
    const ins = sumBy(rows.installments.filter(i => inst.active(i, m) && !coveredByCard(i, uid, card)), i => mine(i, i.monthly_amount));
    const fx = sumBy(rows.fixed_payments.filter(f => !coveredByCard(f, uid, card, 'fixed_payments')), f => mine(f, f.amount));
    const ex = sumBy(rows.expenses.filter(e => bm(e.date) === m && !coveredByCard(e, uid, card, 'expenses')), e => mine(e, e.amount));
    return { m, card: c, inst: ins, fixed: fx, exp: ex, total: c + ins + fx + ex };
  });
  const grand = sumBy(perMonth, x => x.total);
  const kinds = [['card', 'Kredi kartı'], ['inst', 'Taksitler'], ['fixed', 'Her ay olanlar'], ['exp', 'Harcamalar']]
    .map(([k, label]) => ({ label, value: sumBy(perMonth, x => x[k]) })).filter(x => x.value > 0)
    .sort((a, b) => b.value - a.value);

  const topInst = rows.installments.filter(i => inst.remaining(i, now) > 0)
    .map(i => ({ label: i.name, value: mine(i, i.monthly_amount), sub: `${inst.remaining(i, now)} taksit · kalan ${tl(mine(i, i.monthly_amount) * inst.remaining(i, now))}` }))
    .sort((a, b) => b.value - a.value).slice(0, 6);

  const byName = {};
  rows.expenses.filter(e => months.includes(bm(e.date))).forEach(e => {
    const key = e.name.trim().toLocaleLowerCase('tr');
    const g = (byName[key] ||= { label: e.name.trim(), value: 0, n: 0 });
    g.value += mine(e, e.amount);
    g.n++;
  });
  const topExp = Object.values(byName).sort((a, b) => b.value - a.value).slice(0, 6)
    .map(x => ({ ...x, sub: x.n > 1 ? `${x.n} kez` : '' }));

  const byCat = {};
  months.forEach(m => {
    rows.expenses.filter(e => bm(e.date) === m).forEach(e => { const k = e.category || 'Diğer'; byCat[k] = (byCat[k] || 0) + mine(e, e.amount); });
    rows.installments.filter(i => inst.active(i, m)).forEach(i => { const k = i.category || 'Diğer'; byCat[k] = (byCat[k] || 0) + mine(i, i.monthly_amount); });
  });
  rows.fixed_payments.forEach(f => { const k = f.category || 'Diğer'; byCat[k] = (byCat[k] || 0) + mine(f, f.amount) * months.length; });
  const catItems = Object.entries(byCat).map(([label, value]) => ({ label, value })).filter(x => x.value > 0).sort((a, b) => b.value - a.value);

  const sharedT = sumBy(months, m => sumBy(rows.expenses.filter(e => e.shared && bm(e.date) === m), e => mine(e, e.amount))
    + sumBy(rows.installments.filter(i => i.shared && inst.active(i, m)), i => mine(i, i.monthly_amount))
    + sumBy(rows.fixed_payments.filter(f => f.shared), f => mine(f, f.amount)));

  return html`
    <div class="group" id="report"><div class="group-head"><span>📊 Rapor</span></div></div>
    <${Seg} value=${span} onChange=${setSpan} options=${[[1, 'Bu ay'], [3, 'Son 3 ay'], [12, 'Son 12 ay']]} />
    <div class="card hero">
      <div class="muted">${span === 1 ? monthName(now) : `Son ${span} ay`} toplam ödeme</div>
      <div class="big">${tl(Math.round(grand))}</div>
      ${span > 1 && html`<div class="sub">Aylık ortalama ${tl(Math.round(grand / span))}</div>`}
      ${kinds[0] && html`<div class="sub">En büyük kalem: <b>${kinds[0].label}</b> (%${Math.round((kinds[0].value / (grand || 1)) * 100)})</div>`}
    </div>
    <${FoldGroup} id="rep-kinds" title="Para nereye gidiyor">
      ${kinds.length ? html`<${Bars} items=${kinds} total=${grand} />` : html`<${Empty}>Henüz kayıt yok<//>`}
    <//>
    ${grand > 0 && html`
      <${FoldGroup} id="rep-shared" title="Ortak / Şahsi">
        <${Bars} items=${[{ label: 'Ortak kalemlerdeki payın', value: sharedT }, { label: 'Şahsi (kart ödemesi dahil)', value: grand - sharedT }]} total=${grand} />
      <//>`}
    ${span > 1 && html`
      <${FoldGroup} id="rep-cat" title="Kategoriye göre">
      ${catItems.length ? html`<${Bars} items=${catItems} total=${sumBy(catItems, x => x.value)} />` : html`<${Empty}>Henüz kategorili kayıt yok<//>`}
    <//>
    <${FoldGroup} id="rep-months" title="Aylara göre">
        <${Bars} items=${perMonth.map(x => ({ label: monthName(x.m), value: x.total }))} />
      <//>`}
    <${FoldGroup} id="rep-inst" title="En büyük taksitler (aylık)">
      ${topInst.length ? html`<${Bars} items=${topInst} />` : html`<${Empty}>Devam eden taksit yok<//>`}
    <//>
    <${FoldGroup} id="rep-exp" title="En çok harcanan">
      ${topExp.length ? html`<${Bars} items=${topExp} />` : html`<${Empty}>Bu dönemde harcama yok<//>`}
    <//>
    <p class="hint">Rakamlar senin payına göre: ortak kalemlerin yarısı, kart ödemen ve şahsi kayıtların. Aynı isimli harcamalar (ör. "Market") toplanır.</p>`;
}

// ---------- Taksit satırı ----------

function InstRow({ i, ctx, onOpen }) {
  const now = thisMonth();
  const total = inst.total(i);
  const rem = inst.remaining(i, now);
  const mineAmt = share(i, Number(i.monthly_amount), ctx.uid);
  return html`
    <div class="item tall" onClick=${onOpen}>
      <div class="grow">
        <div class="line"><span class="title">${i.name}</span><span>${tl(Number(i.monthly_amount))}</span></div>
        <div class="bar"><div style=${`width:${((total - rem) / total) * 100}%`} class=${rem ? '' : 'full'}></div></div>
        <div class="line sub">
          <span>${rem ? `${rem}/${total} taksit kaldı · son ${shortMonth(inst.last(i))}` : 'Bitti 🎉'}</span>
          ${rem > 0 && html`<span>Kalan ${tl(mineAmt * rem)}</span>`}
        </div>
        ${i.shared && html`<div class="sub tag">${sharedLabel(i, ctx)}${mineAmt !== Number(i.monthly_amount) ? ` · sana düşen ${tl(mineAmt)}` : ''}</div>`}
        ${i.shared && rem > 0 && html`<div class="sub">${ctx.members.filter(x => x.user_id !== ctx.uid).map(x =>
          html`<span class=${'who ' + (isPaid(i, now, x.user_id) ? 'ok' : 'no')}>${x.display_name} bu ay ${isPaid(i, now, x.user_id) ? 'ödedi ✓' : 'ödemedi'}</span>`)}
          <span class=${'who ' + (isPaid(i, now) ? 'ok' : 'no')}>Sen ${isPaid(i, now) ? 'ödedin ✓' : 'ödemedin'}</span></div>`}
      </div>
    </div>`;
}

/** Bu Ay'daki "Taksitler" başlığından açılan tam sayfa: kalan borç, bitiş tarihleri, bitenler */
function TaksitSheet({ ctx, onAdd, onClose }) {
  const { rows, uid } = ctx;
  const now = thisMonth();
  const all = rows.installments;
  const live = all.filter(i => inst.remaining(i, now) > 0).sort((a, b) => (a.last_month > b.last_month ? 1 : -1));
  const done = all.filter(i => inst.remaining(i, now) === 0);
  const monthly = sumBy(all.filter(i => inst.active(i, now)), i => share(i, Number(i.monthly_amount), uid));
  const debt = sumBy(all, i => share(i, Number(i.monthly_amount), uid) * inst.remaining(i, now));
  return html`
    <${Sheet} full title="Taksitlerim" onClose=${onClose}
      right=${html`<button class="link strong" onClick=${onAdd}>+ Yeni</button>`}>
      <div class="card rows">
        <div class="row"><span>Bu ayki taksitlerin</span><b>${tl(monthly)}</b></div>
        <div class="row"><span>Kalan toplam taksit borcun</span><b class="warn">${tl(debt)}</b></div>
      </div>
      <${FoldGroup} id="inst-own" title="Şahsi" count=${live.filter(i => !i.shared).length}>
        ${live.filter(i => !i.shared).map(i => html`<${InstRow} key=${i.id} i=${i} ctx=${ctx} />`)}
        ${!live.some(i => !i.shared) && html`<${Empty}>Şahsi taksit yok<//>`}
      <//>
      <${FoldGroup} id="inst-shared" title="Ortak" count=${live.filter(i => i.shared).length}>
        ${live.filter(i => i.shared).map(i => html`<${InstRow} key=${i.id} i=${i} ctx=${ctx} />`)}
        ${!live.some(i => i.shared) && html`<${Empty}>Ortak taksit yok<//>`}
      <//>
      ${done.length > 0 && html`<${FoldGroup} id="inst-done" title="Bitenler" count=${done.length}>
        ${done.map(i => html`<${InstRow} key=${i.id} i=${i} ctx=${ctx} />`)}
      <//>`}
      <p class="hint">Bir taksidi düzenlemek için Bu Ay'daki taksit satırına dokun.</p>
    <//>`;
}

// ---------- Alışveriş ----------

const catOrder = c => { const i = CATEGORIES.indexOf(c); return i < 0 ? 999 : i; };
function byCategory(items) {
  const map = {};
  items.forEach(i => { (map[i.category] ||= []).push(i); });
  return Object.entries(map).sort((a, b) => catOrder(a[0]) - catOrder(b[0]) || a[0].localeCompare(b[0], 'tr'));
}
const lower = s => s.toLocaleLowerCase('tr');

/** Sola kaydırınca "Sil" düğmesi çıkar */
function SwipeRow({ onDelete, children }) {
  const [dx, setDx] = useState(0);
  const [moving, setMoving] = useState(false);
  const startX = useRef(null);
  const onStart = e => { startX.current = e.touches[0].clientX; setMoving(true); };
  const onMove = e => {
    if (startX.current == null) return;
    setDx(Math.min(0, Math.max(-96, e.touches[0].clientX - startX.current)));
  };
  const onEnd = () => {
    startX.current = null;
    setMoving(false);
    setDx(v => (v < -48 ? -96 : 0));
  };
  return html`
    <div class="swipe-row">
      ${dx < 0 && html`<button class="swipe-del" style=${`opacity:${Math.min(1, -dx / 48)}`} onClick=${onDelete}>Sil</button>`}
      <div class="swipe-body" style=${`transform: translateX(${dx}px); transition: ${moving ? 'none' : 'transform .2s ease'}`}
        onTouchStart=${onStart} onTouchMove=${onMove} onTouchEnd=${onEnd}>${children}</div>
    </div>`;
}

/** Basılı tutma: ~0,5 sn parmak kıpırdamadan durursa onLong çalışır; ardından gelen dokunuş (click) yutulur */
function useLongPress(onLong, ms = 500) {
  const t = useRef(null), start = useRef(null), fired = useRef(false);
  const stop = () => { clearTimeout(t.current); t.current = null; };
  return {
    onPointerDown: e => {
      fired.current = false; start.current = [e.clientX, e.clientY];
      t.current = setTimeout(() => { fired.current = true; navigator.vibrate?.(15); onLong(); }, ms);
    },
    onPointerMove: e => { if (t.current && Math.hypot(e.clientX - start.current[0], e.clientY - start.current[1]) > 8) stop(); },
    onPointerUp: stop, onPointerCancel: stop, onPointerLeave: stop,
    onContextMenu: e => e.preventDefault(),
    onClickCapture: e => { if (fired.current) { e.stopPropagation(); e.preventDefault(); fired.current = false; } },
  };
}

/** Listedeki ürün satırı: dokununca sepete at, basılı tutunca düzenle */
function ShopRow({ item, onToggle, onEdit }) {
  const press = useLongPress(onEdit);
  return html`<button class="item press" ...${press} onClick=${onToggle}>
    <span class=${'check' + (item.checked ? ' on' : '')}>${item.checked ? '✓' : ''}</span>
    <span class=${'grow title' + (item.checked ? ' done' : '')}>${item.name}</span></button>`;
}

/** Ürünü düzenle: ad, reyon; listeden çıkar ya da kataloğdan tamamen sil */
function ShopItemSheet({ ctx, item, onClose }) {
  const { actions } = ctx;
  const [name, setName] = useState(item.name);
  const [cat, setCat] = useState(item.category || 'Diğer');
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!name.trim()) return;
    setBusy(true);
    if (await actions.patch('shopping_items', item.id, { name: name.trim(), category: cat }) !== false) onClose();
    setBusy(false);
  }
  async function drop() {
    await actions.patch('shopping_items', item.id, { in_list: false, checked: false });
    onClose();
  }
  async function remove() {
    if (!confirm(`"${item.name}" ürün listesinden tamamen silinsin mi? Aramada da çıkmaz.`)) return;
    if (await actions.del('shopping_items', item.id) !== false) onClose();
  }
  return html`
    <${Sheet} title="Ürünü düzenle" onClose=${onClose}
      right=${html`<button class="link strong" disabled=${busy || !name.trim()} onClick=${save}>Kaydet</button>`}>
      <div class="card form">
        <label class="field"><span>Ürün adı</span><input value=${name} onInput=${e => setName(e.target.value)} onKeyDown=${e => e.key === 'Enter' && save()} /></label>
        <label class="field"><span>Reyon</span><select value=${cat} onChange=${e => setCat(e.target.value)}>${[...new Set([...CATEGORIES, cat])].map(c => html`<option value=${c}>${c}</option>`)}</select></label>
      </div>
      <p class="hint">Miktar yazmak istersen adın yanına ekleyebilirsin, ör. "Süt (2 litre)".</p>
      ${item.in_list && html`<button class="link small center-block" onClick=${drop}>Listeden çıkar</button>`}
      <button class="danger" onClick=${remove}>Ürünü tamamen sil</button>
    <//>`;
}

/** Market listesi ortak; kişisel liste (owner_id = ben) sadece bana görünür */
function ShoppingScreen({ ctx, embedded, personal }) {
  const { rows, actions, uid, names } = ctx;
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('Diğer');
  const [tripOpen, setTripOpen] = useState(false);
  const [openTrip, setOpenTrip] = useState(null);
  const [editing, setEditing] = useState(null);
  const items = personal ? rows.shopping_items.filter(i => i.owner_id === uid) : rows.shopping_items.filter(i => !i.owner_id);
  // Kişisel listede ortak ürün kataloğundan da seçilebilir; seçilince kişisel kopyası oluşur
  const pool = personal
    ? [...items, ...rows.shopping_items.filter(i => !i.owner_id && !items.some(p => lower(p.name) === lower(i.name)))]
    : items;
  const inList = items.filter(i => i.in_list);
  const checked = inList.filter(i => i.checked);
  const term = lower(q.trim());
  const matches = term ? pool.filter(i => lower(i.name).includes(term)).slice(0, 15) : [];
  const trips = personal ? [] : (rows.shopping_trips || []).slice().sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const who = id => (id === uid ? 'Sen' : names[id] || 'Eşin');

  async function addOne(it) {
    if (personal && !it.owner_id) await actions.add('shopping_items', { name: it.name, category: it.category, in_list: true, owner_id: uid });
    else await actions.patch('shopping_items', it.id, { in_list: true, checked: false });
    setQ('');
  }
  async function createAndAdd() {
    const name = q.trim();
    if (!name) return;
    const ok = await actions.add('shopping_items', { name, category: cat, in_list: true, ...(personal ? { owner_id: uid } : {}) });
    if (ok !== false) { setQ(''); setCat('Diğer'); }
  }
  async function clearChecked() {
    for (const i of checked) await actions.patch('shopping_items', i.id, { in_list: false, checked: false });
    celebrate('Alındı!');
  }

  return html`<div>
    <label class="search-label" for="shop-search">Ürün ara</label>
    <div class="search-bar">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.6-3.6" /></svg>
      <input id="shop-search" type="search" enterkeyhint="search" placeholder="Süt, ekmek, deterjan…" value=${q} onInput=${e => setQ(e.target.value)} />
      ${q && html`<button class="search-clear" aria-label="Aramayı temizle" onClick=${() => setQ('')}>✕</button>`}
    </div>
    ${!term && html`<p class="search-hint">${inList.length ? `Listede ${inList.length} ürün var${checked.length ? `, ${checked.length} tanesi sepette` : ''}.` : 'Aradığın ürün yoksa yazıp listeye ekleyebilirsin.'}${inList.length ? ' Değiştirmek için ürünün üstüne basılı tut.' : ''}</p>`}
    ${term && html`<div class="card">
      ${matches.map(it => html`<button class="item" key=${it.id} onClick=${() => !it.in_list && addOne(it)}>
        <span class="grow title">${it.name}</span>
        <span class=${'pill' + (it.in_list ? ' on' : '')}>${it.in_list ? '✓ listede' : '+ listeye'}</span></button>`)}
      ${!matches.length && html`<div class="item add-new">
        <span class="grow"><span class="title">Sonuç bulunamadı</span><span class="sub">"${q.trim()}" için yeni ürün ekle</span></span>
        <select value=${cat} onChange=${e => setCat(e.target.value)}>${CATEGORIES.map(c => html`<option value=${c}>${c}</option>`)}</select>
        <button class="pill on" onClick=${createAndAdd}>Ekle</button></div>`}
    </div>`}
    ${byCategory(inList).map(([c, list]) => html`
      <div class="group" key=${c}>
        <div class="group-head"><span>${c}</span></div>
        <div class="card">
          ${list.map(i => html`<${SwipeRow} key=${i.id} onDelete=${() => actions.patch('shopping_items', i.id, { in_list: false, checked: false })}>
            <${ShopRow} item=${i} onToggle=${() => actions.patch('shopping_items', i.id, { checked: !i.checked })} onEdit=${() => setEditing(i)} /><//>`)}
        </div>
      </div>`)}
    ${!inList.length && html`<div class="card"><${Empty}>${personal ? 'Kişisel listen boş. Sadece sen görürsün; yukarıdan ürün ekle.' : 'Liste boş. Yukarıdan ürün arayıp ekle.'}<//></div>`}
    ${checked.length > 0 && (personal
      ? html`<button class="primary" onClick=${clearChecked}>✓ Alınanları listeden çıkar (${checked.length})</button>`
      : html`<button class="primary" onClick=${() => setTripOpen(true)}>🧾 Alışverişi tamamla (${checked.length} ürün)</button>
        <button class="link small center-block" onClick=${clearChecked}>Harcama girmeden sadece alındı say</button>`)}

    ${!personal && html`<div class="group">
      <div class="group-head"><span>Geçmiş alışverişler</span></div>
      <div class="card">
        ${trips.map(t => html`
          <button class="item" key=${t.id} onClick=${() => setOpenTrip(t)}>
            <span class="grow"><span class="title">${fmtDate(t.date)} · ${who(t.owner_id)}${t.receipt_path ? ' · 🧾' : ''}</span><span class="sub">${(t.items || []).length} ürün${(t.items || []).length ? ` · ${(t.items || []).slice(0, 3).join(', ')}${(t.items || []).length > 3 ? '…' : ''}` : ''}</span></span>
            <span class="amt">${tl(t.total)}</span><span class="chev-r">›</span></button>`)}
        ${!trips.length && html`<${Empty}>Henüz kayıtlı alışveriş yok<//>`}
      </div>
    </div>`}
    ${tripOpen && html`<${TripSheet} ctx=${ctx} checked=${checked} onClose=${() => setTripOpen(false)} />`}
    ${editing && html`<${ShopItemSheet} ctx=${ctx} item=${editing} onClose=${() => setEditing(null)} />`}
    ${openTrip && html`<${TripEditSheet} ctx=${ctx} trip=${openTrip} onClose=${() => setOpenTrip(null)} />`}
  </div>`;
}

/** Geçmiş alışverişi düzenle: tarih, tutar, ürünler; sil. Bağlı ortak market harcaması varsa onu da günceller. */
function TripEditSheet({ ctx, trip, onClose }) {
  const { rows, actions } = ctx;
  const [date, setDate] = useState(String(trip.date).slice(0, 10));
  const [total, setTotal] = useState(Number(trip.total) || 0);
  const [items, setItems] = useState(trip.items || []);
  const [newItem, setNewItem] = useState('');
  const [busy, setBusy] = useState(false);
  const [current, setCurrent] = useState(trip.receipt_path || null);
  // Alışveriş tamamlanırken "ortak harcama" olarak eklenen kayıt: aynı gün, aynı tutar, "Market alışverişi" adıyla
  const linked = rows.expenses.find(e => e.date === trip.date && String(e.name).startsWith('Market alışverişi') && Number(e.amount) === Number(trip.total));
  const addItem = () => { const n = newItem.trim(); if (n) { setItems([...items, n]); setNewItem(''); } };

  async function save() {
    if (busy || !(total > 0)) return;
    setBusy(true);
    const ok = await actions.patch('shopping_trips', trip.id, { date, total, items });
    if (ok !== false && linked && (Number(linked.amount) !== total || linked.date !== date || items.length !== (trip.items || []).length)
      && confirm(`Bu alışverişin "${linked.name}" harcaması da güncellensin mi?\n\n${tl(linked.amount)} → ${tl(total)}`)) {
      await actions.patch('expenses', linked.id, {
        amount: total, date, name: `Market alışverişi (${items.length} ürün)`,
        ...(linked.pay_date ? { pay_date: linked.pay_date === linked.date ? date : settleDay(date, cutDayOf(ctx.members, linked.payer_id)) } : {}),
      });
    }
    setBusy(false);
    if (ok !== false) onClose();
  }
  async function remove() {
    if (!confirm('Bu alışveriş geçmişten silinsin mi?')) return;
    // Bağlı ortak harcama da silinir; yoksa hesaplaşmada kalmaya devam eder
    if (linked) {
      if (linked.owner_id !== ctx.uid) alert(`Bağlı "${linked.name}" harcamasını ${ctx.names[linked.owner_id] || 'eşin'} girdiği için sadece o silebilir. Hesaplaşmadan çıkması için ona sildir.`);
      else if (confirm(`Bağlı "${linked.name}" (${tl(linked.amount)}) harcaması da silinsin mi? Hesaplaşmadan da çıkar.`)) await actions.del('expenses', linked.id);
    }
    if (current) api.removeReceipt(current).catch(() => {});
    await actions.del('shopping_trips', trip.id);
    onClose();
  }
  async function setReceipt(blob) {
    try {
      const path = receiptPath(ctx);
      await api.uploadReceipt(path, blob);
      await actions.patch('shopping_trips', trip.id, { receipt_path: path });
      if (current) api.removeReceipt(current).catch(() => {});
      setCurrent(path);
    } catch (err) { alert('Fiş yüklenemedi: ' + err.message); }
  }
  async function dropReceipt() {
    if (!confirm('Fiş fotoğrafı kaldırılsın mı?')) return;
    await actions.patch('shopping_trips', trip.id, { receipt_path: null });
    api.removeReceipt(current).catch(() => {});
    setCurrent(null);
  }

  return html`
    <${Sheet} title="🧾 Alışverişi düzenle" onClose=${onClose}
      right=${html`<button class="link strong" disabled=${busy || !(total > 0)} onClick=${save}>Kaydet</button>`}>
      <div class="card form">
        <label class="field"><span>Tarih</span><input type="date" value=${date} onInput=${e => setDate(e.target.value || date)} onChange=${e => setDate(e.target.value || date)} /></label>
        <label class="field"><span>Ödenen toplam</span><${MoneyInput} value=${total} onInput=${setTotal} /></label>
      </div>
      ${linked && html`<p class="hint">Bağlı harcama: ${linked.name} · ${tl(linked.amount)}. Kaydedince istersen o da güncellenir.</p>`}
      <${Group} title="Fiş">
        <div class="pad receipt-box">
          ${current ? html`<${ReceiptImage} path=${current} key=${current} />` : html`<div class="muted">Fiş fotoğrafı yok</div>`}
          <${PhotoButton} label=${current ? '📷 Fişi değiştir' : '📷 Fiş fotoğrafı ekle'} onPick=${setReceipt} />
          ${current && html`<button class="link small" onClick=${dropReceipt}>Fişi kaldır</button>`}
        </div>
      <//>
      <${Group} title=${`Ürünler (${items.length})`}>
        ${items.map((n, k) => html`<${SwipeRow} key=${n + k} onDelete=${() => setItems(items.filter((_, j) => j !== k))}>
          <div class="row pad"><span>${n}</span><button class="link small" onClick=${() => setItems(items.filter((_, j) => j !== k))}>Çıkar</button></div><//>`)}
        <div class="row pad"><input placeholder="Ürün ekle" value=${newItem} onInput=${e => setNewItem(e.target.value)} onKeyDown=${e => e.key === 'Enter' && addItem()} />
          <button class="pill on" onClick=${addItem}>Ekle</button></div>
      <//>
      <button class="danger" onClick=${remove}>Alışverişi sil</button>
    <//>`;
}

/** Fiş fotoğrafını küçültür (en uzun kenar 1400px, jpeg) */
async function shrinkPhoto(file) {
  const img = await createImageBitmap(file);
  const k = Math.min(1, 1400 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise(res => c.toBlob(res, 'image/jpeg', 0.8));
}
const receiptPath = ctx => `${ctx.household.id}/${crypto.randomUUID ? crypto.randomUUID() : Date.now()}.jpg`;

/** Fotoğraf seç düğmesi (iPhone'da kamera ya da galeri) */
function PhotoButton({ label, onPick }) {
  const ref = useRef(null);
  return html`<span>
    <button class="primary ghost" onClick=${() => ref.current.click()}>${label}</button>
    <input ref=${ref} type="file" accept="image/*" style="display:none"
      onChange=${async e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onPick(await shrinkPhoto(f)); }} />
  </span>`;
}

/** Fiş: kayıt açılınca yüklenmez; "Fişi göster" ile tam ekran açılır */
function ReceiptImage({ path }) {
  const [url, setUrl] = useState(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  async function show() {
    if (!url) {
      setLoading(true);
      try { setUrl(await api.receiptUrl(path)); } catch (err) { alert('Fiş açılamadı: ' + err.message); setLoading(false); return; }
      setLoading(false);
    }
    setOpen(true);
  }
  return html`
    <button class="primary" onClick=${show} disabled=${loading}>${loading ? 'Açılıyor…' : '🧾 Fişi göster'}</button>
    ${open && url && html`<${PhotoViewer} url=${url} onClose=${() => setOpen(false)} />`}`;
}

/** Tam ekran fotoğraf; açık pencerelerin içinde sıkışmasın diye sayfanın en üstüne ayrı çizilir */
function PhotoViewer(props) {
  useEffect(() => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    render(html`<${PhotoViewerBody} ...${props} />`, el);
    return () => { render(null, el); el.remove(); };
  }, []);
  return null;
}

/** İki parmakla yakınlaştır, tek parmakla kaydır, çift dokununca 2,5 kat */
function PhotoViewerBody({ url, onClose }) {
  const [v, setV] = useState({ s: 1, x: 0, y: 0 });
  const g = useRef(null);
  const lastTap = useRef(0);
  useEffect(() => { lockScroll(); return unlockScroll; }, []);
  const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const onStart = e => {
    const t = e.touches;
    if (t.length === 2) g.current = { d: dist(t), s: v.s, x: v.x, y: v.y };
    else if (t.length === 1) {
      const now = Date.now();
      if (now - lastTap.current < 280) { setV(v.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2.5, x: 0, y: 0 }); g.current = null; }
      else g.current = { px: t[0].clientX, py: t[0].clientY, x: v.x, y: v.y };
      lastTap.current = now;
    }
  };
  const onMove = e => {
    const t = e.touches;
    const s0 = g.current;
    if (!s0) return;
    e.preventDefault();
    if (t.length === 2 && s0.d) setV({ ...v, s: Math.min(6, Math.max(1, s0.s * dist(t) / s0.d)) });
    else if (t.length === 1 && s0.px != null && v.s > 1) setV({ ...v, x: s0.x + t[0].clientX - s0.px, y: s0.y + t[0].clientY - s0.py });
  };
  const onEnd = () => { g.current = null; if (v.s <= 1.02) setV({ s: 1, x: 0, y: 0 }); };
  const onWheel = e => { e.preventDefault(); setV({ ...v, s: Math.min(6, Math.max(1, v.s * (e.deltaY < 0 ? 1.15 : 0.87))) }); };
  return html`
    <div class="viewer" onTouchStart=${onStart} onTouchMove=${onMove} onTouchEnd=${onEnd} onWheel=${onWheel}>
      <img src=${url} alt="Fiş" style=${`transform: translate(${v.x}px, ${v.y}px) scale(${v.s})`} />
      <button class="viewer-close" onClick=${onClose} aria-label="Kapat">✕</button>
      ${v.s === 1 && html`<div class="viewer-hint">İki parmakla yakınlaştır · çift dokun</div>`}
    </div>`;
}

/** Alışverişi tamamla: toplam tutar, geçmişe kayıt; istenirse ortak harcama olarak yarı yarıya */
function TripSheet({ ctx, checked, onClose }) {
  const { uid, actions, members } = ctx;
  const [total, setTotal] = useState(0);
  const [shared, setShared] = useState(true);
  const [method, setMethod] = useState('card');
  const [payPick, setPayPick] = useState(null);
  const d0 = today();
  const partnerId = members.find(x => x.user_id !== uid)?.user_id;
  const cut = cutDayOf(members, uid);
  const payDay = settleDay(d0, cut);
  // Eşinin payı: kartla ödendiyse ekstre ödemesinden sonraki hesaplaşmada, nakitse genelde aynı gün
  const payMode = payPick || (method === 'card' ? 'settle' : 'now');
  const [busy, setBusy] = useState(false);
  const [photo, setPhoto] = useState(null);
  const [preview, setPreview] = useState(null);
  const pick = b => { setPhoto(b); setPreview(URL.createObjectURL(b)); };
  async function save() {
    if (busy || !(total > 0)) return;
    setBusy(true);
    const d = today();
    let receipt_path = null;
    if (photo) {
      try { receipt_path = receiptPath(ctx); await api.uploadReceipt(receipt_path, photo); } catch (err) { alert('Fiş yüklenemedi: ' + err.message); receipt_path = null; }
    }
    const ok = await actions.add('shopping_trips', { date: d, total, items: checked.map(i => i.name), ...(receipt_path ? { receipt_path } : {}) });
    if (ok === false) { setBusy(false); return; }
    if (shared) {
      const k = paidKey(mk(d), partnerId);
      await actions.add('expenses', {
        name: `Market alışverişi (${checked.length} ürün)`, amount: total, date: d, shared: true, split: 'half',
        payer_id: uid, category: 'Market', on_card: method === 'card',
        // Nakitse benim payım ödendi; kartla ödenen, kart ödemesi girilince tiklenir
        paid_months: [...(method === 'cash' ? [paidKey(mk(d), uid)] : []), ...(partnerId && payMode === 'now' ? [k, `${k}:sent`] : [])],
        ...(partnerId ? { pay_date: payMode === 'settle' ? payDay : d } : {}),
      });
    }
    for (const i of checked) await actions.patch('shopping_items', i.id, { in_list: false, checked: false });
    celebrate('Alışveriş kaydedildi!');
    onClose();
  }
  return html`
    <${Sheet} title="🧾 Alışverişi tamamla" onClose=${onClose}
      right=${html`<button class="link strong" disabled=${busy || !(total > 0)} onClick=${save}>Kaydet</button>`}>
      <div class="card form">
        <label class="field"><span>Ödenen toplam</span><${MoneyInput} value=${total} onInput=${setTotal} /></label>
        <label class="field toggle"><span>Ortak harcama olarak kaydet<small>Yarı yarıya ikinizin bütçesine de yansır</small></span>
          <input type="checkbox" checked=${shared} onChange=${e => setShared(e.target.checked)} /></label>
      </div>
      ${shared && html`
        <div class="field col method">
          <span>Nasıl ödedin?</span>
          <${Seg} value=${method} onChange=${v => { setMethod(v); setPayPick(null); }} options=${[['card', '💳 Kredi kartıyla'], ['cash', '💵 Nakit / havale']]} />
        </div>
        ${partnerId && html`<div class="field col">
          <span>Eşinin payı ne zaman ödenecek?</span>
          <${Seg} value=${payMode} onChange=${setPayPick} options=${[['settle', `Hesaplaşmada · ${fmtDate(payDay)}`], ['now', 'Harcama günü']]} />
          <small class="muted">${payMode === 'settle'
            ? `Ödeme tarihi ${fmtDate(payDay)}: ${monthName(mk(payDay))} hesaplaşmasına girer.${cut ? ` Kartının hesap kesim günü ${cut}.` : ' Kartının hesap kesim günü girilmemiş (Ben > Ayarlar > Kredi kartı).'}`
            : 'Eşin payını aynı gün gönderir; hesaplaşmaya girmez.'}</small>
        </div>`}`}
      ${preview ? html`<img class="receipt-thumb" src=${preview} alt="Fiş" />` : ''}
      <${PhotoButton} label=${photo ? '📷 Fişi değiştir' : '📷 Fiş fotoğrafı ekle'} onPick=${pick} />
      <div class="card rows">${checked.map(i => html`<div class="row pad" key=${i.id}><span>${i.name}</span></div>`)}</div>
      <p class="hint">Kaydedince alışveriş geçmişe yazılır ve bu ürünler listeden çıkar.</p>
    <//>`;
}

// ---------- Alacaklar (gelecekte alınacak ev eşyaları) ----------

function WishForm({ ctx, item, onClose }) {
  const [name, setName] = useState(item?.name || '');
  const [price, setPrice] = useState(Number(item?.price || 0));
  const [month, setMonth] = useState(mk(item?.target_month) || '');
  const [note, setNote] = useState(item?.note || '');

  const [err, setErr] = useState('');
  async function save() {
    if (!name.trim()) return setErr('Ne alacağınızı yazın');
    const row = { name: name.trim(), price, target_month: month ? `${month}-01` : null, note: note.trim() || null };
    const ok = item ? await ctx.actions.patch('wishlist', item.id, row) : await ctx.actions.add('wishlist', row);
    if (ok !== false) onClose();
  }
  async function remove() {
    if (!confirm(`"${item.name}" silinsin mi?`)) return;
    await ctx.actions.del('wishlist', item.id);
    onClose();
  }

  return html`
    <${Sheet} title=${item ? 'Düzenle' : 'Alacağımız Şey'} onClose=${onClose}
      right=${html`<button class="link strong" onClick=${save}>Kaydet</button>`}>
      ${err && html`<p class="error">${err}</p>`}
      <div class="card form">
        <label class="field"><input placeholder="Ne? (ör. Kitaplık, Halı)" value=${name} onInput=${e => { setName(e.target.value); setErr(''); }} onChange=${e => setName(e.target.value)} /></label>
        <label class="field"><span>Tahmini fiyat</span><${MoneyInput} value=${price} onInput=${setPrice} /></label>
        <label class="field"><span>Ne zaman?</span><input type="month" value=${month} onInput=${e => setMonth(e.target.value)} onChange=${e => setMonth(e.target.value)} /></label>
        <label class="field"><input placeholder="Not (renk, ölçü, link…)" value=${note} onInput=${e => setNote(e.target.value)} /></label>
      </div>
      ${month && html`<button class="link small" onClick=${() => setMonth('')}>Tarihi kaldır</button>`}
      ${item && html`<button class="danger" onClick=${remove}>Sil</button>`}
    <//>`;
}

function WishScreen({ ctx, embedded }) {
  const { rows, actions } = ctx;
  const [form, setForm] = useState(null);
  const [buying, setBuying] = useState(null);
  const [showBought, setShowBought] = useState(false);
  const open = rows.wishlist.filter(w => !w.bought);
  const bought = rows.wishlist.filter(w => w.bought);

  const groups = {};
  open.forEach(w => { (groups[mk(w.target_month) || ''] ||= []).push(w); });
  const keys = Object.keys(groups).sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a < b ? -1 : 1));

  return html`
    ${!embedded && html`<header class="top"><h1>Alacaklarımız</h1></header>`}
    <${Buddy} face=${dailyFace(3)} say=${open.length
      ? `Yuvamız için ${open.length} hayalimiz var 🏡`
      : 'Hayal listesi boş. Ne alsak? ✨'} />
    <div class="card rows">
      <div class="row"><span>Alınacak ${open.length} şey</span><b>${tl(sumBy(open, w => Number(w.price)))}</b></div>
    </div>
    <button class="add-row" onClick=${() => setForm({})}>+ Yeni alacak ekle</button>
    ${!open.length && html`<div class="card"><${Empty}>Çekyat, dresuar, kahvelik… yukarıdan ekleyin<//></div>`}
    ${keys.map(k => html`
      <${Group} key=${k} title=${k ? monthName(k) : 'Zamanı belli değil'} total=${sumBy(groups[k], w => Number(w.price))}>
        ${groups[k].map(w => html`
          <div class="item" key=${w.id}>
            <div class="grow" onClick=${() => setForm({ item: w })}>
              <div class="title">${w.name}</div>
              ${w.note && html`<div class="sub">${w.note}</div>`}
            </div>
            <div class="amt" onClick=${() => setForm({ item: w })}>${Number(w.price) ? tl(w.price) : '—'}</div>
            <button class="pill on" onClick=${() => setBuying(w)}>Aldık</button>
          </div>`)}
      <//>`)}
    ${bought.length > 0 && html`
      <button class="link small" onClick=${() => setShowBought(!showBought)}>${showBought ? 'Alınanları gizle' : `Alınanları göster (${bought.length})`}</button>
      ${showBought && html`<${Group} title="Alındı">
        ${bought.map(w => {
          // Alınırken girilen harcama: aynı isimli en son harcama; yoksa tahmini fiyat
          const paid = rows.expenses.filter(e => lower(e.name) === lower(w.name)).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
          return html`
          <div class="item" key=${w.id}>
            <div class="grow"><div class="title done">${w.name}</div>
              <div class="sub">${paid ? `${fmtDate(paid.date)} · ödenen` : 'tahmini fiyat'}</div></div>
            <span class="amt">${tl(paid ? paid.amount : w.price)}</span>
            <button class="link small" onClick=${() => actions.patch('wishlist', w.id, { bought: false })}>Geri al</button>
          </div>`;
        })}
      <//>`}`}

    ${form && html`<${WishForm} ctx=${ctx} item=${form.item} onClose=${() => setForm(null)} />`}
    ${buying && html`<${ItemForm} ctx=${ctx} kind="expense"
      preset=${{ name: buying.name, amount: Number(buying.price), shared: true }}
      onSaved=${() => { celebrate('Hayırlı olsun!'); return actions.patch('wishlist', buying.id, { bought: true }); }}
      onClose=${() => setBuying(null)} />`}`;
}

// ---------- Param ----------

/** Güncel kurlar (/api/rates); son alınan değer cihazda saklanır, internet yoksa o gösterilir */
function useRates() {
  const [r, setR] = useState(() => { try { return JSON.parse(localStorage.getItem('tf-rates')); } catch { return null; } });
  useEffect(() => {
    fetch('./api/rates')
      .then(x => (x.ok ? x.json() : Promise.reject(new Error(x.status))))
      .then(d => { setR(d); try { localStorage.setItem('tf-rates', JSON.stringify(d)); } catch { /* yok say */ } })
      .catch(() => {});
  }, []);
  return r;
}

/** "Ben" sekmesi: menü + alt sayfalar (Birikimim, Hesaplaşma, Raporlar, Ayarlar) */
function BenScreen({ ctx }) {
  const { fin, saveFin, members, names, uid, rows } = ctx;
  const [page, setPageState] = useState(() => {
    try { const p = localStorage.getItem('tf-ben-page'); localStorage.removeItem('tf-ben-page'); return p || null; } catch { return null; }
  });
  const setPage = p => { setPageState(p); window.scrollTo(0, 0); };
  const [f, setF] = useState(fin);
  useEffect(() => {
    if (f === fin) return;
    const t = setTimeout(() => saveFin(f), 600);
    return () => clearTimeout(t);
  }, [f]);
  const rates = useRates();
  const usdTl = Math.round(Number(f.usd_amount) * (rates?.usd || Number(f.usd_rate) || 0));
  const eurTl = Math.round(Number(f.eur_amount || 0) * (rates?.eur || 0));
  const goldTl = Math.round(Number(f.gold_grams || 0) * (rates?.gold || 0));
  const totalSaved = Number(f.savings_tl) + usdTl + eurTl + goldTl;

  const myName = names[uid] || '';

  const back = title => html`
    <header class="top sub-head">
      <button class="link" onClick=${() => setPage(null)}>‹ Ben</button>
      <h1>${title}</h1>
    </header>`;

  if (page === 'savings') return html`${back('Birikimim')}<${SavingsView} f=${f} setF=${setF} rates=${rates} totals=${{ usdTl, eurTl, goldTl, totalSaved }} />`;
  if (page === 'report') return html`${back('Raporlar')}<${ReportView} ctx=${ctx} />`;
  if (page === 'settle') return html`${back('Hesaplaşma')}<${SettleView} ctx=${ctx} />`;
  if (page === 'goals') return html`${back('Hedeflerimiz')}<${GoalsView} ctx=${ctx} />`;
  if (page === 'subs') return html`${back('Abonelikler')}<${SubscriptionsView} ctx=${ctx} />`;
  if (page === 'instcal') return html`${back('Taksit takvimi')}<${InstallmentCalendar} ctx=${ctx} />`;
  if (page === 'help') return html`<${HelpTour} onClose=${() => setPage(null)} />`;
  if (page === 'settings') return html`${back('Ayarlar')}<${SettingsView} ctx=${ctx} />`;
  if (page === 'statement') return html`${back('Hesap özeti')}<${StatementView} ctx=${ctx} />`;

  const item = (id, icon, title, sub) => html`
    <button class="item menu-item" onClick=${() => setPage(id)}>
      <span class="menu-icon">${icon}</span>
      <span class="grow"><span class="title">${title}</span><span class="sub">${sub}</span></span>
      <span class="chev-r">›</span>
    </button>`;

  return html`
    <header class="top"><h1>${myName ? `Merhaba ${myName}` : 'Ben'}</h1></header>
    <${Buddy} face=${dailyFace(4)} say=${`Kumbaramızda ${tl(totalSaved)} var 🐷`} />
    <${SalaryCard} ctx=${ctx} />
    <div class="card">
      ${item('savings', '💰', 'Birikimim', `${tl(totalSaved)} · gelir ${tl(f.income)}`)}
      ${item('help', '📖', 'Nasıl kullanılır', 'Adım adım, ekran görüntüleriyle')}
      ${item('goals', '🎯', 'Hedeflerimiz', `${(rows.goals || []).length} hedef · ${tl(sumBy(rows.goals || [], g => Number(g.saved)))} biriktirildi`)}
      ${item('subs', '🔁', 'Abonelikler', 'Karttan her ay çekilenler, zam gelenler')}
      ${item('statement', '🧾', 'Hesap özeti ile eşitle', 'Kart ekstresini (PDF) yükle, kayıtları karşılaştır')}
      ${item('instcal', '📆', 'Taksit takvimi', 'Hangi ay hangi taksit bitiyor, ne kadar rahatlarsınız')}
      ${item('settle', '💸', 'Hesaplaşma', 'Ortak kalemlerin mahsuplaşması')}
      ${item('report', '📊', 'Raporlar', 'Para nereye gidiyor, kategoriler, en büyük taksitler')}
      ${item('settings', '⚙️', 'Ayarlar', 'Aile, bildirimler, gösterim modu')}
    </div>
    ${SHOW && html`<p class="hint center">🎭 Gösterim modundasın: örnek veriler görünüyor.</p>`}`;
}

/** Ben > Kayıtlarım: kayıtlar şahsi/ortak ve türüne göre; ödenmedi/ödendi tiki burada atılır */
function RecordsView({ ctx }) {
  const [m, setM] = useState(thisMonth());
  // Bütçe ayı değişince (maaş yattı, gün döndü) ekran da yeni aya geçer; elle başka aya bakılıyorsa o da bu aya döner
  const cur = thisMonth();
  const seen = useRef(cur);
  useEffect(() => { if (seen.current !== cur) { seen.current = cur; setM(cur); } }, [cur]);
  const [side, setSide] = useState('nakit');
  const [detail, setDetail] = useState(null);
  const [form, setForm] = useState(null);
  return html`
    <div class="month-nav small">
      <button class="icon" disabled=${m <= FIRST_MONTH} onClick=${() => setM(addM(m, -1))} aria-label="Önceki ay">‹</button>
      <h2>${monthName(m)}</h2>
      <button class="icon" onClick=${() => setM(addM(m, 1))} aria-label="Sonraki ay">›</button>
    </div>
    <${Seg} value=${side} onChange=${setSide} options=${[['nakit', '💵 Nakit'], ['kart', '💳 Kredi kartı']]} />
    <${CategoryGroups} ctx=${ctx} m=${m} side=${side} key=${side + m} onToggle=${makeToggle(ctx, m)} onOpen=${x => setDetail(x)} />
    ${detail && html`<${RecordDetail} ctx=${ctx} m=${m} rec=${detail} onClose=${() => setDetail(null)} onEdit=${() => { setForm({ kind: detail.kind, item: detail.it }); setDetail(null); }} />`}
    ${form && html`<${ItemForm} ctx=${ctx} kind=${form.kind} item=${form.item} month=${m} onClose=${() => setForm(null)} />`}`;
}

/** Kayıtlar sekmesi: kayıtlarım (ödendi tiki) ve bankadan gelen hareketler tek ekranda */
function RecordsScreen({ ctx }) {
  const waiting = (ctx.rows.bank_events || []).filter(e => e.owner_id === ctx.uid && e.kind !== 'balance' && e.status === 'pending').length;
  const [part, setPartState] = useState(() => { try { return localStorage.getItem('tf-records') || 'records'; } catch { return 'records'; } });
  const setPart = v => { setPartState(v); window.scrollTo(0, 0); try { localStorage.setItem('tf-records', v); } catch { /* yok say */ } };
  return html`
    <header class="top"><h1>Kayıtlar</h1></header>
    <${Seg} value=${part} onChange=${setPart}
      options=${[['records', '🗂️ Kayıtlarım'], ['bank', `🏦 Banka hareketleri${waiting ? ` (${waiting})` : ''}`]]} />
    ${part === 'bank' ? html`<${BankHistoryView} ctx=${ctx} />` : html`<${RecordsView} ctx=${ctx} />`}`;
}

function SavingsView({ f, setF, rates, totals }) {
  const set = k => v => setF({ ...f, [k]: v });
  const { usdTl, eurTl, goldTl, totalSaved } = totals;
  const approx = v => (v ? `≈ ${tl(v)}` : '');
  return html`
    <div class="card hero">
      <div class="muted">Toplam birikim</div>
      <div class="big">${tl(totalSaved)}</div>
      <div class="rows">
        <div class="row"><span>TL</span><b>${tl(f.savings_tl)}</b></div>
        ${Number(f.usd_amount) > 0 && html`<div class="row"><span>${usd(f.usd_amount)}</span><b>${tl(usdTl)}</b></div>`}
        ${Number(f.eur_amount) > 0 && html`<div class="row"><span>${eur(f.eur_amount)}</span><b>${tl(eurTl)}</b></div>`}
        ${Number(f.gold_grams) > 0 && html`<div class="row"><span>${plain(f.gold_grams)} gr altın</span><b>${tl(goldTl)}</b></div>`}
      </div>
    </div>
    <${Group} title="Gelir">
      <label class="field"><span>Aylık gelir</span><${MoneyInput} value=${f.income} onInput=${set('income')} /></label>
    <//>
    <${Group} title="Kenardaki param">
      <label class="field"><span>TL birikim</span><${MoneyInput} value=${f.savings_tl} onInput=${set('savings_tl')} /></label>
      <label class="field"><span>Dolar<small>${approx(usdTl)}</small></span><${MoneyInput} value=${f.usd_amount} onInput=${set('usd_amount')} suffix="$" /></label>
      <label class="field"><span>Euro<small>${approx(eurTl)}</small></span><${MoneyInput} value=${f.eur_amount} onInput=${set('eur_amount')} suffix="€" /></label>
      <label class="field"><span>Altın<small>${approx(goldTl)}</small></span><${MoneyInput} value=${f.gold_grams} onInput=${set('gold_grams')} suffix="gr" /></label>
    <//>
    <p class="hint">${rates
      ? `Kurlar: $ ${tl(rates.usd)} · € ${tl(rates.eur)} (TCMB ${rates.date || ''}) · gram altın ${tl(rates.gold)}. Bu bilgileri sadece sen görürsün.`
      : 'Kurlar alınamadı, internet bağlantını kontrol et. Bu bilgileri sadece sen görürsün.'}</p>`;
}

const NOTIFY_TYPES = [
  ['shared', 'Ortak kayıt eklenince', 'Eşin ortak harcama, taksit ya da her ay ödemesi ekleyince'],
  ['wish', 'Alacaklara ekleme', 'Alacaklarımız listesine bir şey eklenince'],
  ['settle', 'Hesaplaşma hareketleri', 'Eşin "Gönderdim" ya da "Parayı aldım" deyince'],
  ['card', 'Kart ödemesi hatırlatması', "Ayın 5'i, kart ödemen henüz görünmüyorsa"],
  ['payday', 'Hesaplaşma günü', "Her ayın 5'i, 09:00"],
  ['daily', '22:00 hatırlatması', 'Bugün harcama girmediysen her akşam'],
  ['bank', 'Bankadan yeni hareket', 'Banka SMS\'i ya da e-postası gelince'],
  ['statement', 'Ekstre hatırlatması', 'Kart hesap kesim gününde 22:00: ekstreyi indir, kontrol ettir'],
];

function SettingsView({ ctx }) {
  const [fab, setFabState] = useState(fabPrefs);
  const setFab = (k, v) => {
    try { localStorage.setItem(k, v); } catch { /* yok say */ }
    setFabState(fabPrefs());
    window.dispatchEvent(new Event('tf-fab-change'));
  };
  const { household, members, uid, signOut } = ctx;
  const [copied, setCopied] = useState(false);
  const me = members.find(m => m.user_id === uid);
  const prefs = me?.notify_prefs || {};

  async function startShow() {
    if (!confirm('Gösterim moduna geçilsin mi? Gerçek verilerin gizlenir.')) return;
    await enterShowMode();
    location.reload();
  }
  async function copy() {
    try { await navigator.clipboard.writeText(household.invite_code); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* kopyalanamadıysa kod ekranda görünüyor */ }
  }

  return html`
    <${Group} title=${`Aile · ${household.name}`}>
      ${members.map(m => html`<div class="row pad" key=${m.user_id}><span>${m.display_name}</span><span class="muted">${m.user_id === uid ? 'sen' : ''}</span></div>`)}
      ${members.length < 2 && !DEMO && html`
        <div class="row pad"><span>Davet kodu</span><button class="code" onClick=${copy}>${copied ? 'Kopyalandı' : household.invite_code}</button></div>`}
    <//>
    ${members.length < 2 && !DEMO && html`<p class="hint">Eşin uygulamada hesap açıp "Davet koduyla katıl" deyip bu kodu girsin.</p>`}

    <${Group} title="Harcama butonu">
      <label class="field toggle"><span>Yerini kilitle<small>Kapalıyken sürükleyip kenara bırakabilirsin</small></span>
        <input type="checkbox" checked=${fab.locked} onChange=${e => setFab('tf-fab-lock', e.target.checked ? '1' : '0')} /></label>
    <//>
    <${PushSettings} />
    <${BankLinkSettings} ctx=${ctx} />
    <${Group} title="Kredi kartı">
      <label class="field"><span>Senin kartının hesap kesim günü<small>Kesimden sonraki ortak kart harcamaları bir sonraki ayın hesaplaşmasına girer; o gün 22:00'de ekstre hatırlatması gelir</small></span>
        <select value=${prefs.cut_day || ''} onChange=${e => ctx.savePrefs({ ...prefs, cut_day: Number(e.target.value) || null })}>
          <option value="">Seç</option>
          ${Array.from({ length: 31 }, (_, i) => html`<option value=${i + 1}>Her ayın ${i + 1}'i</option>`)}
        </select></label>
      ${members.filter(m => m.user_id !== uid).map(m => m.notify_prefs?.cut_day
        ? html`<div class="row pad" key=${m.user_id}><span>${m.display_name} kartının kesim günü<small class="muted"> · ${m.display_name} kendisi girdi</small></span>
            <b>Her ayın ${m.notify_prefs.cut_day}'i</b></div>`
        : html`<label class="field" key=${m.user_id}><span>${m.display_name} kartının kesim günü<small>${m.display_name} kendisi girene kadar bu kullanılır</small></span>
            <select value=${prefs.cut_days?.[m.user_id] || ''} onChange=${e => ctx.savePrefs({ ...prefs, cut_days: { ...(prefs.cut_days || {}), [m.user_id]: Number(e.target.value) || null } })}>
              <option value="">Seç</option>
              ${Array.from({ length: 31 }, (_, i) => html`<option value=${i + 1}>Her ayın ${i + 1}'i</option>`)}
            </select></label>`)}
    <//>
    <${Group} title="Hangi bildirimler gelsin?">
      ${NOTIFY_TYPES.map(([k, title, sub]) => html`
        <label class="field toggle" key=${k}>
          <span>${title}<small>${sub}</small></span>
          <input type="checkbox" checked=${prefs[k] !== false}
            onChange=${e => ctx.savePrefs({ ...prefs, [k]: e.target.checked })} />
        </label>`)}
    <//>
    <p class="hint">Şahsi kayıtların için hiçbir zaman bildirim gitmez. Bu tercihler sadece sana gelen bildirimleri etkiler.</p>

    <${Group} title="Başkalarına gösterirken">
      ${SHOW
        ? html`<div class="row pad"><span>Gösterim modu açık 🎭</span><button class="pill on" onClick=${ctx.askExitShow}>Çık</button></div>`
        : DEMO
          ? html`<div class="row pad"><span>Örnek verilerle doldur</span><button class="pill on" onClick=${() => { if (confirm('Deneme verileri örnek verilerle değiştirilsin mi?')) { loadSample(); location.reload(); } }}>Yükle</button></div>`
          : html`<div class="row pad"><span>Gösterim modu 🎭</span><button class="pill on" onClick=${startShow}>Aç</button></div>`}
    <//>
    <p class="hint">${SHOW
      ? 'Şu an örnek veriler görünüyor. Gerçek verilere dönmek için şifren sorulur.'
      : 'Gerçek verilerin gizlenir, uydurma verilerle dolu bir örnek aile görünür. Çıkmak için şifren sorulur.'}</p>
    ${DEMO && !SHOW && html`<p class="hint">Deneme modundasınız: veriler sadece bu cihazda. Supabase bağlanınca iki telefon eşitlenir.</p>`}
    ${!SHOW && html`<button class="danger" onClick=${signOut}>${DEMO ? 'Deneme verilerini sıfırla' : 'Çıkış yap'}</button>`}`;
}

// ---------- Nasıl kullanılır ----------

const HELP_STEPS = [
  { img: '01-ozet.jpg', face: '🐨', title: 'Özet: ana ekran', text: 'En üstte ay sonunda kalan nakit paran var. Halka, gelirinin ne kadarını harcadığını gösterir. Yeşil noktalı satır bankanın bildirdiği bakiye.' },
  { img: '02-durum.jpg', face: '🐼', title: 'Ödendi mi, ödenmedi mi?', text: 'Gruplara dokununca kalemler açılır. Yeşil "ödendi", turuncu "ödenmedi" demek. Bankadan para çıkıp eşleşince kendiliğinden ödendi olur.' },
  { img: '03-kart.jpg', face: '🦊', title: 'Kart tarafı', text: 'Özet\'te sola kaydır: kullanılabilir limit, kalan borç ve karttan çekilen aylık ödemeler burada. Kart SMS\'i gelince limit kendiliğinden güncellenir.' },
  { img: '04-harcama.jpg', face: '🐰', title: 'Harcama girmek', text: 'Sağ alttaki + ile gir. Peşin, taksitli ya da her ay; kartla mı nakitle mi ödediğini seç. Eşinle ortaksa "Ortak alım"ı işaretle.' },
  { img: '05-banka.jpg', face: '🐶', title: 'Bankadan gelen hareket', text: 'Banka SMS\'i gelince uygulamayı açtığında bu pencere çıkar. Öneri doğruysa "Doğru, eşleştir" de; değilse başka bir kayıt seç ya da yeni olarak ekle.' },
  { img: '06-kayitlar.jpg', face: '🐻', title: 'Kayıtlar', text: 'O ayın bütün kayıtları ve banka hareketleri burada. Yuvarlağa dokunup ödendi işaretle; kayda dokunup düzenle ya da sil.' },
  { img: '07-hesaplasma.jpg', face: '🐯', title: 'Hesaplaşma', text: 'Ortak harcamaların yarısı karşı tarafa yazılır, karşılıklı borçlar düşülür. Ayın 5\'inde kimin kime ne göndereceği burada; ayın 3\'ünde hatırlatma gelir.' },
  { img: '08-alisveris.jpg', face: '🐹', title: 'Alışveriş listesi', text: 'Üstteki aramadan ürün bul ya da yeni ekle. Aldıklarını işaretle; bitince "Alışverişi tamamla" ile tutarı ve fişi kaydet.' },
  { img: '09-ben.jpg', face: '🐸', title: 'Ben', text: 'Birikimin, aboneliklerin, taksit takvimi, raporlar ve ayarlar burada.' },
  { img: '10-hedefler.jpg', face: '🐷', title: 'Hedeflerimiz', text: 'Ortak hedefleri ikiniz de görürsünüz. Ay sonunda artan paradan "+ Ekle" ile hedefe ayırın.' },
];

const HELP_FAQ = [
  ['Bankadaki bakiye ile uygulamadaki neden farklı?', 'Girilmemiş bir harcama ya da kaçan bir hareket olabilir. Özet\'teki "Bakiye eşitle" ile bankadaki tutarı yaz; fark "Diğer (bakiye eşitleme)" olarak eklenir. Sabah gelen bakiye SMS\'inde fark çıkarsa uygulama da sorar.'],
  ['Kart limitim yanlış görünüyor.', 'Her kart SMS\'inde limit bankanın bildirdiğine eşitlenir. Beklemek istemezsen Özet\'te sola kaydır, "Kart bilgilerini güncelle"ye bas ve bankadaki kullanılabilir limiti yaz.'],
  ['Kart borcunu ay içinde ödersem ne yapayım?', 'Özet\'te "Kart borcunun bir kısmını öde"ye bas, tutarı yaz. Para nakitten düşer, kart borcu azalır, limit hemen açılır.'],
  ['SMS geldi ama pencere çıkmadı.', 'iPhone\'da Kestirmeler > Otomasyon\'daki banka otomasyonunun açık olduğuna bak. Gelen hareketler Kayıtlar > Banka hareketleri\'nde de listelenir.'],
  ['Eşimin girdiği kaydı silebilir miyim?', 'Ortak kayıtları ikiniz de silebilirsiniz: kayda dokun, "Düzenle"ye bas, en alttaki sil düğmesini kullan. Kişisel kayıtları sadece sahibi siler.'],
  ['Hesaplaşma hangi aya düşer?', 'Ortak harcama, kartı ödeyenin hesap kesim gününe göre bir sonraki ekstreyle birlikte o ayın 5\'inde hesaplaşmaya girer. Kesim gününü Ben > Ayarlar\'da yazabilirsin.'],
  ['Abonelikler nasıl bulunuyor?', 'Kart SMS\'lerinden: aynı yerden iki farklı ayda çekim olunca abonelik sayılır. Netflix, Youtube gibi bilinen servisler ilk çekimde görünür. Fiyat artarsa etiket çıkar.'],
  ['Bildirimler gelmiyor.', 'Uygulama ana ekrana eklenmiş olmalı. Ben > Ayarlar > Bildirimler\'den açıp "Test bildirimi" gönder.'],
  ['Gösterim modu nedir?', 'Uygulamayı başkasına gösterirken gerçek verilerini gizler, örnek verilerle açar. Çıkmak için üstteki şeride dokunup hesabının şifresini yaz.'],
];

/** Nasıl kullanılır: tam ekran, 10 adım; her adımda ekran görüntüsü ve konuşan bir hayvan, sonunda sık sorulanlar.
 *  Sayfanın en üstüne çizilir; hareketli ekranların içinde kalıp kaymasın. */
function HelpTour(props) {
  useEffect(() => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    render(html`<${HelpTourBody} ...${props} />`, el);
    return () => { render(null, el); el.remove(); };
  }, []);
  return null;
}
function HelpTourBody({ onClose }) {
  const [i, setI] = useState(0);
  const [faqOpen, setFaqOpen] = useState(null);
  const touch = useRef(null);
  useEffect(() => { lockScroll(); return unlockScroll; }, []);
  const n = HELP_STEPS.length;
  const faq = i >= n;
  const go = k => setI(Math.max(0, Math.min(n, k)));
  const onTouchStart = e => { touch.current = e.touches[0].clientX; };
  const onTouchEnd = e => {
    if (touch.current == null) return;
    const dx = e.changedTouches[0].clientX - touch.current;
    touch.current = null;
    if (dx < -50) go(i + 1);
    if (dx > 50) go(i - 1);
  };
  const step = HELP_STEPS[i];
  return html`
    <div class="tour" role="dialog" aria-label="Nasıl kullanılır" onTouchStart=${onTouchStart} onTouchEnd=${onTouchEnd}>
      <div class="tour-top">
        <span class="muted">${faq ? 'Sık sorulanlar' : `Adım ${i + 1} / ${n}`}</span>
        <button class="tour-close" aria-label="Kapat" onClick=${onClose}>✕</button>
      </div>
      <div class="tour-progress">${HELP_STEPS.map((_, k) => html`<i class=${k < i || faq ? 'done' : k === i ? 'on' : ''} onClick=${() => go(k)}></i>`)}</div>
      ${faq ? html`
        <div class="tour-faq" key="faq">
          <div class="tour-bubble-row"><span class="tour-face">🦉</span><div class="tour-bubble"><b>Aklına takılan bir şey mi var?</b><span>Sorulara dokunup cevabı aç.</span></div></div>
          <div class="card">
            ${HELP_FAQ.map(([q, a], k) => html`
              <button class=${'item faq-q' + (faqOpen === k ? ' open' : '')} key=${k} onClick=${() => setFaqOpen(faqOpen === k ? null : k)}>
                <span class="grow"><span class="title">${q}</span>${faqOpen === k && html`<span class="sub faq-a">${a}</span>`}</span>
                <span class=${'chev' + (faqOpen === k ? ' open' : '')}>›</span>
              </button>`)}
          </div>
        </div>
        <div class="tour-nav">
          <button class="primary ghost" onClick=${() => go(0)}>↺ Baştan izle</button>
          <button class="primary" onClick=${onClose}>Bitti</button>
        </div>`
      : html`
        <div class="tour-shot" key=${'s' + i}><img src=${'./tutorial/' + step.img} alt=${step.title} /></div>
        <div class="tour-bubble-row" key=${'b' + i}>
          <span class="tour-face">${step.face}</span>
          <div class="tour-bubble"><b>${step.title}</b><span>${step.text}</span></div>
        </div>
        <div class="tour-nav">
          <button class="primary ghost" disabled=${i === 0} onClick=${() => go(i - 1)}>‹ Geri</button>
          <button class="primary" onClick=${() => go(i + 1)}>${i === n - 1 ? 'Sık sorulanlar ›' : 'İleri ›'}</button>
        </div>`}
    </div>`;
}

// ---------- Kayıtlar: tiklenecek kayıtlar ----------

const REC_GROUPS = [
  ['own-exp', 'Kendi harcamaların'],
  ['shared-exp', 'Ortak harcamalar'],
  ['own-inst', 'Kendi taksitlerin'],
  ['shared-inst', 'Ortak taksitler'],
  ['fixed', 'Aylık ödemeler'],
];

/** Seçili ay için kayıt grupları. Yalnızca o aya ait kayıtlar gelir. */
function recordGroups(rows, uid, m) {
  // Kart harcamaları ekstre ayında; liste yeniden eskiye
  const exps = rows.expenses.filter(e => expMonth(e) === m)
    .sort((a, b) => (a.date === b.date ? String(b.created_at || '').localeCompare(String(a.created_at || '')) : a.date < b.date ? 1 : -1));
  const insts = rows.installments.filter(i => inst.active(i, m));
  const fixed = rows.fixed_payments.filter(f => !f.created_at || bm(budgetDay(f.created_at)) <= m);
  const mkItem = (table, kind) => it => ({ it, table, kind, amt: Number(kind === 'installment' ? it.monthly_amount : it.amount) || 0 });
  const all = {
    'own-exp': exps.filter(e => !e.shared).map(mkItem('expenses', 'expense')),
    'shared-exp': exps.filter(e => e.shared).map(mkItem('expenses', 'expense')),
    'own-inst': insts.filter(i => !i.shared).map(mkItem('installments', 'installment')),
    'shared-inst': insts.filter(i => i.shared).map(mkItem('installments', 'installment')),
    fixed: fixed.map(mkItem('fixed_payments', 'fixed')),
  };
  return REC_GROUPS.map(([id, title]) => ({
    id, title, items: all[id],
    total: sumBy(all[id], x => share(x.it, x.amt, uid)),
    hasUnpaid: all[id].some(x => !isPaid(x.it, m)),
  }));
}

const fmtDate = v => (v ? new Date(String(v).length === 7 ? `${v}-01` : v).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }) : '—');

/** Tek kaydın detayı: ne zaman açıldı, kaç ay kaldı, hangi karttan, bu ay ödendi mi */
function RecordDetail({ ctx, m, rec, onEdit, onClose }) {
  const { it: base, table, kind, amt } = rec;
  const { uid, names, actions, rows } = ctx;
  // Güncel hali (fiş eklenince ekran yenilensin)
  const it = (rows[table] || []).find(x => x.id === base.id) || base;
  // Harcamanın fişi; yoksa aynı gün/tutardaki market alışverişinin fişi
  const trip = kind === 'expense' && !it.receipt_path && String(it.name).startsWith('Market alışverişi')
    ? (rows.shopping_trips || []).find(t => t.date === it.date && Number(t.total) === Number(it.amount) && t.receipt_path) : null;
  const receipt = it.receipt_path || trip?.receipt_path || null;
  async function setReceipt(blob) {
    try {
      const path = receiptPath(ctx);
      await api.uploadReceipt(path, blob);
      await actions.patch('expenses', it.id, { receipt_path: path });
      if (it.receipt_path) api.removeReceipt(it.receipt_path).catch(() => {});
    } catch (err) { alert('Fiş yüklenemedi: ' + err.message); }
  }
  async function dropReceipt() {
    if (!confirm('Fiş fotoğrafı kaldırılsın mı?')) return;
    const old = it.receipt_path;
    await actions.patch('expenses', it.id, { receipt_path: null });
    api.removeReceipt(old).catch(() => {});
  }
  const paid = isPaid(it, m);
  const settled = (it.paid_months || []).includes(`${paidKey(m, uid)}:settled`);
  const payerName = it.payer_id === uid ? 'Sen' : names[it.payer_id] || 'Eşin';
  const started = kind === 'installment' ? it.first_month : kind === 'expense' ? it.date : it.created_at;
  const from = it.on_card ? (it.payer_id === uid ? 'Senin kredi kartın' : `${payerName}in kredi kartı`) : 'Nakit / havale';

  async function toggle() {
    if (settled) return alert('Bu ödeme hesaplaşmada gönderildi, işareti kaldırılamaz.');
    const p = it.paid_months || [];
    const key = paidKey(m, uid);
    await actions.patch(table, it.id, { paid_months: paid ? p.filter(x => x !== key && x !== m) : [...p, key] });
  }

  return html`
    <${Sheet} title=${it.name} onClose=${onClose}
      right=${html`<button class="link strong" onClick=${onEdit}>Düzenle</button>`}>
      <div class="card rows">
        <div class="row"><span>Tutar</span><b>${tl(amt)}</b></div>
        <div class="row"><span>Hangi karttan / nasıl</span><b>${from}</b></div>
        ${it.shared && html`<div class="row"><span>Kartı ödeyen</span><b>${payerName}</b></div>`}
        ${it.shared && html`<div class="row"><span>Bölüşüm</span><b>${{ half: 'Yarı yarıya', other: 'Tamamı kartı ödemeyene' }[it.split] || 'Tamamı kart sahibine'}</b></div>`}
        <div class="row"><span>Ne zaman açıldı</span><b>${fmtDate(started)}</b></div>
        ${kind === 'installment' && html`<div class="row"><span>Toplam tutar<small class="muted"> · ${inst.total(it)} × ${tl(it.monthly_amount)}</small></span><b>${tl(Number(it.monthly_amount) * inst.total(it))}</b></div>`}
        ${kind === 'installment' && it.shared && it.split === 'half' && html`<div class="row"><span>Senin payın (toplam)</span><b>${tl(Number(it.monthly_amount) * inst.total(it) / 2)}</b></div>`}
        ${kind === 'installment' && html`<div class="row"><span>Kaç ay kaldı</span><b>${inst.remaining(it, m)} / ${inst.total(it)} taksit</b></div>`}
        ${kind === 'installment' && html`<div class="row"><span>Son taksit</span><b>${shortMonth(inst.last(it))}</b></div>`}
      </div>
      ${kind === 'expense' && html`<${Group} title="Fiş">
        <div class="pad receipt-box">
          ${receipt ? html`<${ReceiptImage} path=${receipt} key=${receipt} />` : html`<div class="muted">Fiş fotoğrafı yok</div>`}
          ${trip && html`<small class="muted">Market alışverişinin fişi</small>`}
          <${PhotoButton} label=${it.receipt_path ? '📷 Fişi değiştir' : '📷 Fiş fotoğrafı ekle'} onPick=${setReceipt} />
          ${it.receipt_path && html`<button class="link small" onClick=${dropReceipt}>Fişi kaldır</button>`}
        </div>
      <//>`}
      <div class="card hero center-text">
        <div class="muted">${monthName(m)} için</div>
        <div class=${'big ' + (paid ? 'pos' : 'warn')}>${paid ? 'Ödendi ✓' : 'Ödenmedi'}</div>
        ${settled
          ? html`<div class="sub">Hesaplaşmada gönderildi 🔒</div>`
          : html`<button class=${paid ? 'pill on' : 'primary'} onClick=${toggle}>${paid ? 'Ödenmedi yap' : 'Ödendi işaretle'}</button>`}
      </div>
    <//>`;
}

// ---------- Bakiye özeti ----------

/** Nakit bakiyenin dökümü. Hesaplaşma satırı, ortak kalemlerin mahsuplaşmış net tutarıdır. */
function nakitBreakdown(rows, uid, m, income, members) {
  const card = cardFor(rows, uid, m);
  const cardPaid = card ? Number(card.amount) || 0 : 0;
  // Bu ay ve sonrası: ekstrenin asgarisi en az ödenecek sayılır; daha fazla ödendiyse ödenen. Geçmiş aylarda ödenen esastır.
  const cardMin = uid === SAL.uid && m >= thisMonth() ? cardMinFor(SAL.fin, m) : null;
  const cardAmt = Math.max(cardPaid, cardMin || 0);
  const res = { income, cardAmt, cardPaid, cardMin, expense: 0, installment: 0, fixed: 0, meHalf: 0, pHalf: 0, items: { expense: [], installment: [], fixed: [] } };
  const items = [
    ...rows.expenses.filter(e => bm(e.date) === m && !coveredByCard(e, uid, card, 'expenses')).map(it => ({ it, kind: 'expense', amt: Number(it.amount) || 0 })),
    ...rows.installments.filter(i => inst.active(i, m) && !coveredByCard(i, uid, card)).map(it => ({ it, kind: 'installment', amt: Number(it.monthly_amount) || 0 })),
    ...rows.fixed_payments.filter(f => !coveredByCard(f, uid, card, 'fixed_payments')).map(it => ({ it, kind: 'fixed', amt: Number(it.amount) || 0 })),
  ];
  items.forEach(({ it, kind, amt }) => {
    if (!it.shared) { if (it.payer_id === uid) { res[kind] += amt; res.items[kind].push({ it, amt }); } return; }
    if (it.payer_id === uid) { res[kind] += amt; res.items[kind].push({ it, amt }); if (it.split === 'half') res.meHalf += amt; }
    else if (it.split === 'half') res.pHalf += amt;
  });
  // Hesaplaşma ekranındaki ayın tutarı o ayın 5'inde ödenir: aynı ayın nakdinden düşer.
  // Gönderildi/alındı işaretlendiyse kayıttaki tutar esas alınır; yoksa kalemlerden hesaplanır.
  // Ekim 2026 öncesi aylar uygulamada takip edilmedi; onların hesaplaşması sayılmaz.
  const rec = (rows.settlements || []).find(x => x.month === m);
  const prevDone = !!(rec?.sent_at || rec?.received_at);
  const sCur = m >= '2026-10' ? settlementFor(rows, members || [], m) : null;
  const settleIn = prevDone
    ? (rec.from_id === uid ? -Number(rec.amount) : rec.to_id === uid ? Number(rec.amount) : 0) || 0
    : sCur && sCur.amount >= 1 ? (sCur.from === uid ? -sCur.amount : sCur.amount) : 0;
  // Hesaplaşma dışında doğrudan gönderilen ortak harcama payları da bu ayın nakdinde
  const direct = sumBy(sCur?.sentDirect || [], x => (x.payer === uid ? x.debt : -x.debt));
  res.settleIn = Math.round(settleIn * 100) / 100;
  res.settle = Math.round((settleIn + direct) * 100) / 100;
  const c = carryFor(rows, uid, m);
  res.carry = c ? Number(c.amount) || 0 : 0;
  res.left = income - cardAmt - res.expense - res.installment - res.fixed + res.settle + res.carry;
  // Henüz ödenmedi: tiklenmemiş kendi nakit kalemlerim + henüz gönderilmemiş hesaplaşma borcum
  const settleOwed = settleIn < 0 && !prevDone ? -settleIn : 0;
  const unpaidItems = ['expense', 'installment', 'fixed'].flatMap(k => res.items[k]).filter(({ it }) => !isPaid(it, it.date ? bm(it.date) : m, uid));
  // Kart ödemesinin asgariye kalan kısmı da henüz bankadan çıkmadı
  const cardRest = Math.round((cardAmt - cardPaid) * 100) / 100;
  res.unpaidList = [
    ...(settleOwed >= 0.01 ? [{ name: 'Hesaplaşma · gönderilecek', amt: settleOwed }] : []),
    ...(cardRest >= 0.01 ? [{ name: 'Kart ödemesi · asgariye kalan', amt: cardRest, card: true }] : []),
    ...unpaidItems.filter(({ amt }) => amt > 0).map(({ it, amt }) => ({ name: it.name, amt })),
  ];
  res.unpaid = Math.round(sumBy(res.unpaidList, x => x.amt) * 100) / 100;
  // Gelecek ama henüz gelmemiş: eşten gelecek hesaplaşma
  res.pendingIn = settleIn > 0 && !prevDone ? Math.round(settleIn * 100) / 100 : 0;
  res.out = cardAmt + res.expense + res.installment + res.fixed + Math.max(0, -res.settle);
  return res;
}

/** Kullanılan limit: bankadan girilen + bilgi tarihinden sonraki kart harcamaları − bilgi tarihinden sonraki kart ödemeleri */
function cardUsedNowFor(fin, rows, uid) {
  const usedAt = fin.card_used_at ? String(fin.card_used_at).slice(0, 10) : null;
  const newSpend = usedAt ? sumBy(rows.expenses.filter(e => e.payer_id === uid && onCardItem(e, 'expenses') && String(e.date).slice(0, 10) > usedAt), e => Number(e.amount) || 0) : 0;
  const paidSince = usedAt ? sumBy((rows.card_payments || []).filter(c => c.owner_id === uid && c.created_at && new Date(c.created_at).toLocaleDateString('sv-SE') > usedAt), c => Number(c.amount) || 0) : 0;
  return (Number(fin.card_used) || 0) + newSpend - paidSince;
}

/** Açılır grup: başlık ve toplam; dokununca aşağı açılır */
const OzetGroup = ({ id, title, total, open, onToggle, children, sign = 'out', note }) => {
  const v = Number(total) || 0;
  // Giden kalemlerde eksi tutar (gelen para, bakiye eşitleme) artı görünür
  const sv = sign === 'in' ? signed(v, true) : sign === 'auto' ? signed(v, v >= 0) : signed(-v);
  return html`
    <div class="group" id=${id ? `og-${id}` : undefined}>
      <button class="group-head fold" onClick=${onToggle} aria-expanded=${open}>
        <span><span class=${'chev' + (open ? ' open' : '')}>›</span>${title}${note && html`<small class="g-note">${note}</small>`}</span>
        <span class=${'g-total ' + sv.tone}>${sv.text}</span>
      </button>
      ${open && html`<div class="card">${children}</div>`}
    </div>`;
};

/** Kayıt satırı: dokununca hemen altında detay açılır */
function OzetItem({ ctx, m, it, table, kind, amt, open, onToggle, sign = 'out', status, onCardView }) {
  const { uid, names } = ctx;
  const paid = isPaid(it, m);
  const paidBy = it.payer_id === uid ? 'sen ödedin' : `${names[it.payer_id] || 'eşin'} ödedi`;
  const started = kind === 'installment' ? it.first_month : kind === 'expense' ? it.date : it.created_at;
  return html`
    <div>
      <button class="item" onClick=${onToggle}>
        <span class="grow"><span class="title">${it.name}</span>
          <span class="sub">${[
            kind === 'installment' && `${inst.remaining(it, m)} taksit kaldı`,
            // Kart ekranında hepsi kartla; ödeme şekli yazılmaz
            !onCardView && (onCardItem(it, table) ? 'kredi kartı' : 'nakit'),
            it.shared && `ortak, ${paidBy}`,
            status && html`<${Chip} status=${status} />`,
          ].filter(Boolean).flatMap((x, i) => (i ? [' · ', x] : [x]))}</span></span>
        <span class=${'amt ' + (sign === 'in' ? signed(amt, true) : signed(-amt)).tone}>${(sign === 'in' ? signed(amt, true) : signed(-amt)).text}</span>
      </button>
      ${open && html`<div class="detail-inline">
        <div class="row pad"><span>Ne zaman açıldı</span><b>${fmtDate(started)}</b></div>
        ${kind === 'installment' && html`<div class="row pad"><span>Kaç ay kaldı</span><b>${inst.remaining(it, m)} / ${inst.total(it)} taksit</b></div>`}
        ${kind === 'installment' && html`<div class="row pad"><span>Son taksit</span><b>${shortMonth(inst.last(it))}</b></div>`}
        ${status !== null && html`<div class="row pad"><span>${monthName(m)}</span><b class=${(status || {}).tone || (paid ? 'pos' : 'warn')}>${status ? status.text : paid ? 'Ödendi ✓' : 'Ödenmedi'}</b></div>`}
      </div>`}
    </div>`;
}

/** Bu Ay'ın altındaki döküm: nakit ya da kart tarafının grupları. Üstteki satırın okuyla gelinen grup açılır ve görünür olur. */
function OzetGroups({ ctx, m, view, focus }) {
  const { rows, uid, fin, members, names } = ctx;
  const [groupOpen, setGroupOpen] = useState({});
  const [itemOpen, setItemOpen] = useState(null);
  useEffect(() => {
    if (!focus?.key) return;
    setGroupOpen(g => ({ ...g, [focus.key]: true }));
    // Sadece sayfayı dikey kaydır (scrollIntoView kaydırmalı nakit/kart alanını yatay da kaydırıyordu)
    setTimeout(() => {
      const el = document.getElementById(`og-${focus.key}`);
      if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 12 });
    }, 120);
  }, [focus]);
  const b = nakitBreakdown(rows, uid, m, Number(fin.income) || 0, members);
  const sCur = settlementFor(rows, members, m);
  const cards = cardItems(rows, uid, m);
  const who = id => (id === uid ? 'Sen' : names[id] || 'Eşin');
  const paidBy = id => (id === uid ? 'sen ödedin' : `${names[id] || 'eşin'} ödedi`);
  const toggleGroup = k => setGroupOpen({ ...groupOpen, [k]: !groupOpen[k] });
  // Tutarı 0 ve içi boş grup gösterilmez
  const g = (k, title, total, children, sign, empty, note) => (!Math.round((Number(total) || 0) * 100) && empty ? null
    : html`<${OzetGroup} id=${k} sign=${sign} title=${title} total=${total} note=${note} open=${!!groupOpen[k]} onToggle=${() => toggleGroup(k)}>${children}<//>`);
  // Ödendi bilgisi: nakit kalemler bankada çıkınca, kartla aylık ödemeler kartta görülünce (banka SMS'i eşleşince) işaretlenir.
  // Kartla taksitler ve kart harcamaları zaten kartta olduğundan etiket almaz.
  const PAID = { text: 'ödendi ✓', tone: 'pos' }, UNPAID = { text: 'ödenmedi', tone: 'warn' };
  const SEEN = { text: 'kartta görüldü ✓', tone: 'pos' }, WAIT = { text: 'kartta bekleniyor', tone: 'warn' };
  const cashStatus = x => (isPaid(x.it, m) ? PAID : UNPAID);
  const unpaidNote = list => { const n = list.filter(x => !isPaid(x.it, m)).length; return n ? `${n} ödenmedi` : null; };
  const itemKey = (k, id) => `${k}:${id}`;
  const itemsOf = (k, list, table, kind) => list.map(x => ({ ...x, table, kind, key: itemKey(k, x.it.id) }));
  const renderItems = (list, status = cashStatus) => list.map(x => html`<${OzetItem} key=${x.key} ctx=${ctx} m=${m} it=${x.it} table=${x.table}
    kind=${x.kind} amt=${x.amt ?? x.amount} sign=${x.sign || 'out'} status=${status && status(x)} onCardView=${view === 'kart'} open=${itemOpen === x.key} onToggle=${() => setItemOpen(itemOpen === x.key ? null : x.key)} />`);
  const rec = (rows.settlements || []).find(x => x.month === m);
  const settleDone = b.settleIn < 0 ? !!rec?.sent_at : !!rec?.received_at;
  const cardKind = k => cards.filter(c => c.kind === k);

  if (view === 'kart') return html`<div class="ozet-groups">
    ${g('kpay', 'Bu ay karta yaptığın ödeme', b.cardPaid, html`<div class="row pad"><span>Kart borcundan düşer, limitin açılır</span><b>${tl(b.cardPaid)}</b></div>
      ${b.cardMin != null && b.cardPaid + 0.005 < b.cardMin && html`<div class="row pad"><small class="muted">Asgari ${tl(b.cardMin)} · ${tl(Math.round((b.cardMin - b.cardPaid) * 100) / 100)} kaldı</small></div>`}`, 'in', true)}
    ${g('kfixed', 'Karttan çekilen aylık ödemeler', sumBy(cardKind('Her ay'), c => c.amount), renderItems(cardKind('Her ay').map(c => ({ ...c, key: itemKey('kfixed', c.it.id) })), x => (isPaid(x.it, m) ? SEEN : WAIT)), 'out', !cardKind('Her ay').length,
      (n => (n ? `${n} bekleniyor` : null))(cardKind('Her ay').filter(c => !isPaid(c.it, m)).length))}
    ${g('kinst', 'Karttaki taksitler', sumBy(cardKind('Taksit'), c => c.amount), renderItems(cardKind('Taksit').map(c => ({ ...c, key: itemKey('kinst', c.it.id) })), () => null), 'out', !cardKind('Taksit').length)}
    ${g('kexp', 'Kartla yapılan harcamalar', sumBy(cardKind('Harcama'), c => c.amount), renderItems(cardKind('Harcama').map(c => ({ ...c, key: itemKey('kexp', c.it.id) })), () => null), 'out', !cardKind('Harcama').length)}
    ${!cards.length && !b.cardAmt && html`<div class="card"><${Empty}>Bu ay kartla yapılan kayıt yok<//></div>`}
  </div>`;

  return html`<div class="ozet-groups">
    ${g('settle', 'Hesaplaşma', b.settleIn, html`
      ${(sCur?.lines || []).map(l => html`<div class="row pad" key=${l.id}><span>${l.name}<small class="muted"> · ${lower(l.kind)}, ${paidBy(l.payer)} · payı</small></span><b>${tl(l.debt)}</b></div>`)}
      <div class="row pad"><span>${b.settleIn >= 0 ? `Gelecek para (${who(sCur?.from)} → sen)` : `Göndereceğin para (sen → ${who(sCur?.to)})`}</span><b class=${b.settleIn >= 0 ? 'pos' : 'warn'}>${tl(Math.abs(b.settleIn))}</b></div>
      <div class="row pad"><span>Durum</span><b class=${settleDone ? 'pos' : 'warn'}>${settleDone ? (b.settleIn < 0 ? 'Gönderildi ✓' : 'Geldi ✓') : b.settleIn < 0 ? 'Gönderilmedi' : 'Henüz gelmedi'}</b></div>`, 'auto', !sCur?.lines?.length,
      Math.abs(b.settleIn) >= 1 && !settleDone ? (b.settleIn < 0 ? 'ödenmedi' : 'gelmedi') : null)}
    ${g('direct', 'Ay içinde gönderilen ortak paylar', b.settle - b.settleIn, html`
      ${(sCur?.sentDirect || []).map(l => html`<div class="row pad" key=${l.id}><span>${l.name}<small class="muted"> · ${paidBy(l.payer)} · ${l.when}</small></span><b>${tl(l.debt)}</b></div>`)}`, 'auto', !(sCur?.sentDirect || []).length)}
    ${g('card', 'Kredi kartı ödemesi', b.cardAmt, html`
      ${b.cardMin != null && html`<div class="row pad"><span>${storedMin(m) ? 'Ekstre asgari ödemesi' : 'Tahmini asgari ödeme'}<small class="muted"> · ${storedMin(m) ? 'en az bu kadar ödenmeli' : 'dönem borcunun %20\'si; ekstreyi yükleyince kesinleşir'}</small></span><b>${tl(b.cardMin)}</b></div>`}
      <div class="row pad"><span>Bu ay yaptığın kart ödemesi</span><b>${tl(b.cardPaid)}</b></div>
      ${b.cardMin != null && html`<div class="row pad"><small class="muted">${b.cardPaid + 0.005 >= b.cardMin
        ? 'Asgari karşılandı ✓ · hesapta ödediğin tutar düşülür'
        : `Hesapta asgari tutar düşülür · asgariye ${tl(Math.round((b.cardMin - b.cardPaid) * 100) / 100)} kaldı`}</small></div>`}
      ${b.cardMin != null && b.cardPaid + 0.005 < b.cardMin && m === thisMonth() && html`<div class="row pad"><button class="primary ghost small" onClick=${() => markMinPaid(ctx, m, b.cardMin)}>✓ Asgariyi ödedim</button></div>`}`, 'out', true)}
    ${g('fixed', 'Aylık ödemeler', b.fixed, renderItems(itemsOf('fixed', b.items.fixed, 'fixed_payments', 'fixed')), 'out', !b.items.fixed.length, unpaidNote(b.items.fixed))}
    ${g('installment', 'Taksitler', b.installment, renderItems(itemsOf('installment', b.items.installment, 'installments', 'installment')), 'out', !b.items.installment.length, unpaidNote(b.items.installment))}
    ${(() => { const ex = b.items.expense.filter(x => !/bakiye eşitleme/.test(x.it.name || '')); return g('expense', 'Harcamalar', sumBy(ex, x => x.amt), renderItems(itemsOf('expense', ex, 'expenses', 'expense')), 'out', !ex.length, unpaidNote(ex)); })()}
  </div>`;
}

/** Kart limiti göstergesi: kullanıldıkça çubuk yeşilden kırmızıya döner */
function CardGauge({ limit, used }) {
  const avail = Math.max(0, limit - used);
  const ratio = limit > 0 ? Math.min(1, Math.max(0, used / limit)) : 0;
  const hue = Math.round(120 * (1 - ratio));
  return html`
    <div class="ccard">
      <div class="ccard-top"><span>Kullanılabilir limit</span><span class="ccard-chip" aria-hidden="true"></span></div>
      <div class="ccard-big" style=${`color:hsl(${hue} 75% 70%)`}><${CountUp} value=${avail} /></div>
      <div>
        <div class="ccard-bar"><i style=${`transform:scaleX(${ratio.toFixed(3)})`}></i></div>
        <div class="ccard-row"><span>Kullanılan <b>${tl(used)}</b></span><span>Limit <b>${tl(limit)}</b></span></div>
      </div>
    </div>`;
}

/** Bu Ay'daki kredi kartı paneli: limit, kullanılan, kalan; satırların oku aşağıdaki ilgili gruba götürür */
function CardPanel({ ctx, m, onLimit, onCard }) {
  const { rows, uid, fin } = ctx;
  const card = cardFor(rows, uid, m);
  const cardAmt = card ? Number(card.amount) || 0 : 0;
  const limit = Number(fin.card_limit) || 0;
  const used = cardUsedNowFor(fin, rows, uid);
  const remain = Math.max(0, limit - used);
  const cards = cardItems(rows, uid, m);
  const sumKind = k => sumBy(cards.filter(c => c.kind === k), c => c.amount);
  const debtLeft = Math.max(0, (Number(fin.card_debt) || 0) - cardAmt);
  const row = (key, label, amt, sign) => {
    const s = amt == null ? { text: 'Girilmedi', tone: 'muted' } : signed(amt, sign === 'in');
    return html`
    <div class="row"><span>${label}</span>
      <span class="flow-right"><b class=${s.tone}>${s.text}</b><button class="flow-btn" aria-label="Detayını gör" onClick=${() => ctx.goOzet(key, m)}>›</button></span></div>`;
  };
  return html`
    <div class="group">
      <div class="hero card-hero">
        <${CardGauge} limit=${limit} used=${used} />
        <button class="link small" onClick=${onLimit}>💳 Kart bilgilerini güncelle</button>
      </div>
      <div class="card rows">
        <div class="row"><span>Kalan kart borcu</span><b class=${debtLeft > 0 ? 'warn' : 'pos'}>${tl(debtLeft)}</b></div>
        <div class="row"><span></span><button class="link small" onClick=${onCard}>${card ? 'Kart ödemesini düzenle' : 'Kart ödemesini gir'}</button></div>
      </div>
    </div>`;
}

/** Bu Ay'daki kategori grupları: ödenmemiş kaydı olan açık gelir */
const recSub = (x, m, uid, names) => [
  x.kind === 'expense' ? fmtDate(x.it.date) : x.kind === 'installment' ? `${inst.remaining(x.it, m)} taksit kaldı` : 'her ay',
  onCardItem(x.it, x.table) ? 'kartla' : 'nakit',
  x.it.shared ? (x.it.split === 'half' ? `ortak, ödeyen ${x.it.payer_id === uid ? 'sen' : names[x.it.payer_id] || 'eşin'}`
    : x.it.payer_id === uid ? `${x.it.split === 'other' ? `${Object.entries(names).find(([k]) => k !== uid)?.[1] || 'eşin'} harcaması` : 'senin'}, senin kartın`
    : `${x.it.split === 'other' ? 'senin harcaman' : `${names[x.it.payer_id] || 'eşin'} harcaması`}, ${names[x.it.payer_id] || 'eşin'} kartı`) : null,
].filter(Boolean).join(' · ');

function CategoryGroups({ ctx, m, side, onToggle, onOpen }) {
  const { rows, uid, names } = ctx;
  const [toggled, setToggled] = useState({});
  const onCardRec = x => x.it.payer_id === uid && onCardItem(x.it, x.table);
  // Kart tarafında tik atılmaz: kayıt, ekstresinin kart ödemesi (en az asgari) girilince ödendi görünür
  const card = side === 'kart';
  const paidOf = x => (card ? cardRecPaid(ctx, x, m) : isPaid(x.it, m));
  const groups = recordGroups(rows, uid, m).map(g => {
    const items = g.items.filter(x => card === onCardRec(x));
    return { ...g, items, total: sumBy(items, x => share(x.it, x.amt, uid)), hasUnpaid: items.some(x => !paidOf(x)) };
  });
  const isOpen = g => (g.id in toggled ? toggled[g.id] : g.hasUnpaid);
  return html`<div>
    ${groups.map(g => html`
      <div class="group" key=${g.id}>
        <button class="group-head fold" onClick=${() => setToggled({ ...toggled, [g.id]: !isOpen(g) })} aria-expanded=${isOpen(g)}>
          <span><span class=${'chev' + (isOpen(g) ? ' open' : '')}>›</span>${g.title}${g.hasUnpaid && html`<small class="g-note">ödenmemiş var</small>`}</span>
          <span>${tl(g.total)}</span>
        </button>
        ${isOpen(g) && html`<div class="card">
          ${g.items.map(x => html`<${PayRow} key=${x.it.id} title=${x.it.name} sub=${recSub(x, m, uid, names)}
            amount=${share(x.it, x.amt, uid)} full=${x.amt} paid=${paidOf(x)}
            onToggle=${card ? null : () => onToggle(x.table, x.it)} onOpen=${() => onOpen(x)} />`)}
          ${!g.items.length && html`<${Empty}>Bu ay bu grupta kayıt yok<//>`}
        </div>`}
      </div>`)}
    ${card && html`<p class="hint">Kart kayıtları elle işaretlenmez. ${monthName(m)} kart harcamaları, ${monthName(addM(m, 1))} ayında yaptığın kart ödemesini (en az asgari kadar) girince ödendi görünür.</p>`}
  </div>`;
}

// ---------- Hedefler ----------

function GoalsView({ ctx }) {
  const { rows, uid, fin, members, names, actions } = ctx;
  const goals = rows.goals || [];
  const [editing, setEditing] = useState(null);
  // Bu ay artan nakit: hedefe ayırmak için öneri
  const left = nakitBreakdown(rows, uid, thisMonth(), Number(fin.income) || 0, members).left;
  async function addMoney(g) {
    const open = Math.max(0, Number(g.target) - Number(g.saved));
    const v = parseAmount(prompt(`"${g.name}" hedefine ne kadar ekleyelim?${left > 0 ? `\nBu ay ${tl(left)} artıyor.` : ''}`, plain(Math.min(open, Math.max(0, Math.round(left))) || '')) || '');
    if (!(v > 0)) return;
    const saved = Number(g.saved) + v;
    if (await actions.patch('goals', g.id, { saved }) === false) return;
    celebrate(saved >= Number(g.target) ? 'Hedefe ulaştınız! 🎉' : `+${tl(v)} hedefe!`);
  }
  const row = g => {
    const pct = g.target ? Math.min(100, Math.round((Number(g.saved) / Number(g.target)) * 100)) : 0;
    return html`
      <div class="item tall goal" key=${g.id}>
        <div class="grow" onClick=${() => setEditing({ item: g })}>
          <div class="line"><span class="title">${g.name}</span><b class=${pct >= 100 ? 'pos' : ''}>%${pct}</b></div>
          <div class="goal-bar"><i style=${`transform:scaleX(${pct / 100})`}></i></div>
          <div class="sub">${tl(g.saved)} / ${tl(g.target)}${pct < 100 ? ` · ${tl(Number(g.target) - Number(g.saved))} kaldı` : ' · tamamlandı 🎉'}${g.shared && g.owner_id !== uid ? ` · ${names[g.owner_id] || 'eşin'} açtı` : ''}</div>
        </div>
        ${pct < 100 && html`<button class="pill on" onClick=${() => addMoney(g)}>+ Ekle</button>`}
      </div>`;
  };
  const ours = goals.filter(g => g.shared), mine = goals.filter(g => !g.shared);
  return html`
    ${left > 0 && goals.some(g => Number(g.saved) < Number(g.target)) && html`<div class="banner"><span class="banner-icon">🐷</span>
      <span class="grow"><b>Bu ay ${tl(left)} artıyor</b><span class="sub">Bir kısmını hedefe ayırmak için hedefin yanındaki "+ Ekle"ye dokun</span></span></div>`}
    <${Group} title="Ortak hedeflerimiz">
      ${ours.map(row)}
      ${!ours.length && html`<${Empty}>Tatil, ev, araba… ikinizin birlikte biriktireceği bir hedef ekleyin<//>`}
    <//>
    <${Group} title="Kendi hedeflerim">
      ${mine.map(row)}
      ${!mine.length && html`<${Empty}>Sadece senin göreceğin bir hedef ekle<//>`}
    <//>
    <button class="primary ghost" onClick=${() => setEditing({})}>+ Yeni hedef</button>
    <p class="hint">Ortak hedefi ikiniz de görür, para ekler ve düzenler. Kendi hedeflerini sadece sen görürsün.</p>
    ${editing && html`<${GoalForm} ctx=${ctx} item=${editing.item} onClose=${() => setEditing(null)} />`}`;
}

/** Abonelikler: karttan her ay çekilen ödemeleri banka SMS'lerinden bulur; tutarı değişenleri gösterir */
const SUB_BRANDS = /netflix|spotify|youtube|google|apple|icloud|disney|prime|amazon|exxen|blutv|blu tv|gain|tod|digiturk|digitürk|claude|anthropic|openai|chatgpt|microsoft|xbox|playstation|steam|tabii|mubi|storytel|duolingo|canva|adobe|dropbox|turkcell|vodafone|turk telekom|türk telekom|superonline|hepsiburada premium|trendyol plus|getir|yemeksepeti/i;
function subscriptionsOf(rows, uid) {
  const events = (rows.bank_events || []).filter(e => e.owner_id === uid && e.kind === 'card' && e.merchant)
    .sort((a, b) => (a.occurred_at < b.occurred_at ? -1 : 1));
  const groups = new Map();
  for (const e of events) {
    const k = merchantKey(e.merchant);
    if (!k) continue;
    groups.set(k, [...(groups.get(k) || []), e]);
  }
  const fixedById = Object.fromEntries((rows.fixed_payments || []).map(f => [f.id, f]));
  const list = [];
  for (const [key, evs] of groups) {
    const last = evs[evs.length - 1];
    const linked = evs.map(e => (e.matched_table === 'fixed_payments' ? fixedById[e.matched_id] : null)).filter(Boolean).pop() || null;
    const months = new Set(evs.map(e => bm(budgetDay(e.occurred_at))));
    const brand = SUB_BRANDS.test(last.merchant);
    if (!linked && months.size < 2 && !brand) continue;
    // Zam: son çekim bir önceki çekimden ya da kayıttaki tutardan farklı
    const prev = evs.length > 1 ? Number(evs[evs.length - 2].amount) : linked ? Number(linked.amount) : null;
    const changed = prev != null && Math.abs(Number(last.amount) - prev) >= 1 ? prev : null;
    list.push({ key, last, linked, months: months.size, changed, sure: !!linked || months.size >= 2 });
  }
  return list.sort((a, b) => Number(b.last.amount) - Number(a.last.amount));
}
function SubscriptionsView({ ctx }) {
  const { rows, uid, actions } = ctx;
  const subs = subscriptionsOf(rows, uid);
  const total = sumBy(subs.filter(s => s.sure), s => Number(s.last.amount));
  async function save(s) {
    const name = prompt('Aylık ödemenin adı', s.last.merchant);
    if (name == null || !name.trim()) return;
    const id = crypto.randomUUID ? crypto.randomUUID() : undefined;
    const ok = await actions.add('fixed_payments', {
      ...(id ? { id } : {}), name: name.trim(), amount: Number(s.last.amount), payer_id: uid, shared: false, split: 'half', category: 'Diğer',
      on_card: true, paid_months: [paidKey(bm(budgetDay(s.last.occurred_at)), uid)],
    });
    if (ok === false) return;
    // Sonraki ay aynı işyeri bu kayıtla eşleştirilsin
    if (id && !s.last.matched_id) await actions.patch('bank_events', s.last.id, { matched_table: 'fixed_payments', matched_id: id });
    celebrate('Aylık ödeme eklendi!');
  }
  async function update(s) {
    if (!confirm(`"${s.linked.name}" tutarı ${tl(s.linked.amount)} yerine ${tl(s.last.amount)} olsun mu?`)) return;
    if (await actions.patch('fixed_payments', s.linked.id, { amount: Number(s.last.amount) }) !== false) celebrate('Güncellendi!');
  }
  return html`
    ${subs.length > 0 && html`<div class="card hero glass"><div class="muted">Karttan her ay çekilen</div><div class="big neg"><${CountUp} value=${total} /></div>
      <div class="sub">${subs.filter(s => s.sure).length} abonelik · yılda ${tl(total * 12)}</div></div>`}
    <${Group} title="Abonelikler">
      ${subs.map(s => html`
        <div class="item" key=${s.key}>
          <span class="grow">
            <span class="title">${s.linked ? s.linked.name : s.last.merchant}</span>
            <span class="sub">${s.linked ? `aylık ödemelerinde · ${s.last.merchant}` : s.sure ? `${s.months} ayda tekrar etti` : 'abonelik olabilir'}${s.changed != null ? html` · <span class="chip wait"><i></i>${tl(s.changed)} → ${tl(s.last.amount)}</span>` : ''}</span>
          </span>
          <span class="amt neg">${tl(s.last.amount)}</span>
          ${!s.linked && html`<button class="pill on" onClick=${() => save(s)}>Kaydet</button>`}
          ${s.linked && s.changed != null && Math.abs(Number(s.linked.amount) - Number(s.last.amount)) >= 1 && html`<button class="pill on" onClick=${() => update(s)}>Güncelle</button>`}
        </div>`)}
      ${!subs.length && html`<${Empty}>Henüz bulunan abonelik yok. Kart SMS'leri geldikçe her ay tekrar eden çekimler burada çıkar<//>`}
    <//>
    <p class="hint">Liste kart harcaması SMS'lerinden çıkar. İki farklı ayda aynı işyerinden çekim olunca abonelik sayılır; Netflix, Youtube gibi bilinen servisler ilk çekimde görünür. "Kaydet" ile aylık ödemelerine eklenir, sonraki ay otomatik eşleşir.</p>`;
}

/** Maaş günü: maaş bankadan görülmediyse "Maaş geldi" ile yeni aya elle geçilir; aynı gün geri alınabilir */
function SalaryCard({ ctx }) {
  const d = today(), m = d.slice(0, 7);
  if (m < PERIOD_START || d !== payday(m)) return null;
  const prefs = ctx.members.find(x => x.user_id === ctx.uid)?.notify_prefs || {};
  const manual = prefs.salary_at?.[m];
  const arrived = thisMonth() === m;
  async function mark() {
    if (!confirm(`Maaşın yattı mı?\n\n${monthName(m)} bütçesine geçilir; bundan sonra girdiğin kayıtlar ${monthName(m)} ayına yazılır.`)) return;
    await ctx.savePrefs({ ...prefs, salary_at: { ...(prefs.salary_at || {}), [m]: new Date().toISOString() } });
    celebrate('Maaş geldi! 🎉');
  }
  async function undo() {
    if (!confirm('"Maaş geldi" geri alınsın mı? Maaş bankadan görülene kadar önceki ay gösterilir.')) return;
    const { [m]: _, ...rest } = prefs.salary_at || {};
    await ctx.savePrefs({ ...prefs, salary_at: rest });
  }
  if (arrived && !manual) return null;
  return html`<div class="card">
    ${arrived
      ? html`<div class="item"><span class="menu-icon">💼</span><span class="grow"><span class="title">Maaş geldi ✓</span><span class="sub">${whenShort(manual)} · elle işaretlendi, ${monthName(m)} bütçesindesin</span></span>
          <button class="link" onClick=${undo}>Geri al</button></div>`
      : html`<button class="item menu-item" onClick=${mark}>
          <span class="menu-icon">💼</span>
          <span class="grow"><span class="title">Maaş geldi</span><span class="sub">Bugün maaş günü; maaş bankadan görülmedi. Yattıysa dokun, ${monthName(m)} ayına geçilsin</span></span>
          <span class="chev-r">›</span></button>`}
  </div>`;
}

/** Taksit takvimi: önümüzdeki aylarda taksit yükü ve biten taksitler */
function InstallmentCalendar({ ctx }) {
  const { rows, uid } = ctx;
  // Ayın altında taksitler: dokununca açılır; bu ay açık başlar
  const [open, setOpen] = useState(() => new Set([thisMonth()]));
  const flip = m => setOpen(o => { const n = new Set(o); n.has(m) ? n.delete(m) : n.add(m); return n; });
  const now = thisMonth();
  const mineOf = i => share(i, Number(i.monthly_amount) || 0, uid);
  const active = rows.installments.filter(i => inst.last(i) >= now && mineOf(i) > 0);
  const end = active.reduce((m, i) => (inst.last(i) > m ? inst.last(i) : m), now);
  const months = [];
  for (let m = now; m <= end && months.length < 36; m = addM(m, 1)) {
    const load = sumBy(active.filter(i => inst.active(i, m)), mineOf);
    const ending = active.filter(i => inst.last(i) === m);
    // O ay ödenen her taksit: kaçıncı taksit, ne kadar tamamlandı. Önce bitenler, sonra bitmeye yakın olanlar.
    const items = active.filter(i => inst.active(i, m)).map(i => {
      const n = inst.total(i), k = diffM(inst.first(i), m) + 1;
      return { i, n, k, amt: mineOf(i), last: k === n };
    }).sort((a, b) => (b.k / b.n - a.k / a.n) || b.amt - a.amt);
    const starting = active.filter(i => inst.first(i) === m && m !== now);
    months.push({ m, load, ending, items, starting, relief: sumBy(ending, mineOf) });
  }
  const max = Math.max(1, ...months.map(x => x.load));
  const first = months[0]?.load || 0;
  const free = months.find(x => x.load < 1);
  return html`
    <div class="card hero glass">
      <div class="muted">Bu ay taksitlere giden (senin payın)</div>
      <div class="big neg"><${CountUp} value=${first} /></div>
      <div class="sub">${!active.length ? 'Devam eden taksit yok 🎉' : free ? `${monthName(free.m)} itibarıyla taksitsizsiniz` : `Son taksit ${monthName(end)}`}</div>
    </div>
    <${Group} title="Ay ay taksit yükü">
      ${months.map(x => html`
        <div class="cal-row" key=${x.m}>
          <button class="cal-head" onClick=${() => flip(x.m)} aria-expanded=${open.has(x.m)}>
            <div class="line"><span class="title"><span class=${'chev' + (open.has(x.m) ? ' open' : '')}>›</span>${shortMonth(x.m)}<small class="muted"> · ${x.items.length} taksit</small></span><b>${tl(x.load)}</b></div>
            <div class="goal-bar"><i style=${`transform:scaleX(${x.load / max})`}></i></div>
            ${x.ending.length > 0 && html`<div class="sub">🎉 ${x.ending.map(i => i.name).join(', ')} bitiyor · sonraki ay ${tl(x.relief)} rahatlarsınız</div>`}
            ${x.starting.length > 0 && html`<div class="sub">🆕 ${x.starting.map(i => i.name).join(', ')} başlıyor · ${tl(sumBy(x.starting, mineOf))}</div>`}
          </button>
          ${open.has(x.m) && html`<div class="cal-items">
            ${x.items.map(t => html`<div class=${'cal-item' + (t.last ? ' last' : '')} key=${t.i.id}>
              <div class="line"><span>${t.i.name}<small class="muted"> · ${t.k}/${t.n}</small></span><b>${tl(t.amt)}</b></div>
              <div class="goal-bar thin"><i style=${`transform:scaleX(${t.k / t.n})`}></i></div>
              <div class="sub">${t.last ? `🎉 Son taksit · sonraki ay ${tl(t.amt)} rahatlarsınız` : `${t.n - t.k} taksit kaldı · ${monthName(inst.last(t.i))} bitiyor`}</div>
            </div>`)}
          </div>`}
        </div>`)}
      ${!months.length && html`<${Empty}>Devam eden taksit yok<//>`}
    <//>
    <p class="hint">Tutarlar senin payın: ortak taksitlerin yarısı, kendi taksitlerinin tamamı. Ayın çubuğu en yüklü aya göre; taksitlerin çubuğu kaçıncı taksitte olduğunu gösterir. Aya dokununca taksitleri açılır.</p>`;
}

function GoalForm({ ctx, item, onClose }) {
  const [name, setName] = useState(item?.name || '');
  const [target, setTarget] = useState(Number(item?.target || 0));
  const [saved, setSaved] = useState(Number(item?.saved || 0));
  const [shared, setShared] = useState(item ? !!item.shared : ctx.members.length > 1);
  async function save() {
    if (!name.trim() || !(target > 0)) return;
    const row = { name: name.trim(), target, saved, shared };
    const ok = item ? await ctx.actions.patch('goals', item.id, row) : await ctx.actions.add('goals', row);
    if (ok !== false) onClose();
  }
  async function remove() {
    if (!confirm(`"${item.name}" hedefi silinsin mi?`)) return;
    await ctx.actions.del('goals', item.id);
    onClose();
  }
  return html`
    <${Sheet} title=${item ? 'Hedefi düzenle' : 'Yeni hedef'} onClose=${onClose}
      right=${html`<button class="link strong" onClick=${save}>Kaydet</button>`}>
      <div class="card form">
        <label class="field"><input placeholder="Hedef (ör. Tatil, Araba)" value=${name} onInput=${e => setName(e.target.value)} /></label>
        <label class="field"><span>Hedef tutar</span><${MoneyInput} value=${target} onInput=${setTarget} /></label>
        <label class="field"><span>Şu an biriken</span><${MoneyInput} value=${saved} onInput=${setSaved} /></label>
      </div>
      ${ctx.members.length > 1 && html`<div class="card form"><label class="field toggle">
        <span>Ortak hedef<small>İkiniz de görür, para ekler ve düzenler</small></span>
        <input type="checkbox" checked=${shared} onChange=${e => setShared(e.target.checked)} />
      </label></div>`}
      ${item && html`<button class="danger" onClick=${remove}>Sil</button>`}
    <//>`;
}

// ---------- Devir ----------

function CarrySheet({ ctx, ask, onClose }) {
  const { actions } = ctx;
  const [busy, setBusy] = useState(false);
  const markAsked = () => { try { sessionStorage.setItem(`tf-carry-asked-${ask.now}`, '1'); } catch { /* yok say */ } };
  async function answer(amount) {
    setBusy(true);
    const ok = await actions.add('carryovers', { month: ask.now, amount });
    markAsked();
    if (ok !== false) onClose();
    setBusy(false);
  }
  return html`
    <${Sheet} title="📅 Devir" onClose=${() => { markAsked(); onClose(); }}>
      <div class="card hero center-text">
        <div class="muted">${monthName(ask.prev)} ayından kalan nakit bakiyen</div>
        <div class="big pos">${tl(ask.amount)}</div>
        <p class="hint">Bu tutarı ${monthName(ask.now)} ayının nakit bakiyesine ekleyelim mi?</p>
        <button class="primary" disabled=${busy} onClick=${() => answer(ask.amount)}>Devret</button>
        <button class="link small" disabled=${busy} onClick=${() => answer(0)}>Devretme</button>
      </div>
    <//>`;
}

// ---------- Bildirimler ----------

/** Eşe gidecek bildirim; şahsi kayıtlar için null (onlar gizli kalır) */
function notifyText(table, r, who) {
  if (table === 'wishlist') return { type: 'wish', title: '🛋️ Alacaklara eklendi', body: `${who}: ${r.name}${Number(r.price) ? ` · ${tl(r.price)}` : ''}` };
  if (!r.shared) return null;
  if (table === 'expenses') return { type: 'shared', title: '🛍️ Yeni ortak harcama', body: `${who}: ${r.name} · ${tl(r.amount)}` };
  if (table === 'installments') return { type: 'shared', title: '💳 Yeni ortak taksit', body: `${who}: ${r.name} · ${tl(r.monthly_amount)} × ${inst.total(r)} ay` };
  if (table === 'fixed_payments') return { type: 'shared', title: '🔁 Yeni ortak aylık ödeme', body: `${who}: ${r.name} · ${tl(r.amount)}` };
  return null;
}

function b64ToBytes(b64) {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, c => c.charCodeAt(0));
}

function PushSettings() {
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const [state, setState] = useState(supported ? Notification.permission : 'unsupported');
  const [busy, setBusy] = useState(false);

  async function enable() {
    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      setState(perm);
      if (perm !== 'granted') return;
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription())
        || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC_KEY) }));
      await api.savePush(sub.toJSON());
      celebrate('Bildirimler açık!');
    } catch (err) {
      alert('Bildirim açılamadı: ' + err.message);
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    try {
      const r = await api.notify({ test: true });
      if (!r?.sent) alert('Bu cihaz için kayıt bulunamadı. Önce "Yenile" deyip tekrar dene.');
    } catch (err) {
      alert('Test gönderilemedi: ' + err.message);
    } finally {
      setBusy(false);
    }
  }

  let content;
  if (DEMO || !VAPID_PUBLIC_KEY) content = html`<div class="row pad"><span class="muted">Supabase kurulunca açılır</span></div>`;
  else if (!supported) content = html`<div class="row pad"><span class="muted">${standalone ? 'Bu cihaz bildirim desteklemiyor (iOS 16.4+ gerekir)' : 'Önce Safari → Paylaş → Ana Ekrana Ekle, sonra oradan açın'}</span></div>`;
  else if (state === 'denied') content = html`<div class="row pad"><span class="muted">Kapalı. Ayarlar → Bildirimler bölümünden açabilirsiniz.</span></div>`;
  else content = html`<div class="row pad"><span>${state === 'granted' ? 'Bu cihazda açık ✓' : 'Eşin ortak bir şey ekleyince haber ver'}</span>
    <button class="pill on" disabled=${busy} onClick=${enable}>${state === 'granted' ? 'Yenile' : 'Aç'}</button></div>
    ${state === 'granted' && html`<div class="row pad"><span>Kurulumu dene</span>
      <button class="pill on" disabled=${busy} onClick=${sendTest}>Bana test gönder</button></div>`}`;

  return html`<${Group} title="Bildirimler">${content}<//>`;
}

function ExitShowSheet({ onClose }) {
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true); setMsg('');
    try {
      await exitShowMode(pw);
      location.reload();
    } catch {
      setMsg('Şifre hatalı');
      setBusy(false);
    }
  }
  return html`
    <${Sheet} title="Gerçek verilere dön" onClose=${onClose}>
      <form onSubmit=${submit}>
        <div class="card form">
          <label class="field"><input type="password" autocomplete="current-password" placeholder="Hesap şifren" value=${pw} onInput=${e => setPw(e.target.value)} required autofocus /></label>
        </div>
        <button class="primary" type="submit" disabled=${busy || !pw}>Çık</button>
        ${msg && html`<p class="hint center">${msg}</p>`}
      </form>
    <//>`;
}

// ---------- Giriş & kurulum ----------

function AuthScreen({ onDone }) {
  const [mode, setMode] = useState('in');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setMsg('');
    try {
      const s = mode === 'in' ? await api.signIn(email.trim(), pw) : await api.signUp(email.trim(), pw);
      if (s) onDone();
      else setMsg('E-postana gelen onay linkine tıkla, sonra buradan giriş yap.');
    } catch (err) {
      setMsg(err.message.includes('Invalid login') ? 'E-posta ya da şifre hatalı' : err.message);
    }
    setBusy(false);
  }

  return html`
    <div class="welcome">
      <div class="logo">🏡</div>
      <h1>${APP_NAME}</h1>
      <p class="muted">Taksitler, ödemeler, alışveriş</p>
      <${Seg} value=${mode} onChange=${setMode} options=${[['in', 'Giriş yap'], ['up', 'Hesap aç']]} />
      <form class="card form" onSubmit=${submit}>
        <label class="field"><input type="email" autocomplete="email" placeholder="E-posta" value=${email} onInput=${e => setEmail(e.target.value)} required /></label>
        <label class="field"><input type="password" autocomplete=${mode === 'in' ? 'current-password' : 'new-password'} placeholder="Şifre (en az 6 karakter)" value=${pw} onInput=${e => setPw(e.target.value)} required minlength="6" /></label>
        <button class="primary" type="submit" disabled=${busy}>${mode === 'in' ? 'Giriş yap' : 'Hesap aç'}</button>
      </form>
      ${msg && html`<p class="hint center">${msg}</p>`}
    </div>`;
}

function SetupScreen({ onDone }) {
  const [name, setName] = useState('');
  const [mode, setMode] = useState('create');
  const [code, setCode] = useState('');
  const [family, setFamily] = useState(APP_NAME);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setMsg('');
    try {
      if (mode === 'create') {
        const h = await api.rpc('create_household', { p_name: family, p_display_name: name.trim() });
        const seed = Object.entries(DEFAULT_SHOPPING).flatMap(([category, names]) => names.map(n => ({ household_id: h.id, name: n, category })));
        await api.insert('shopping_items', seed);
      } else {
        await api.rpc('join_household', { p_code: code, p_display_name: name.trim() });
      }
      onDone();
    } catch (err) {
      setMsg(err.message);
      setBusy(false);
    }
  }

  return html`
    <div class="welcome">
      <div class="logo">👋</div>
      <h1>Hoş geldin</h1>
      <form onSubmit=${submit}>
        <div class="card form">
          <label class="field"><input placeholder="Adın" value=${name} onInput=${e => setName(e.target.value)} required /></label>
        </div>
        ${!DEMO && html`<${Seg} value=${mode} onChange=${setMode} options=${[['create', 'Aile oluştur'], ['join', 'Davet koduyla katıl']]} />`}
        <div class="card form">
          ${mode === 'create'
            ? html`<label class="field"><span>Aile adı</span><input value=${family} onInput=${e => setFamily(e.target.value)} /></label>`
            : html`<label class="field"><input placeholder="Davet kodu" value=${code} onInput=${e => setCode(e.target.value.toUpperCase())} required /></label>`}
        </div>
        <button class="primary" type="submit" disabled=${busy || !name.trim()}>Devam</button>
      </form>
      ${mode === 'create' && html`<p class="hint center">Eşin daha sonra davet koduyla aynı aileye katılır.</p>`}
      ${msg && html`<p class="hint center">${msg}</p>`}
    </div>`;
}

// ---------- Birleşik sekmeler ----------

/** Alışveriş sekmesi: üstte Market / Alacaklar seçimi */
function ListsScreen({ ctx }) {
  const [part, setPartState] = useState(() => { try { return localStorage.getItem('tf-lists') || 'shop'; } catch { return 'shop'; } });
  const setPart = v => { setPartState(v); window.scrollTo(0, 0); try { localStorage.setItem('tf-lists', v); } catch { /* yok say */ } };
  const open = ctx.rows.shopping_items.filter(i => i.in_list && !i.checked);
  const listCount = open.filter(i => !i.owner_id).length;
  const mineCount = open.filter(i => i.owner_id === ctx.uid).length;
  const wishCount = ctx.rows.wishlist.filter(w => !w.bought).length;
  const n = c => (c ? ` (${c})` : '');
  return html`
    <header class="top"><h1>Alışveriş</h1></header>
    <${Seg} value=${part} onChange=${setPart}
      options=${[['shop', `🛒 Market${n(listCount)}`], ['mine', `👤 Kişisel${n(mineCount)}`], ['wish', `🛋️ Alacaklar${n(wishCount)}`]]} />
    ${part === 'wish' ? html`<${WishScreen} ctx=${ctx} embedded />`
      : html`<${ShoppingScreen} ctx=${ctx} embedded personal=${part === 'mine'} key=${part} />`}`;
}

/** Hesaplaşma sekmesi */
function SettleScreen({ ctx }) {
  return html`
    <header class="top"><h1>Hesaplaşma</h1></header>
    <${SettleView} ctx=${ctx} />`;
}

// ---------- Uygulama ----------

const TABS = [
  ['shop', 'Alışveriş', '🛒'],
  ['settle', 'Hesaplaşma', '💸'],
  ['month', 'Özet', null],
  ['records', 'Kayıtlar', '🗂️'],
  ['money', 'Ben', '👤'],
];

/** Bu Ay sekmesinin simgesi: bugünün ayı ve günü */
const TodayIcon = () => {
  const d = new Date();
  return html`<span class="cal"><span class="cal-m">${AYLAR[d.getMonth()].slice(0, 3).toLocaleUpperCase('tr')}</span><span class="cal-d">${d.getDate()}</span></span>`;
};

/** Her sekmede duran, sürüklenebilir "Harcama ekle" butonu */
const fabPrefs = () => {
  try { return { locked: localStorage.getItem('tf-fab-lock') === '1' }; }
  catch { return { locked: false }; }
};

// ---------- Banka e-postalarından gelen harcamalar ----------

const localDay = t => new Date(t).toLocaleDateString('sv-SE');
const whenShort = t => new Date(t).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Banka hareketinin eşleşebileceği kayıtlar: tutarı en yakın olan üstte.
 *  Kart: benim kart/harcama kayıtlarım. Giden para: nakit kayıtlarım + göndereceğim hesaplaşma. Gelen para: alacağım hesaplaşma. */
function matchCandidates(ctx, ev) {
  const { rows, uid, members } = ctx;
  const day = budgetDay(ev.occurred_at);
  const m = bm(day);
  const from = localDay(Date.parse(day) - 40 * 86400000);
  const to = localDay(Date.parse(day) + 10 * 86400000);
  const used = new Set((rows.bank_events || []).filter(e => e.status === 'matched' && e.id !== ev.id && (e.matched_table === 'expenses' || bm(budgetDay(e.occurred_at)) === m)).map(e => e.matched_id));
  // Ekim 2026 öncesi aylar takip edilmedi; onların hesaplaşması önerilmez
  const settles = [addM(m, -1), m, addM(m, 1)].filter(month => month >= '2026-10').map(month => {
    const st = settlementFor(rows, members, month);
    const rec = rows.settlements.find(x => x.month === month);
    const mine = ev.kind === 'out' ? st?.from === uid && !rec?.sent_at : st?.to === uid && !rec?.received_at;
    return st && st.amount >= 1 && mine
      ? { it: { id: `s-${month}`, name: `Hesaplaşma · ${monthName(month)}` }, table: 'settlements', month, kind: ev.kind === 'out' ? 'Gönderilecek hesaplaşma' : 'Gelecek hesaplaşma', amount: st.amount, sub: `ödeme günü 5 ${AYLAR[Number(month.slice(5, 7)) - 1]}` }
      : null;
  }).filter(Boolean);
  if (ev.kind === 'in') return settles;
  const cash = ev.kind === 'out';
  // Daha önce aynı işyerinden gelen hareket hangi kayıtla eşleştirildiyse o kayıt öne çıkar (ör. her ay YOUTUBE → "Youtube")
  const key = merchantKey(ev.merchant);
  const learned = new Set(key ? (rows.bank_events || []).filter(e => e.id !== ev.id && e.matched_id && merchantKey(e.merchant) === key).map(e => e.matched_id) : []);
  const list = [
    ...rows.expenses.filter(e => e.payer_id === uid && Number(e.amount) > 0 && e.date >= from && e.date <= to
      && (cash ? !e.on_card && !isPaid(e, bm(e.date), uid) : true))
      .map(it => ({ it, table: 'expenses', kind: 'Harcama', amount: Number(it.amount), sub: fmtDate(it.date) })),
    ...rows.fixed_payments.filter(f => f.payer_id === uid && !isPaid(f, m, uid) && (cash ? !onCardItem(f, 'fixed_payments') : true))
      .map(it => ({ it, table: 'fixed_payments', kind: 'Her ay', amount: Number(it.amount), sub: monthName(m) })),
    ...rows.installments.filter(i => i.payer_id === uid && inst.active(i, m) && (cash ? !onCardItem(i) && !isPaid(i, m, uid) : !isPaid(i, m, uid)))
      .map(it => ({ it, table: 'installments', kind: 'Taksit', amount: Number(it.monthly_amount), sub: `${inst.remaining(it, m)} taksit kaldı` })),
  ].filter(c => c.table !== 'expenses' || !used.has(c.it.id));
  // Aylık ödeme ve taksit "bu ay ödendi mi" ile süzülüyor; başka bir hareketle eşleşmiş olması (ör. eşleşme sonradan
  // geri alındı, tutar farklı geldi) onu listeden gizlememeli. Kartta beklenen aylık ödemeler listeden hiç düşmez.
  const words = lower(ev.merchant || '').split(/[^a-zçğıöşü0-9]+/).filter(w => w.length >= 3);
  const named = c => words.some(w => lower(c.it.name || '').split(/[^a-zçğıöşü0-9]+/).includes(w));
  // Öneri gücü: 3 = daha önce bu işyeriyle eşleştirildi, 2 = adı işyerinde geçiyor, 1 = tutar birebir aynı
  const score = c => (learned.has(c.it.id) ? 3 : named(c) ? 2 : Math.abs(c.amount - ev.amount) < 0.01 ? 1 : 0);
  const sorted = [...(cash ? settles : []), ...list].map(c => ({ ...c, score: score(c) }))
    .sort((a, b) => b.score - a.score || Math.abs(a.amount - ev.amount) - Math.abs(b.amount - ev.amount));
  const shown = sorted.slice(0, 15);
  const waiting = cash ? [] : sorted.slice(15).filter(c => c.table === 'fixed_payments' && onCardItem(c.it, 'fixed_payments'));
  return [...shown, ...waiting];
}
/** İşyeri adının sabit kısmı: harf dışını at, ilk 14 harf ("YOUTUBE GOOGLE 0412" → "youtubegoogle") */
const merchantKey = s => (s ? lower(s).replace(/[^a-zçğıöşü]/g, '').slice(0, 14) : '');

const BANK_KIND = { card: '💳 Kart harcaması', out: '↗️ Giden para', in: '↙️ Gelen para' };

/** Uygulama açılınca ekranın ortasında: bankadan gelen ve henüz işlenmemiş hareketler, birer birer */
function BankInboxSheet({ ctx, events, onNew, onClose }) {
  const { fin, actions } = ctx;
  const [idx, setIdx] = useState(0);
  const [open, setOpen] = useState(false);
  useEffect(() => { lockScroll(); return unlockScroll; }, []);
  const i = Math.min(idx, events.length - 1);
  const ev = events[i];
  const go = n => { setIdx(n); setOpen(false); };
  const done = (e, p) => { setOpen(false); return actions.patch('bank_events', e.id, p); };
  // Çift dokunma koruması: işlem sürerken ve bittikten sonra kısa bir süre (sıradaki hareket ekrana gelirken) dokunuşlar yok sayılır
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const once = fn => async (...a) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try { await fn(...a); } finally { setTimeout(() => { busyRef.current = false; setBusy(false); }, 700); }
  };
  if (!ev) return null;

  async function match(c) {
    const day = budgetDay(ev.occurred_at);
    if (c.table === 'settlements') {
      const kind = ev.kind === 'out' ? 'sent' : 'received';
      if (!confirm(`${c.it.name} ${kind === 'sent' ? '"Gönderildi"' : '"Alındı"'} olarak işaretlensin mi?${Math.abs(c.amount - ev.amount) >= 1 ? `\n\nHesaplaşma ${tl(c.amount)}, bankadaki tutar ${tl(ev.amount)}.` : ''}`)) return;
      if (await settleMark(ctx, c.month, kind, true) === false) return;
      await done(ev, { status: 'matched', matched_table: 'settlements' });
      return;
    }
    const p = {};
    if (c.table === 'expenses') {
      if (Math.abs(c.amount - ev.amount) >= 0.01
        && confirm(`Tutar ${tl(c.amount)} yerine bankadaki ${tl(ev.amount)} olarak güncellensin mi?`)) p.amount = ev.amount;
      p.date = day;
      if (c.it.pay_date) p.pay_date = c.it.pay_date === c.it.date ? day : settleDay(day, cutDayOf(ctx.members, c.it.payer_id));
    }
    if (ev.kind === 'card' && c.table === 'expenses') p.on_card = true;
    else {
      // Kartta görülen aylık ödeme kartla ödeniyor demektir
      if (ev.kind === 'card' && c.table === 'fixed_payments' && !c.it.on_card) p.on_card = true;
      // Nakit ödeme yapıldı: kaydı "ödendi" işaretle
      const key = paidKey(c.table === 'expenses' && c.it.date ? mk(c.it.date) : bm(day), ctx.uid);
      const pm = c.it.paid_months || [];
      if (!pm.includes(key)) p.paid_months = [...pm, key];
    }
    if (Object.keys(p).length) await actions.patch(c.table, c.it.id, p);
    await done(ev, { status: 'matched', matched_table: c.table, matched_id: c.it.id });
    celebrate('Eşleştirildi!');
  }

  const cands = open ? matchCandidates(ctx, ev) : [];
  const top = !open ? matchCandidates(ctx, ev).find(c => c.score > 0) : null;
  // Aylık ödemelerde yoksa: bu hareketten yeni aylık ödeme aç, bu ay ödendi say; gelecek ay aynı işyeri bununla eşleşir
  async function addFixed() {
    const name = prompt('Aylık ödemenin adı', ev.merchant || '');
    if (name == null || !name.trim()) return;
    const id = crypto.randomUUID ? crypto.randomUUID() : undefined;
    const ok = await actions.add('fixed_payments', {
      ...(id ? { id } : {}), name: name.trim(), amount: ev.amount, payer_id: ctx.uid, shared: false, split: 'half', category: 'Diğer',
      on_card: ev.kind === 'card', paid_months: [paidKey(bm(budgetDay(ev.occurred_at)), ctx.uid)],
    });
    if (ok === false) return;
    await done(ev, { status: 'matched', matched_table: 'fixed_payments', matched_id: id ?? null });
    celebrate('Aylık ödeme eklendi!');
  }
  // Gelen para hesaplaşma değilse (kendi hesabından ya da başka biri gönderdi): o bütçe ayının nakdine eklenir
  async function addIncome() {
    if (Number(ev.amount) >= salaryMin() && !confirm(`${tl(ev.amount)} maaşın gibi görünüyor. Maaş gelirine zaten sayılıyor; eklersen iki kez sayılır.\n\nMaaş değilse (ek bir para geldiyse) yine de eklensin mi?`)) return;
    const day = budgetDay(ev.occurred_at);
    const id = crypto.randomUUID ? crypto.randomUUID() : undefined;
    const ok = await actions.add('expenses', {
      ...(id ? { id } : {}), name: 'Gelen para', amount: -Number(ev.amount), date: day, shared: false, split: 'half',
      payer_id: ctx.uid, category: 'Diğer', paid_months: [paidKey(mk(day), ctx.uid)],
    });
    if (ok === false) return;
    await done(ev, { status: 'matched', matched_table: 'expenses', matched_id: id ?? null });
    celebrate(`${monthName(bm(day))} bakiyesine eklendi!`);
  }
  const isIn = ev.kind === 'in';
  const isCardPay = ev.kind === 'out' && ev.merchant === 'Kredi kartı ödemesi';
  const manualPay = (() => { try { const x = JSON.parse(localStorage.getItem('tf-cardpay-manual') || 'null'); return x && x.day === localDay(ev.occurred_at) ? x : null; } catch { return null; } })();
  async function cardPay() {
    const m = bm(budgetDay(ev.occurred_at));
    const prev = Number(cardFor(ctx.rows, ctx.uid, m)?.amount) || 0;
    if (!confirm(`${monthName(m)} kart ödemesi olarak kaydedilsin mi?${prev ? `\n\nBu ay daha önce ${tl(prev)} girilmiş; toplam ${tl(prev + ev.amount)} olur.` : ''}`)) return;
    // SMS'te limit yazıyorsa banka bağlantısı limiti zaten güncelledi; ikinci kez düşülmesin
    const synced = String(fin.card_used_at || '').slice(0, 10) >= localDay(ev.occurred_at);
    if (await payCard(ctx, ev.amount, m, !synced) === false) return;
    await done(ev, { status: 'matched', matched_table: 'card_payments' });
  }
  return html`
    <div class="backdrop center" onClick=${onClose}>
      <div class="modal" onClick=${e => e.stopPropagation()}>
        <div class="modal-top">
          <span class="muted">🔔 Bankada yeni hareket${events.length > 1 ? ` · ${i + 1}/${events.length}` : ''}</span>
          <button class="link" onClick=${onClose}>Sonra</button>
        </div>
        <div class="modal-kind">${BANK_KIND[ev.kind]}</div>
        <div class=${'modal-amount ' + (isIn ? 'pos' : 'neg')}>${isIn ? '+' : '−'} ${tl(ev.amount)}</div>
        ${ev.merchant && html`<div class="modal-who">${ev.merchant}</div>`}
        ${ev.merchant === 'Günlük özetle fark' && html`<div class="muted small">Sabahki bakiye özeti, gün içinde gelen bildirimlerle tutmadı. Bu tutarda bir hareket kaçmış olabilir: bir kayıtla eşleştir, harcama olarak ekle ya da yok say.</div>`}
        <div class="muted">${whenShort(ev.occurred_at)}</div>
        ${ev.kind === 'card' || isCardPay
          ? Number(fin.card_limit) > 0 && html`<div class="modal-bal"><span>Kullanılabilir limit${fin.card_used_at ? html`<small class="muted"> · ${fmtDate(fin.card_used_at)}</small>` : ''}</span>
              <b>${tl(Math.max(0, Number(fin.card_limit) - cardUsedNowFor(fin, ctx.rows, ctx.uid)))}</b></div>`
          : fin.bank_balance != null && html`<div class="modal-bal"><span>Son banka bakiyesi<small class="muted"> · ${whenShort(fin.bank_balance_at)}</small></span><b>${tl(fin.bank_balance)}</b></div>`}
        ${isCardPay && manualPay && html`<div class="hint">Bugün uygulamadan ${tl(manualPay.amount)} kart ödemesi girdin. Bu aynı ödemeyse "Yok say" de.</div>`}
        ${top && !isCardPay && html`<div class="suggest">
          <div class="muted small">${top.score === 3 ? 'Geçen sefer bu işyerini bununla eşleştirdin' : top.score === 2 ? 'İşyeri adı bu kayıtla uyuşuyor' : 'Tutarı birebir aynı'}</div>
          <div class="suggest-row"><span><b>${top.it.name}</b><small class="muted"> · ${top.kind}</small></span><b>${tl(top.amount)}</b></div>
          <button class="primary" disabled=${busy} onClick=${once(() => match(top))}>✓ Doğru, eşleştir</button>
        </div>`}
        <div class="modal-actions">
          ${isCardPay && html`<button class="primary" disabled=${busy} onClick=${once(cardPay)}>💳 Kart ödemesi olarak kaydet</button>`}
          <button class=${isCardPay || top ? 'primary ghost' : 'primary'} onClick=${() => setOpen(!open)}>🔗 ${isIn ? 'Hesaplaşma geldi' : top ? 'Hayır, başka bir kayıtla eşleştir' : 'Bir kayıtla eşleştir'}</button>
          ${!isIn && html`<button class="primary ghost" disabled=${busy} onClick=${() => onNew(ev)}>+ ${ev.kind === 'card' ? 'Yeni harcama olarak ekle' : 'Harcama olarak ekle'}</button>`}
          ${isIn && html`<button class="primary ghost" disabled=${busy} onClick=${once(addIncome)}>➕ Bakiyeme ekle<small class="muted"> · ${monthName(bm(budgetDay(ev.occurred_at)))}</small></button>`}
          ${!isIn && !isCardPay && html`<button class="primary ghost" disabled=${busy} onClick=${once(addFixed)}>🔁 Yeni aylık ödeme olarak ekle</button>`}
          <button class="link" disabled=${busy} onClick=${once(() => done(ev, { status: 'ignored' }))}>${ev.kind === 'card' ? 'Yok say' : ev.kind === 'out' ? 'Kendi hesabıma gönderdim · yok say' : 'Kendi hesabımdan geldi · yok say'}</button>
        </div>
        ${open && html`<div class="detail-inline modal-list">
          <div class="row pad"><small class="muted">${isIn ? 'Hangi hesaplaşmanın parası geldi?' : 'Hangi kaydınla aynı? Tutarı en yakın olanlar üstte.'}</small></div>
          ${cands.map(c => html`
            <button class="item" key=${c.table + c.it.id} disabled=${busy} onClick=${once(() => match(c))}>
              <span class="grow"><span class="title">${c.it.name}</span><span class="sub">${c.kind} · ${c.sub}${c.it.on_card ? ' · kart' : ''}</span></span>
              <span class="amt">${tl(c.amount)}</span></button>`)}
          ${!cands.length && html`<${Empty}>${isIn ? 'Bekleyen bir hesaplaşma yok; kendi hesabından geldiyse yok say' : ev.kind === 'out' ? 'Eşleşecek kayıt yok; harcama olarak ekle ya da yok say' : 'Eşleşecek kayıt yok, yeni harcama olarak ekle'}<//>`}
        </div>`}
        ${events.length > 1 && html`<div class="modal-nav">
          <button class="link" disabled=${i === 0} onClick=${() => go(i - 1)}>‹ Önceki</button>
          <button class="link" disabled=${i >= events.length - 1} onClick=${() => go(i + 1)}>Sonraki ›</button>
        </div>`}
      </div>
    </div>`;
}

/** Son banka bakiyesinden sonra hesaptan çıkan/giren paralar: bankanın bildirdiği hareketler (yok sayılanlar hariç)
 *  ve sonradan elle girilen, ödendi işaretli nakit harcamalar (bir banka hareketiyle eşleşenler iki kez sayılmaz). Kart harcamaları hesaptan düşmez. */
function bankSince(rows, fin, uid) {
  if (fin.bank_balance == null || !fin.bank_balance_at) return { list: [], now: null };
  const at = Date.parse(fin.bank_balance_at);
  const after = t => t && Date.parse(t) > at;
  // Bakiyeyle aynı mesajda gelen hareket ("1.500 TL gönderildi, bakiye 29.943") bakiyeye zaten dahil: tekrar düşülmez
  const balMsgs = new Set((rows.bank_events || []).filter(e => e.owner_id === uid && e.kind === 'balance' && e.msg_id).map(e => e.msg_id));
  const ev = (rows.bank_events || []).filter(e => e.owner_id === uid && (e.kind === 'out' || e.kind === 'in') && e.status !== 'ignored' && after(e.occurred_at)
    && !(e.msg_id && balMsgs.has(e.msg_id)));
  const linked = new Set(ev.filter(e => e.matched_id).map(e => e.matched_id));
  // "Harcama olarak eklendi" hareketlerin oluşturduğu kayıt bağlı tutulmuyor: aynı tutarlı elle kayıt bir kez düşülür
  const added = ev.filter(e => e.status === 'added').map(e => Number(e.amount));
  // "Henüz ödenmedi" denen harcama bankadan çıkmadı: ödendi tiklenince düşülür (ay sonu hesabında ayrıca "ödenecek" diye düşülüyor)
  // Bakiye mesajının gününden önceki tarihli harcama o bakiyeye zaten dahil (ör. sabahki günlük özet dünü kapsar)
  const balDay = new Date(at + 3 * 3600_000).toISOString().slice(0, 10);
  const manual = rows.expenses.filter(e => e.payer_id === uid && Number(e.amount) > 0 && !onCardItem(e, 'expenses') && after(e.created_at)
    && !(e.date && e.date < balDay)
    && !linked.has(e.id) && isPaid(e, bm(e.date), uid))
    .filter(e => { const i = added.indexOf(Number(e.amount)); if (i < 0) return true; added.splice(i, 1); return false; });
  const list = [
    ...ev.map(e => ({ id: e.id, name: e.matched_table === 'maas' || isSalaryEv(e) ? '💼 Maaş' : e.merchant || BANK_KIND[e.kind], at: e.occurred_at, amt: e.kind === 'in' ? Number(e.amount) : -Number(e.amount) })),
    ...manual.map(e => ({ id: e.id, name: /bakiye eşitleme/.test(e.name || '') ? '⚖️ Bakiye eşitleme' : e.name, at: e.created_at, amt: -Number(e.amount) })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { list, now: Math.round((Number(fin.bank_balance) + sumBy(list, x => x.amt)) * 100) / 100 };
}

/** Son banka bakiyesinin altında: o saatten sonraki hareketler ve tahmini güncel bakiye */
function BankSinceRows({ ctx, hideNow }) {
  const { list, now } = bankSince(ctx.rows, ctx.fin, ctx.uid);
  if (!list.length) return null;
  return html`
    ${list.map(x => html`<div class="row since" key=${x.id}><span>${x.name}<small class="muted"> · ${whenShort(x.at)}</small></span><b class=${x.amt > 0 ? 'pos' : 'neg'}>${signed(x.amt).text}</b></div>`)}
    ${!hideNow && html`<div class="row since-now"><span>Tahmini şu an</span><b>${tl(now)}</b></div>`}`;
}

// ---------- Hesap özeti (ekstre) ile eşitleme ----------

/** Ekstredeki işyeri adından kategori tahmini */
function guessCat(name) {
  const n = lower(name);
  if (/migros|carrefour|a101|bim|şok|sok market|market|macro|file/.test(n)) return 'Market';
  if (/turkcell|vodafone|türk telekom|turk telekom|fatura|enerji|igdaş|iski/.test(n)) return 'Ev ve faturalar';
  if (/otopark|opet|shell|petrol|bp |taksi|uber|marti|havaist|pegasus|thy/.test(n)) return 'Ulaşım';
  if (/apple|hbo|amazon|netflix|spotify|digiturk|youtube|disney|exxen|blutv|go kart|happy center/.test(n)) return 'Eğlence';
  if (/itopya|anthropic|openai|teknosa|mediamarkt|vatan/.test(n)) return 'Teknoloji';
  if (/boyner|adidas|nike|zara|lcw|defacto|koton|mavi|underbros/.test(n)) return 'Giyim';
  if (/eczane|hastane|klinik/.test(n)) return 'Sağlık';
  return 'Diğer';
}

/** İki işyeri adı aynı yer mi: 4+ harfli bir kelime diğerinin içinde geçiyorsa ("OZ SAHINLER MARKET" ~ "Oz Sahinler- Su") */
const STOP = new Set(['market', 'bill', 'fatura', 'mpass', 'online', 'store', 'magaza', 'mağaza', 'sanayi', 'turizm', 'ticaret']);
// Türkçe harfler sadeleştirilir: "digitürk" ~ "WWW.DIGITURK.COM.TR"
const foldTr = s => lower(s || '').replace(/[çğıöşü]/g, ch => 'cgiosu'['çğıöşü'.indexOf(ch)]);
function sameMerchant(a, b) {
  a = foldTr(a); b = foldTr(b);
  const words = s => lower(s || '').split(/[^a-zçğıöşü0-9]+/).filter(w => w.length >= 4 && !STOP.has(w));
  const ka = merchantKey(a), kb = merchantKey(b);
  if (!ka || !kb) return false;
  return words(a).some(w => kb.includes(w.replace(/[^a-zçğıöşü]/g, ''))) || words(b).some(w => ka.includes(w.replace(/[^a-zçğıöşü]/g, '')));
}
const dayDiff = (a, b) => Math.abs(Date.parse(String(a).slice(0, 10)) - Date.parse(String(b).slice(0, 10))) / 86400000;
const near = (a, b) => Math.round(Number(a) * 100) === Math.round(Number(b) * 100);
/** Aylık ödemede küçük fark (zam, kuruş yuvarlama): en fazla %5 ya da 5 TL */
const close = (a, b) => Math.abs(Number(a) - Number(b)) <= Math.max(5, Number(b) * 0.05);

/** Ekstre satırının kimliği: elle eşleştirmeler bununla hatırlanır */
const stmtSig = x => `${x.date}|${x.amount}|${x.name}`;
const LS_LINKS = 'tf-stmt-links', LS_UNDO = 'tf-stmt-undo', LS_NOPE = 'tf-stmt-nope';
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* yok say */ } };
const recAmount = (it, table) => Number(table === 'installments' ? it.monthly_amount : it.amount);

/** Ekstredeki her işlemi uygulamadaki kart kayıtlarımla karşılaştırır.
 *  status: ok (aynı) · diff (aynı kayıt, tutar ya da taksit sayısı farklı) · missing (uygulamada yok) · payment (karta ödeme, bilgi)
 *  links: elle eşleştirilen satırlar { imza: { table, id } } */
function compareStatement(st, rows, uid, links = {}, nope = []) {
  const cut = st.info.cut || st.items.reduce((m, i) => (i.date > m ? i.date : m), '');
  const from = `${addM(mk(cut), -1)}${cut.slice(7)}`;
  // Ekstre, ödeme ayının kart kayıtları: 1 Kasım kesimli ekstre Kasım'da ödenir
  const payM = st.info.due ? mk(st.info.due) : mk(cut);
  const learned = (rows.bank_events || []).filter(e => e.matched_id && e.merchant);
  // Daha önce elle eşleştirilen ekstre satırlarının işyeri adı da öğrenilir: "TURKCELL" bir kez "İnternet fatura"ya bağlandıysa sonraki aylarda da bağlanır
  const linkNames = Object.values(links).filter(l => l && l.name);
  const nameOf = (it, s) => sameMerchant(s, it.name) || learned.some(e => e.matched_id === it.id && sameMerchant(s, e.merchant))
    || linkNames.some(l => l.id === it.id && sameMerchant(s, l.name));
  const exps = rows.expenses.filter(e => e.payer_id === uid && onCardItem(e, 'expenses') && Number(e.amount) > 0);
  const fixed = rows.fixed_payments.filter(f => f.payer_id === uid && onCardItem(f, 'fixed_payments'));
  const insts = rows.installments.filter(i => i.payer_id === uid && onCardItem(i, 'installments') && inst.active(i, payM));
  const used = new Set();
  const take = (it, table, status, x) => { used.add(it.id); return { ...x, status, rec: { it, table, amount: recAmount(it, table) } }; };
  // Taksit sayısı da tutmalı: ekstrede 2/6 ise uygulamada 6 aylık taksit
  const instSame = (i, x) => !x.inst || inst.total(i) === x.inst.n;
  const lines = st.items.map(x => {
    if (x.kind === 'payment') return { ...x, status: 'payment' };
    const l = links[stmtSig(x)];
    const linked = l && (rows[l.table] || []).find(r => r.id === l.id);
    if (linked) {
      const same = near(recAmount(linked, l.table), x.amount) && (l.table !== 'installments' || instSame(linked, x));
      return take(linked, l.table, same ? 'ok' : 'diff', x);
    }
    return x;
  }).map(x => {
    if (x.status) return x;
    if (x.inst) {
      const pool = insts.filter(i => !used.has(i.id));
      const ok = pool.find(i => near(i.monthly_amount, x.amount) && instSame(i, x));
      if (ok) return take(ok, 'installments', 'ok', x);
      const d = pool.find(i => near(i.monthly_amount, x.amount)) || pool.find(i => nameOf(i, x.name) && instSame(i, x)) || pool.find(i => nameOf(i, x.name));
      if (d) return take(d, 'installments', 'diff', x);
      // Yıllık üyeliğin taksitle ödenmesi (Digitürk gibi): uygulamada "her ay" olarak tutuluyorsa o kayıtla eşleşir
      const fx = fixed.filter(f => !used.has(f.id));
      const f = fx.find(f => near(f.amount, x.amount) && nameOf(f, x.name)) || fx.find(f => nameOf(f, x.name));
      return f ? take(f, 'fixed_payments', near(f.amount, x.amount) ? 'ok' : 'diff', x) : { ...x, status: 'missing' };
    }
    const pool = exps.filter(e => !used.has(e.id) && dayDiff(e.date, x.date) <= 4);
    const byDay = (a, b) => dayDiff(a.date, x.date) - dayDiff(b.date, x.date);
    const ok = pool.filter(e => near(e.amount, x.amount)).sort((a, b) => (nameOf(b, x.name) - nameOf(a, x.name)) || byDay(a, b))[0];
    if (ok) return take(ok, 'expenses', 'ok', x);
    const fx = fixed.filter(f => !used.has(f.id));
    const fOk = fx.find(f => near(f.amount, x.amount) && nameOf(f, x.name)) || fx.find(f => near(f.amount, x.amount));
    if (fOk) return take(fOk, 'fixed_payments', 'ok', x);
    const d = pool.filter(e => nameOf(e, x.name)).sort(byDay)[0];
    if (d) return take(d, 'expenses', 'diff', x);
    const fD = fx.find(f => nameOf(f, x.name)) || fx.filter(f => close(f.amount, x.amount)).sort((a, b) => Math.abs(a.amount - x.amount) - Math.abs(b.amount - x.amount))[0];
    return fD ? take(fD, 'fixed_payments', 'diff', x) : { ...x, status: 'missing' };
  });
  // Uygulamada kartla görünen ama ekstrede olmayanlar: dönem içindeki harcamalar, bu ay taksiti düşen taksitler, her ay olanlar
  const extra = [
    ...exps.filter(e => !used.has(e.id) && e.date > from && e.date <= cut).map(it => ({ it, table: 'expenses', amount: Number(it.amount), sub: fmtDate(it.date) })),
    ...insts.filter(i => !used.has(i.id)).map(it => ({ it, table: 'installments', amount: Number(it.monthly_amount), sub: `taksit ${diffM(inst.first(it), payM) + 1}/${inst.total(it)}` })),
    ...fixed.filter(f => !used.has(f.id)).map(it => ({ it, table: 'fixed_payments', amount: Number(it.amount), sub: 'her ay' })),
  ];
  // "Aynı işlem mi?" önerisi: tutarı yakın ekstre satırı (aylık ödemede %10, diğerlerinde %3). Önce eşleşmemiş satırlar.
  const no = new Set(nope);
  const RANK = { missing: 0, diff: 1, ok: 2 };
  const taken = new Set();
  for (const e of extra) {
    const tol = e.table === 'fixed_payments' ? 0.1 : 0.03;
    const cands = lines.filter(x => x.status !== 'payment' && !links[stmtSig(x)] && !taken.has(x.line) && !no.has(`${stmtSig(x)}|${e.it.id}`)
      && (e.table === 'installments' ? !!x.inst : e.table === 'fixed_payments' || !x.inst)
      && (e.table !== 'expenses' || dayDiff(e.it.date, x.date) <= 7)
      && Math.abs(x.amount - e.amount) <= Math.max(1, e.amount * tol));
    cands.sort((a, b) => (RANK[a.status] - RANK[b.status]) || Math.abs(a.amount - e.amount) - Math.abs(b.amount - e.amount));
    if (cands[0]) { e.sug = cands[0]; taken.add(cands[0].line); }
  }
  // Kalan taksit: bu ayınkinden sonraki aylar
  const instLeft = sumBy(insts, i => Number(i.monthly_amount) * diffM(payM, inst.last(i)));
  return { lines, extra, payM, from, cut, instLeft, used, nameOf };
}

/** Ekstre satırını uygulamadaki kayda yansıtır: tutar ve (taksitse) taksit ayları. Geri alma için eski değerleri döndürür. */
function stmtFix(x, rec, payM) {
  const { it, table } = rec;
  const field = table === 'installments' ? 'monthly_amount' : 'amount';
  const patch = { [field]: x.amount };
  if (table === 'installments' && x.inst) {
    const first = addM(payM, -(x.inst.k - 1));
    Object.assign(patch, { first_month: `${first}-01`, last_month: `${addM(first, x.inst.n - 1)}-01` });
  }
  const prev = Object.fromEntries(Object.keys(patch).map(k => [k, it[k]]));
  return { patch, prev };
}

/** "Uygulamada yok" satırını elle bir kayıtla eşleştirme: kartla ödenen kayıtlarım, en olası olan üstte */
function StatementMatchSheet({ ctx, x, c, onPick, onClose }) {
  const { rows, uid } = ctx;
  const [q, setQ] = useState('');
  const KIND = { expenses: 'Harcama', fixed_payments: 'Her ay', installments: 'Taksit' };
  const all = [
    ...rows.expenses.filter(e => e.payer_id === uid && onCardItem(e, 'expenses') && Number(e.amount) > 0).map(it => ({ it, table: 'expenses', sub: fmtDate(it.date) })),
    ...rows.installments.filter(i => i.payer_id === uid && onCardItem(i, 'installments')).map(it => ({ it, table: 'installments', sub: `${inst.total(it)} taksit · ${fmtDate(it.first_month)}` })),
    ...rows.fixed_payments.filter(f => f.payer_id === uid && onCardItem(f, 'fixed_payments')).map(it => ({ it, table: 'fixed_payments', sub: 'her ay' })),
  ].filter(r => !c.used.has(r.it.id) && (!q || lower(r.it.name).includes(lower(q))));
  const score = r => (c.nameOf(r.it, x.name) ? 0 : 1) * 1e9 + (r.table === 'expenses' ? dayDiff(r.it.date, x.date) * 1e5 : 0)
    + Math.abs(recAmount(r.it, r.table) - x.amount) + (x.inst && r.table !== 'installments' ? 1e8 : 0);
  const list = all.sort((a, b) => score(a) - score(b)).slice(0, 40);
  return html`
    <${Sheet} title="Uygulamadaki hangi kayıt?" onClose=${onClose}>
      <div class="card rows"><div class="row"><span>${x.name}<small class="muted"> · ${fmtDate(x.date)}${x.inst ? ` · ${x.inst.k}/${x.inst.n}. taksit` : ''}</small></span><b>${tl(x.amount)}</b></div></div>
      <div class="card search"><span>🔎</span><input placeholder="Kayıt ara" value=${q} onInput=${e => setQ(e.target.value)} /></div>
      <div class="card">
        ${list.map(r => html`<button class="item" key=${r.table + r.it.id} onClick=${() => onPick(r)}>
          <span class="grow"><span class="title">${r.it.name}</span><span class="sub">${KIND[r.table]} · ${r.sub}</span></span>
          <span class="amt">${tl(recAmount(r.it, r.table))}</span></button>`)}
        ${!list.length && html`<${Empty}>Eşleşecek kart kaydı yok<//>`}
      </div>
      <p class="hint">Seçtiğin kaydın tutarı ${tl(x.amount)} olur${x.inst ? `; taksitse ${x.inst.n} taksit olarak düzelir` : ''}. Yanlış olursa "Son işlemi geri al" ile dönebilirsin.</p>
    <//>`;
}

function StatementView({ ctx }) {
  const { rows, uid, actions, fin, saveFin } = ctx;
  const [st, setSt] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [off, setOff] = useState(() => new Set());
  const [infoOn, setInfoOn] = useState(() => new Set(['debt', 'limit']));
  const [links, setLinksState] = useState(() => lsGet(LS_LINKS, {}));
  const [undo, setUndoState] = useState(() => lsGet(LS_UNDO, null));
  const [matching, setMatching] = useState(null);
  const [picking, setPicking] = useState(null);
  const [nope, setNopeState] = useState(() => lsGet(LS_NOPE, []));
  const ref = useRef(null);
  const setNope = v => { setNopeState(v); lsSet(LS_NOPE, v); };
  const setLinks = v => { setLinksState(v); lsSet(LS_LINKS, v); };
  const setUndo = v => { setUndoState(v); lsSet(LS_UNDO, v); };

  async function pick(file) {
    if (!file) return;
    setErr(''); setBusy(true); setSt(null); setOff(new Set());
    try {
      const { readPdfLines, parseStatement } = await import('./statement.js');
      const r = parseStatement(await readPdfLines(file));
      if (!r.items.length) throw new Error('empty');
      // Asgari ödeme saklanır: kart kayıtları o ekstreye en az bu kadar ödeme girilince ödendi görünür
      const due = r.info.due || r.info.cut;
      if (due && r.info.min != null) { try { localStorage.setItem(STMT_MIN, JSON.stringify({ ...JSON.parse(localStorage.getItem(STMT_MIN) || '{}'), [mk(due)]: r.info.min })); } catch { /* yok say */ } }
      setSt(r);
    } catch (e) {
      setErr(e?.message === 'empty' ? 'Bu PDF\'te işlem bulunamadı. Şimdilik Yapı Kredi hesap özeti okunabiliyor.' : 'PDF okunamadı. İnternet bağlantını kontrol edip tekrar dene.');
    }
    setBusy(false);
  }

  /** Son işlemi geri al: eklenenler silinir, değişenler eski haline döner */
  async function runUndo() {
    if (busy || !undo || !confirm(`Son işlem geri alınsın mı?\n\n${undo.label}`)) return;
    setBusy(true);
    let nextLinks = links;
    for (const op of [...undo.ops].reverse()) {
      if (op.t === 'add') await actions.del(op.table, op.id);
      if (op.t === 'patch' && (rows[op.table] || []).some(r => r.id === op.id)) await actions.patch(op.table, op.id, op.prev);
      if (op.t === 'fin') await saveFin({ ...fin, ...op.prev });
      if (op.t === 'link') { nextLinks = { ...nextLinks }; if (op.prev) nextLinks[op.sig] = op.prev; else delete nextLinks[op.sig]; }
      if (op.t === 'readd') await actions.add(op.table, op.row);
    }
    setLinks(nextLinks);
    setUndo(null);
    setBusy(false);
    celebrate('Geri alındı');
  }
  const undoBar = undo && html`
    <button class="item link-row" disabled=${busy} onClick=${runUndo}>↩️ Son işlemi geri al
      <span class="sub">${undo.label} · ${whenShort(undo.at)}</span></button>`;

  const upload = html`
    <input ref=${ref} type="file" accept="application/pdf,.pdf" style="display:none"
      onChange=${e => { const f = e.target.files?.[0]; e.target.value = ''; pick(f); }} />`;
  if (!st) return html`
    <div class="card hero center-text">
      <div class="big">🧾</div>
      <p>Bankadan indirdiğin kredi kartı hesap özetini (PDF) seç. Uygulamadaki kart kayıtlarınla tek tek karşılaştırırım.</p>
      <button class="primary" disabled=${busy} onClick=${() => ref.current.click()}>${busy ? 'Okunuyor…' : 'Hesap özeti seç (PDF)'}</button>
      ${err && html`<p class="error">${err}</p>`}
      ${upload}
    </div>
    ${undoBar && html`<div class="card">${undoBar}</div>`}
    <p class="hint">PDF telefonunda okunur, hiçbir yere gönderilmez ve saklanmaz.</p>`;

  const c = compareStatement(st, rows, uid, links, nope);
  const keyOf = x => `${x.line}`;
  const byStatus = s => c.lines.filter(x => x.status === s);
  const ok = byStatus('ok'), diff = byStatus('diff'), missing = byStatus('missing'), pays = byStatus('payment');
  const chosen = list => list.filter(x => !off.has(keyOf(x)));
  const toggle = x => { const n = new Set(off); n.has(keyOf(x)) ? n.delete(keyOf(x)) : n.add(keyOf(x)); setOff(n); };
  const allOn = list => list.every(x => !off.has(keyOf(x)));
  const toggleAll = list => { const n = new Set(off); const on = allOn(list); list.forEach(x => (on ? n.add(keyOf(x)) : n.delete(keyOf(x)))); setOff(n); };
  const instTxt = x => (x.inst ? ` · ${x.inst.k}/${x.inst.n}. taksit` : '');
  const when = x => `${fmtDate(x.date)}${instTxt(x)}${x.fx ? ` · ${x.fx}` : ''}`;
  const KIND = { expenses: 'harcama', fixed_payments: 'her ay', installments: 'taksit' };

  /** Sadece "uygulamada yok" listesinden seçilenleri ekler */
  async function addMissing() {
    const list = chosen(missing);
    if (busy || !list.length) return;
    setBusy(true);
    const ops = [];
    for (const x of list) {
      const id = crypto.randomUUID ? crypto.randomUUID() : undefined;
      let okk;
      if (x.inst) {
        const first = addM(c.payM, -(x.inst.k - 1));
        okk = await actions.add('installments', {
          ...(id ? { id } : {}), name: x.name, monthly_amount: x.amount, first_month: `${first}-01`, last_month: `${addM(first, x.inst.n - 1)}-01`,
          payer_id: uid, shared: false, split: 'half', category: guessCat(x.name), on_card: true,
        });
        if (okk !== false && id) ops.push({ t: 'add', table: 'installments', id });
      } else {
        okk = await actions.add('expenses', {
          ...(id ? { id } : {}), name: x.kind === 'fee' ? 'Dönem faizi' : x.name, amount: x.amount, date: x.date,
          payer_id: uid, shared: false, split: 'half', category: guessCat(x.name), on_card: true, paid_months: [],
        });
        if (okk !== false && id) ops.push({ t: 'add', table: 'expenses', id });
      }
    }
    setUndo({ label: `${list.length} kayıt ekstreden eklendi`, at: new Date().toISOString(), ops });
    celebrate(`${list.length} kayıt eklendi!`);
    setBusy(false);
  }

  /** Sadece "tutarı farklı" listesinden seçilenlerin tutarını (taksitse taksit sayısını da) düzeltir */
  async function fixDiffs() {
    const list = chosen(diff);
    if (busy || !list.length) return;
    setBusy(true);
    const ops = [];
    for (const x of list) {
      const { patch, prev } = stmtFix(x, x.rec, c.payM);
      if (await actions.patch(x.rec.table, x.rec.it.id, patch) !== false) ops.push({ t: 'patch', table: x.rec.table, id: x.rec.it.id, prev });
    }
    setUndo({ label: `${list.length} kaydın tutarı düzeltildi`, at: new Date().toISOString(), ops });
    celebrate(`${list.length} tutar düzeltildi!`);
    setBusy(false);
  }

  /** "Uygulamada yok" satırını seçilen kayda bağlar ve kaydı ekstreye göre düzeltir */
  async function manualMatch(x, r) {
    setMatching(null);
    setBusy(true);
    const sig = stmtSig(x);
    const { patch, prev } = stmtFix(x, r, c.payM);
    const ops = [{ t: 'link', sig, prev: links[sig] || null }];
    if (await actions.patch(r.table, r.it.id, patch) !== false) ops.push({ t: 'patch', table: r.table, id: r.it.id, prev });
    setLinks({ ...links, [sig]: { table: r.table, id: r.it.id, name: x.name } });
    setUndo({ label: `${x.name} → ${r.it.name} eşleştirildi`, at: new Date().toISOString(), ops });
    celebrate('Eşleştirildi!');
    setBusy(false);
  }

  /** "Aynı işlem mi?" → Evet: ekstre satırı bu kayda bağlanır (tutar farklıysa "Tutarı farklı"da düzeltilebilir) */
  async function linkSame(x, e) {
    if (busy) return;
    const sig = stmtSig(x);
    setPicking(null);
    const ops = [{ t: 'link', sig, prev: links[sig] || null }];
    setLinks({ ...links, [sig]: { table: e.table, id: e.it.id, name: x.name } });
    // Satır daha önce başka bir kayıtla eşleşmişse (ör. ekstreden aktarılmış kopya) o kayıt fazla kalır: silinsin mi?
    const old = x.rec && x.rec.it.id !== e.it.id ? x.rec : null;
    if (old && confirm(`Uygulamada bu işlem için ayrıca "${old.it.name}" (${tl(old.amount)}) kaydı da var. Aynı işlem iki kez sayılmasın diye silinsin mi?`)) {
      setBusy(true);
      const { ...row } = old.it;
      if (await actions.del(old.table, old.it.id) !== false) ops.push({ t: 'readd', table: old.table, row });
      setBusy(false);
    }
    setUndo({ label: `${x.name} → ${e.it.name} aynı işlem sayıldı${ops.length > 1 ? `, ${old.it.name} silindi` : ''}`, at: new Date().toISOString(), ops });
    celebrate('Eşleştirildi!');
  }
  const notSame = (x, e) => setNope([...nope, `${stmtSig(x)}|${e.it.id}`]);
  /** Fazla girilmiş kaydı siler; geri alınabilir */
  async function removeExtra(e) {
    if (busy || !confirm(`"${e.it.name}" (${tl(e.amount)}) uygulamadan silinsin mi?`)) return;
    setBusy(true);
    const { ...row } = e.it;
    if (await actions.del(e.table, e.it.id) !== false) {
      setUndo({ label: `${e.it.name} silindi`, at: new Date().toISOString(), ops: [{ t: 'readd', table: e.table, row }] });
    }
    setBusy(false);
  }
  const KIND_TR = { expenses: 'Harcama', fixed_payments: 'Her ay', installments: 'Taksit' };
  const extraRow = e => html`
    <div class="stmt-extra" key=${e.table + e.it.id}>
      <div class="row pad"><span>${e.it.name}<small class="muted"> · ${KIND_TR[e.table]} · ${e.sub}</small></span><b>${tl(e.amount)}</b></div>
      ${e.sug && html`<div class="suggest">
        <div class="small">Ekstredeki <b>${e.sug.name}</b> · ${fmtDate(e.sug.date)}${instTxt(e.sug)} · <b>${tl(e.sug.amount)}</b> ile aynı işlem mi?</div>
        <div class="suggest-actions">
          <button class="pill on" onClick=${() => linkSame(e.sug, e)}>Evet, aynı</button>
          <button class="pill" onClick=${() => notSame(e.sug, e)}>Hayır</button>
        </div>
      </div>`}
      <div class="row pad stmt-acts">
        <button class="link small" onClick=${() => setPicking(e)}>Ekstreden seç</button>
        <button class="link small neg" onClick=${() => removeExtra(e)}>Sil</button>
      </div>
    </div>`;

  const row = (x, check, extra) => html`
    <div class="item" key=${keyOf(x)}>
      ${check ? html`<button class=${'check' + (!off.has(keyOf(x)) ? ' on' : '')} onClick=${() => toggle(x)} aria-label="Seç">${!off.has(keyOf(x)) ? '✓' : ''}</button>`
        : html`<span class="check on" aria-hidden="true">✓</span>`}
      <div class="grow" onClick=${check ? () => toggle(x) : undefined}>
        <div class="title">${x.name}</div>
        <div class="sub">${when(x)}${x.rec ? ` · uygulamada: ${x.rec.it.name} (${KIND[x.rec.table]}${x.rec.table === 'installments' ? `, ${inst.total(x.rec.it)} taksit` : ''})` : x.inst ? ' · taksit olarak eklenir' : ''}</div>
      </div>
      <div class="amt">
        ${x.status === 'diff' ? html`<div class="sub done">${tl(x.rec.amount)}</div><div class="warn">${tl(x.amount)}</div>` : tl(x.amount)}
        ${extra}
      </div>
    </div>`;
  const selAll = list => html`<button class="link small" onClick=${() => toggleAll(list)}>${allOn(list) ? 'Hiçbirini seçme' : 'Hepsini seç'}</button>`;

  // Hesap bilgileri: ekstre ile uygulamadaki farklıysa eşitlenebilir
  const info = st.info;
  const appSpend = sumBy(c.lines.filter(x => x.rec), x => x.rec.amount);
  const infoRows = [
    info.debt != null && { k: 'debt', f: 'card_debt', label: 'Dönem borcu', st: info.debt, app: Number(fin.card_debt) || 0 },
    info.limit != null && { k: 'limit', f: 'card_limit', label: 'Kart limiti', st: info.limit, app: Number(fin.card_limit) || 0 },
  ].filter(Boolean);
  const infoDiff = infoRows.filter(r => !near(r.st, r.app));
  async function applyInfo() {
    const pickd = infoDiff.filter(r => infoOn.has(r.k));
    if (!pickd.length) return;
    const patch = Object.fromEntries(pickd.map(r => [r.f, r.st]));
    const prev = Object.fromEntries(pickd.map(r => [r.f, fin[r.f] ?? null]));
    await saveFin({ ...fin, ...patch });
    setUndo({ label: `${pickd.map(r => lower(r.label)).join(' ve ')} ekstreye eşitlendi`, at: new Date().toISOString(), ops: [{ t: 'fin', prev }] });
    celebrate('Kart bilgileri eşitlendi!');
  }

  return html`
    <div class="card hero">
      <div class="muted">Hesap özeti · kesim ${fmtDate(info.cut)}</div>
      <div class="big">${tl(info.debt ?? 0)}</div>
      <div class="rows">
        ${info.due && html`<div class="row"><span>Son ödeme</span><b>${fmtDate(info.due)}</b></div>`}
        ${info.min != null && html`<div class="row"><span>Asgari tutar</span><b>${tl(info.min)}</b></div>`}
        <div class="row"><span>Doğru</span><b class="pos">${ok.length}</b></div>
        <div class="row"><span>Tutarı farklı</span><b class=${diff.length ? 'warn' : ''}>${diff.length}</b></div>
        <div class="row"><span>Uygulamada yok</span><b class=${missing.length ? 'warn' : ''}>${missing.length}</b></div>
      </div>
    </div>
    ${undoBar && html`<div class="card">${undoBar}</div>`}

    ${missing.length > 0 && html`
      <${Group} title=${`Uygulamada yok (${missing.length})`} action=${selAll(missing)}>
        ${missing.map(x => row(x, true, html`<button class="link small" onClick=${e => { e.stopPropagation(); setMatching(x); }}>Eşleştir</button>`))}
      <//>
      <p class="hint">Uygulamada farklı bir isimle varsa "Eşleştir"e bas; o kaydın tutarı (ve taksit sayısı) ekstreye göre düzelir.</p>
      <button class="primary" disabled=${busy || !chosen(missing).length} onClick=${addMissing}>
        ${busy ? 'İşleniyor…' : `Seçilenleri uygulamaya ekle (${chosen(missing).length})`}</button>`}
    ${diff.length > 0 && html`
      <${Group} title=${`Tutarı farklı (${diff.length})`} action=${selAll(diff)}>${diff.map(x => row(x, true))}<//>
      <button class="primary ghost" disabled=${busy || !chosen(diff).length} onClick=${fixDiffs}>
        ${busy ? 'İşleniyor…' : `Seçilenlerin tutarını düzelt (${chosen(diff).length})`}</button>`}
    ${!missing.length && !diff.length && html`<p class="hint center">Ekstredeki bütün işlemler uygulamada doğru görünüyor 🎉</p>`}

    ${infoRows.length > 0 && html`<${Group} title="Hesap bilgileri">
      ${infoRows.map(r => {
        const same = near(r.st, r.app);
        return html`<div class="item" key=${r.k}>
          ${same ? html`<span class="check on" aria-hidden="true">✓</span>`
            : html`<button class=${'check' + (infoOn.has(r.k) ? ' on' : '')} aria-label="Eşitle"
                onClick=${() => { const n = new Set(infoOn); n.has(r.k) ? n.delete(r.k) : n.add(r.k); setInfoOn(n); }}>${infoOn.has(r.k) ? '✓' : ''}</button>`}
          <div class="grow"><div class="title">${r.label}</div><div class="sub">${same ? 'uygulamayla aynı' : `uygulamada ${tl(r.app)}`}</div></div>
          <div class="amt">${tl(r.st)}</div>
        </div>`;
      })}
      ${info.spend != null && html`<div class="row pad"><span>Dönem içi harcamalar<small class="muted"> · uygulamada eşleşen ${tl(appSpend)}</small></span><b>${tl(info.spend)}</b></div>`}
      ${info.instLeft != null && html`<div class="row pad"><span>Kalan taksit toplamı<small class="muted"> · uygulamada ${tl(c.instLeft)}</small></span><b class=${near(Math.round(c.instLeft * 100) / 100, info.instLeft) ? 'pos' : 'warn'}>${tl(info.instLeft)}</b></div>`}
    <//>
    ${infoDiff.length > 0 && html`<button class="primary ghost" disabled=${!infoDiff.some(r => infoOn.has(r.k))} onClick=${applyInfo}>Seçilen bilgileri ekstreye eşitle</button>`}`}

    ${ok.length > 0 && html`<${FoldGroup} id="stmt-ok" title="Doğru" count=${ok.length} total=${sumBy(ok, x => x.amount)}>${ok.map(x => row(x, false))}<//>`}
    ${pays.length > 0 && html`<${FoldGroup} id="stmt-pay" title="Karta yapılan ödemeler" count=${pays.length} total=${sumBy(pays, x => x.amount)}>
      ${pays.map(x => html`<div class="row pad" key=${keyOf(x)}><span>${x.name}<small class="muted"> · ${fmtDate(x.date)}</small></span><b class="pos">+ ${tl(x.amount)}</b></div>`)}<//>`}
    ${c.extra.length > 0 && html`<${Group} title=${`Uygulamada var, ekstrede yok (${c.extra.length})`}>
      ${c.extra.map(extraRow)}
      <div class="row pad"><small class="muted">Ekstrede farklı isimle geçiyorsa "Evet, aynı" ya da "Ekstreden seç" ile bağla; tutar farkı varsa "Tutarı farklı"da düzeltirsin. İki kez girildiyse sil. Bağladıkların sonraki aylarda da hatırlanır.</small></div><//>`}
    <button class="link small center-block" onClick=${() => ref.current.click()}>Başka bir hesap özeti seç</button>
    ${upload}
    ${picking && html`<${Sheet} title="Ekstredeki hangi satır?" onClose=${() => setPicking(null)}>
      <div class="card rows"><div class="row"><span>${picking.it.name}<small class="muted"> · ${KIND_TR[picking.table]} · ${picking.sub}</small></span><b>${tl(picking.amount)}</b></div></div>
      <div class="card">
        ${c.lines.filter(x => x.status !== 'payment').sort((a, b) => Math.abs(a.amount - picking.amount) - Math.abs(b.amount - picking.amount)).map(x => html`
          <button class="item" key=${keyOf(x)} onClick=${() => linkSame(x, picking)}>
            <span class="grow"><span class="title">${x.name}</span><span class="sub">${when(x)}${x.rec ? ` · şu an: ${x.rec.it.name}` : ' · eşleşmemiş'}</span></span>
            <span class="amt">${tl(x.amount)}</span></button>`)}
      </div>
    <//>`}
    ${matching && html`<${StatementMatchSheet} ctx=${ctx} x=${matching} c=${c} onPick=${r => manualMatch(matching, r)} onClose=${() => setMatching(null)} />`}`;
}

const BANK_STATUS = { pending: 'Bekliyor', added: 'Harcama olarak eklendi', matched: 'Eşleştirildi', ignored: 'Yok sayıldı' };

/** Ben > Banka hareketleri: bekleyenler, işlenenler (geri alınabilir) ve bakiye bildirimleri */
function BankHistoryView({ ctx }) {
  const { rows, uid, actions, fin } = ctx;
  const mine = (rows.bank_events || []).filter(e => e.owner_id === uid).sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : -1));
  const moves = mine.filter(e => e.kind !== 'balance');
  const pending = moves.filter(e => e.status === 'pending');
  const done = moves.filter(e => e.status !== 'pending').slice(0, 60);
  const balances = mine.filter(e => e.kind === 'balance').slice(0, 10);
  const linked = e => {
    if (e.status !== 'matched') return '';
    if (e.matched_table === 'settlements') return ' · hesaplaşma';
    if (e.matched_table === 'card_payments') return ' · kart ödemesi';
    const it = (rows[e.matched_table] || []).find(x => x.id === e.matched_id);
    return it ? ` · ${it.name}` : '';
  };
  async function undo(e) {
    if (!confirm('Bu hareket tekrar "bekliyor" olsun mu?\n\nEşleştirme ya da eklemeyle kayıtlarda yapılan değişiklikler geri alınmaz; gerekirse kaydı kendin düzelt.')) return;
    await actions.patch('bank_events', e.id, { status: 'pending', matched_table: null, matched_id: null });
  }
  const row = e => html`
    <div class="row pad" key=${e.id}>
      <span>${e.merchant || BANK_KIND[e.kind]}<small class="muted"> · ${BANK_KIND[e.kind]} · ${whenShort(e.occurred_at)}<br />${BANK_STATUS[e.status]}${linked(e)}</small></span>
      <span class="flow-right" style="flex-direction: column; align-items: flex-end">
        <b class=${e.kind === 'in' ? 'pos' : 'neg'} style="white-space: nowrap">${e.kind === 'in' ? '+' : '−'} ${tl(e.amount)}</b>
        ${e.status !== 'pending' && html`<button class="link small" onClick=${() => undo(e)}>Geri al</button>`}
      </span>
    </div>`;
  return html`
    ${fin.bank_balance != null && html`<div class="card hero">
      <div class="muted">Son banka bakiyesi · ${whenShort(fin.bank_balance_at)}</div>
      <div class="big">${tl(fin.bank_balance)}</div>
      <div class="rows"><${BankSinceRows} ctx=${ctx} /></div>
    </div>`}
    <${Group} title=${`Bekleyenler (${pending.length})`}>
      ${pending.map(row)}
      ${!pending.length && html`<${Empty}>Bekleyen hareket yok<//>`}
    <//>
    ${pending.length > 0 && html`<button class="primary" onClick=${ctx.openBank}>Bekleyenleri şimdi işle</button>`}
    <${Group} title="İşlenenler">
      ${done.map(row)}
      ${!done.length && html`<${Empty}>Henüz işlenen hareket yok<//>`}
    <//>
    <${Group} title="Bakiye bildirimleri">
      ${balances.map(e => html`<div class="row pad" key=${e.id}><span>${whenShort(e.occurred_at)}</span><b>${tl(e.amount)}</b></div>`)}
      ${!balances.length && html`<${Empty}>Henüz bakiye bildirimi gelmedi<//>`}
    <//>`;
}

/** Ayarlar: bankadan otomatik aktarım kaynağı (kapalı / e-posta / SMS; aynı anda biri) ve kurulum bilgileri */
function BankLinkSettings({ ctx }) {
  const { rows, uid, members, savePrefs } = ctx;
  const link = (rows.bank_links || []).find(l => l.user_id === uid) || (rows.bank_links || [])[0];
  const prefs = members.find(m => m.user_id === uid)?.notify_prefs || {};
  const source = prefs.bank_source || 'off';
  const [copied, setCopied] = useState('');
  const address = SUPABASE_URL && link ? `${SUPABASE_URL}/functions/v1/bank?k=${link.token}` : '';
  async function copy(k, v) {
    try { await navigator.clipboard.writeText(v); setCopied(k); setTimeout(() => setCopied(''), 1500); } catch { /* ekranda görünüyor */ }
  }
  const btn = (k, label, v) => html`<button class="code" onClick=${() => copy(k, v)}>${copied === k ? 'Kopyalandı' : label}</button>`;
  if (!SUPABASE_URL) return html`<${Group} title="Bankadan otomatik aktarım"><${Empty}>Deneme modunda kullanılamaz<//><//>`;
  return html`
    <${Group} title="Bankadan otomatik aktarım">
      <div class="field col">
        <span>Kart harcamaları ve bakiye nereden gelsin?<small>İkisi aynı anda açık olmaz, böylece harcama iki kez gelmez</small></span>
        <${Seg} value=${source} onChange=${v => savePrefs({ ...prefs, bank_source: v === 'off' ? null : v })}
          options=${[['off', 'Kapalı'], ['email', '✉️ E-posta'], ['sms', '💬 SMS']]} />
      </div>
      ${source !== 'off' && !link && html`
        <div class="row pad"><span>Önce kişisel bağlantı anahtarını oluştur</span></div>
        <button class="primary ghost" onClick=${() => ctx.actions.insertRaw('bank_links', {})}>Anahtar oluştur</button>`}
      ${source === 'email' && link && html`
        <div class="row pad"><span>Gmail betiği<small class="muted"> · içinde kişisel anahtarın var, paylaşma</small></span>
          ${btn('e', 'Betik ayarlarını kopyala', [`const ADRES = '${address}';`, `const ACIK_ANAHTAR = '${SUPABASE_ANON_KEY}';`].join('\n'))}</div>`}
      ${source === 'sms' && link && html`
        <div class="row pad"><span>1. Adres<small class="muted"> · paylaşma</small></span>${btn('u', 'Kopyala', address)}</div>
        <div class="row pad"><span>2. Yetki (Authorization)</span>${btn('h', 'Kopyala', `Bearer ${SUPABASE_ANON_KEY}`)}</div>`}
    <//>
    ${source === 'email' && link && html`<p class="hint">script.google.com'daki betikte const ADRES ve const ACIK_ANAHTAR satırlarını bununla değiştir.</p>`}
    ${source === 'sms' && link && html`<div class="hint">
      <b>iPhone'da kurulum (bir kez):</b><br />
      Kestirmeler → Otomasyon → + → <b>Mesaj</b> → Gönderen: Yapı Kredi (ya da "Mesaj içerir: TL") → <b>Hemen Çalıştır</b> → İleri<br />
      Yeni boş otomasyon → eylem ekle: <b>URL'nin İçeriklerini Al</b><br />
      · URL: 1. Adres<br />
      · Yöntem: POST · Başlıklar: <b>Authorization</b> = 2. Yetki<br />
      · İstek Gövdesi: JSON → <b>source</b> (Metin) = sms · <b>text</b> (Metin) = Kestirme Girdisi<br />
      Bankadan SMS gelince kart harcaması uygulamayı açtığında "Yeni harcama belirlendi" olarak sorulur, bakiye Bu Ay ekranında görünür.<br />
      Otomasyon her çalıştığında ne yaptığını bildirimle söyler (bakiye fark yok, yeni harcama, mesaj zaten işlenmişti…).</div>`}
    ${link && html`
      <${Group} title="Siri ile alışveriş listesi">
        <div class="row pad"><span>1. Adres<small class="muted"> · paylaşma</small></span>${btn('su', 'Kopyala', address)}</div>
        <div class="row pad"><span>2. Yetki (Authorization)</span>${btn('sh', 'Kopyala', `Bearer ${SUPABASE_ANON_KEY}`)}</div>
      <//>
      <div class="hint">
        <b>iPhone'da kurulum (bir kez):</b><br />
        Kestirmeler → + → adını <b>Listeye ekle</b> koy<br />
        · Eylem: <b>Metni Dikte Et</b> (Dil: Türkçe)<br />
        · Eylem: <b>URL'nin İçeriklerini Al</b> → URL: 1. Adres · Yöntem: POST · Başlıklar: <b>Authorization</b> = 2. Yetki<br />
        · İstek Gövdesi: JSON → <b>source</b> (Metin) = shop · <b>text</b> (Metin) = Dikte Edilen Metin<br />
        Sonra "Hey Siri, listeye ekle" de, "süt, ekmek ve yumurta" gibi söyle. Ürünler ortak listeye eklenir, sana bildirim gelir.<br />
        <b>Silmek için:</b> aynı kestirmeyi çoğalt, adını <b>Listeden çıkar</b> yap, source = <b>shop_del</b> olsun. "Hey Siri, listeden çıkar" → "sütü ve ekmeği".</div>`}`;
}

function QuickAdd({ onTap }) {
  const [prefs, setPrefs] = useState(fabPrefs);
  const [pos, setPos] = useState(() => { try { return JSON.parse(localStorage.getItem('tf-fab')) || null; } catch { return null; } });
  const drag = useRef(null);
  const latest = useRef(pos);
  const wrap = useRef(null);
  useEffect(() => {
    const on = () => setPrefs(fabPrefs());
    window.addEventListener('tf-fab-change', on);
    return () => window.removeEventListener('tf-fab-change', on);
  }, []);
  const down = e => {
    if (prefs.locked) { drag.current = { tap: true }; return; }
    const r = wrap.current.getBoundingClientRect();
    drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top, x0: e.clientX, y0: e.clientY, moved: false };
  };
  const move = e => {
    const d = drag.current;
    if (!d || d.tap) return;
    if (Math.abs(e.clientX - d.x0) + Math.abs(e.clientY - d.y0) > 6) d.moved = true;
    if (!d.moved) return;
    const r = wrap.current.getBoundingClientRect();
    latest.current = {
      x: Math.min(window.innerWidth - r.width, Math.max(0, e.clientX - d.dx)),
      y: Math.min(window.innerHeight - r.height - 90, Math.max(8, e.clientY - d.dy)),
    };
    setPos(latest.current);
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.tap || !d.moved) { onTap(); return; }
    // Bırakınca en yakın kenara yapış (ortada kalmasın)
    const r = wrap.current.getBoundingClientRect();
    const midX = latest.current.x + r.width / 2;
    latest.current = { x: midX < window.innerWidth / 2 ? 0 : window.innerWidth - r.width, y: latest.current.y };
    setPos(latest.current);
    try { localStorage.setItem('tf-fab', JSON.stringify(latest.current)); } catch { /* yok say */ }
  };
  return html`
    <div class="quick-wrap" ref=${wrap} style=${pos ? `left:${Math.min(pos.x, window.innerWidth - 80)}px;top:${pos.y}px;right:auto;bottom:auto` : ''}
      onPointerDown=${down} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${() => { drag.current = null; }}>
      <button class="quick-btn" aria-label="Harcama ekle">+</button>
      <span class="quick-label">Harcama gir</span>
    </div>`;
}

function App() {
  const [phase, setPhase] = useState('loading');
  const [error, setError] = useState('');
  const [user, setUser] = useState(null);
  const [members, setMembers] = useState([]);
  const [household, setHousehold] = useState(null);
  const [rows, setRows] = useState(null);
  const [fin, setFin] = useState(null);
  const [exitingShow, setExitingShow] = useState(false);
  const [askCard, setAskCard] = useState(false);
  const [askCarry, setAskCarry] = useState(null);
  const [quick, setQuick] = useState(false);
  const [bankOpen, setBankOpen] = useState(true);
  const [bankNew, setBankNew] = useState(null);
  // Her açılışta Bu Ay'dan başla
  const [tab, setTab] = useState('month');

  // Ay geçişi maaşın bankaya yatmasına bağlı: budgetDay() kullanıcının banka kayıtlarına bakar
  SAL.uid = user?.id; SAL.evs = rows?.bank_events || null; SAL.income = Number(fin?.income) || 0; SAL.members = members; SAL.fin = fin;

  const hist = useRef([]);
  const edge = useRef(null);
  const goTab = id => {
    if (id === tab) return;
    hist.current = [...hist.current.slice(-19), tab];
    let done = false;
    const swap = () => { if (done) return; done = true; setTab(id); window.scrollTo(0, 0); };
    // Preact bir sonraki mikro görevde çizer; geçiş yeni ekran çizildikten sonra başlasın.
    // Tarayıcı geçişi atlarsa (sayfa arka plandaysa) sekme yine de değişsin.
    if (document.startViewTransition && !REDUCE && !document.hidden) {
      const vt = document.startViewTransition(() => { swap(); return new Promise(r => setTimeout(r, 0)); });
      // Geçiş yarıda kalırsa (hızlı art arda dokunma) hata sayılmasın
      [vt.ready, vt.finished, vt.updateCallbackDone].forEach(p => p?.catch(() => {}));
      setTimeout(swap, 300);
    } else swap();
  };
  const back = () => {
    const prev = hist.current.pop();
    if (!prev) return;
    setTab(prev);
    window.scrollTo(0, 0);
  };
  const onEdgeStart = e => {
    const t = e.touches[0];
    edge.current = t.clientX < EDGE_PX ? { x: t.clientX, y: t.clientY } : null;
  };
  const onEdgeEnd = e => {
    const s = edge.current;
    edge.current = null;
    // Açık bir pencere (sayfa, form, onay) varsa geri gitme yapılmaz
    if (!s || quick || askCard || exitingShow || askCarry || document.querySelector('.backdrop')) return;
    const t = e.changedTouches[0];
    if (t.clientX - s.x > 70 && Math.abs(t.clientY - s.y) < 60) back();
  };

  async function reload() {
    const entries = await Promise.all(TABLES.map(async t => [t, await api.select(t)]));
    setRows(Object.fromEntries(entries));
    setMembers(await api.select('members'));
  }

  async function boot() {
    try {
      const s = await api.session();
      if (!s) return setPhase('auth');
      setUser(s.user);
      const mem = await api.select('members');
      if (!mem.some(m => m.user_id === s.user.id)) return setPhase('setup');
      const [h] = await api.select('households');
      setHousehold(h);
      await reload();
      setFin((await api.finance(s.user.id)) || { user_id: s.user.id, income: 0, savings_tl: 0, usd_amount: 0, usd_rate: 0 });
      setPhase('ready');
    } catch (err) {
      setError(err.message);
      setPhase('error');
    }
  }

  useEffect(() => { boot(); }, []);
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible' && phase === 'ready') reload().catch(() => {}); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [phase]);

  // Maaş hareketi gelen kutusuna sorulmaz: gelir zaten sayıldığı için kendiliğinden "maaş" diye kapatılır (iki kez eklenmesin)
  useEffect(() => {
    if (phase !== 'ready' || SHOW || !rows || !user) return;
    (rows.bank_events || []).filter(e => e.status === 'pending' && isSalaryEv(e))
      .forEach(e => actions.patch('bank_events', e.id, { status: 'matched', matched_table: 'maas' }));
  }, [phase, rows?.bank_events, fin?.income]);

  // Maaş gününden itibaren: bu ayın kart ödemesi girilmediyse sor ("Sonra gireceğim" o gün için susturur)
  useEffect(() => {
    if (phase !== 'ready' || SHOW || !rows) return;
    const m = thisMonth();
    if (today() < payday(m)) return;
    let asked = false;
    try { asked = localStorage.getItem('tf-card-asked') === localDay(new Date().toISOString()); } catch { /* yok say */ }
    if (!asked && !cardFor(rows, user.id, m)) setAskCard(true);
  }, [phase, rows === null]);
  // Ayın 5'inden sonra: önceki ayda nakit bakiye kaldıysa devir sor (bir kez; Ekim 2026'dan önceki aylar hariç)
  useEffect(() => {
    if (phase !== 'ready' || SHOW || !rows || !user || askCard) return;
    const now = thisMonth();
    const prev = addM(now, -1);
    if (new Date().getDate() < 5 || prev < '2026-10') return;
    if (carryFor(rows, user.id, now)) return;
    let asked = false;
    try { asked = sessionStorage.getItem(`tf-carry-asked-${now}`) === '1'; } catch { /* yok say */ }
    if (asked) return;
    const left = nakitLeftFor(rows, user.id, prev, Number(fin?.income) || 0, members);
    if (left > 0) setAskCarry({ prev, now, amount: Math.round(left) });
  }, [phase, rows === null, askCard]);
  const closeCardAsk = () => {
    setAskCard(false);
    try { localStorage.setItem('tf-card-asked', localDay(new Date().toISOString())); } catch { /* yok say */ }
  };

  async function guard(fn) {
    try { await fn(); return true; } catch (err) { alert('Kaydedilemedi: ' + err.message); reload().catch(() => {}); return false; }
  }

  const names = Object.fromEntries(members.map(m => [m.user_id, m.display_name]));
  const actions = {
    add: (t, row) => guard(async () => {
      const [r] = await api.insert(t, { household_id: household.id, ...row });
      setRows(s => ({ ...s, [t]: [...s[t], r] }));
      const msg = notifyText(t, r, names[user.id] || 'Eşin');
      if (msg) api.notify(msg).catch(() => {});
    }),
    patch: (t, id, p) => guard(async () => {
      setRows(s => ({ ...s, [t]: s[t].map(r => (r.id === id ? { ...r, ...p } : r)) }));
      await api.update(t, id, p);
    }),
    insertRaw: (t, row) => guard(async () => {
      const [r] = await api.insert(t, row);
      setRows(s => ({ ...s, [t]: [...(s[t] || []), r] }));
    }),
    del: (t, id) => guard(async () => {
      setRows(s => ({ ...s, [t]: s[t].filter(r => r.id !== id) }));
      await api.remove(t, id);
    }),
  };

  async function saveFin(f) {
    setFin(f);
    // Banka bakiyesini sadece banka bağlantısı yazar; ekrandaki eski değer onu ezmesin
    const { bank_balance, bank_balance_at, ...rest } = f;
    await guard(() => api.saveFinance({ ...rest, user_id: user.id }));
  }

  async function signOut() {
    if (!confirm(DEMO ? 'Tüm deneme verileri silinsin mi?' : 'Çıkış yapılsın mı?')) return;
    await api.signOut();
    setRows(null); setHousehold(null); setMembers([]);
    setPhase('loading');
    boot();
  }

  if (phase === 'loading') return html`<div class="welcome"><div class="logo">🏡</div><p class="muted">Yükleniyor…</p></div>`;
  if (phase === 'error') return html`<div class="welcome"><p>Bağlanılamadı</p><p class="hint center">${error}</p><button class="primary" onClick=${() => { setPhase('loading'); boot(); }}>Tekrar dene</button></div>`;
  if (phase === 'auth') return html`<${AuthScreen} onDone=${() => { setPhase('loading'); boot(); }} />`;
  if (phase === 'setup') return html`<${SetupScreen} onDone=${() => { setPhase('loading'); boot(); }} />`;

  ME = user.id;
  const ctx = { uid: user.id, rows, actions, members, names, fin, saveFin, household, signOut, askExitShow: () => setExitingShow(true),
    openBank: () => setBankOpen(true),
    goOzet: () => goTab('month'),
    goSettle: () => { try { localStorage.setItem('tf-ben-page', 'settle'); } catch { /* yok say */ } goTab('money'); },
    savePrefs: async prefs => {
      setMembers(ms => ms.map(m => (m.user_id === user.id ? { ...m, notify_prefs: prefs } : m)));
      await guard(() => api.saveNotifyPrefs(user.id, prefs));
    } };
  const bankPending = (rows.bank_events || []).filter(e => ['card', 'out', 'in'].includes(e.kind) && e.status === 'pending' && e.owner_id === user.id && !isSalaryEv(e))
    .sort((a, b) => (a.occurred_at < b.occurred_at ? -1 : 1));
  const Screen = { month: MonthScreen, shop: ListsScreen, settle: SettleScreen, records: RecordsScreen, money: BenScreen }[tab] || MonthScreen;

  return html`
    <main class="screen" onTouchStart=${onEdgeStart} onTouchEnd=${onEdgeEnd}>
      ${SHOW
        ? html`<button class="demo-badge show" onClick=${() => setExitingShow(true)}>🎭 Gösterim modu · çıkmak için dokun</button>`
        : DEMO && html`<div class="demo-badge">Deneme modu</div>`}
      <${Screen} ctx=${ctx} key=${tab} />
    </main>
    <${Walker} />
    <${Party} />
    ${exitingShow && html`<${ExitShowSheet} onClose=${() => setExitingShow(false)} />`}
    ${askCard && html`<${CardSheet} ctx=${ctx} month=${thisMonth()} prompt=${true} onClose=${closeCardAsk} />`}
    ${!askCard && askCarry && html`<${CarrySheet} ctx=${ctx} ask=${askCarry} onClose=${() => setAskCarry(null)} />`}
    ${!askCard && !askCarry && bankOpen && !bankNew && !SHOW && bankPending.length > 0 && html`
      <${BankInboxSheet} ctx=${ctx} events=${bankPending} onNew=${ev => setBankNew(ev)} onClose=${() => setBankOpen(false)} />`}
    ${bankNew && html`<${ItemForm} ctx=${ctx} kind="expense" month=${bm(budgetDay(bankNew.occurred_at))}
      preset=${{ name: bankNew.merchant || (bankNew.kind === 'card' ? 'Kart harcaması' : 'Giden para'), amount: bankNew.amount, date: budgetDay(bankNew.occurred_at), on_card: bankNew.kind === 'card' }}
      onSaved=${() => actions.patch('bank_events', bankNew.id, { status: 'added' })} onClose=${() => setBankNew(null)} />`}
    <${QuickAdd} onTap=${() => setQuick(true)} />
    ${quick && html`<${ItemForm} ctx=${ctx} kind="expense" month=${thisMonth()} onClose=${() => setQuick(false)} />`}
    <nav class="tabs">
      ${TABS.map(([id, label, icon]) => html`
        <button class=${(tab === id ? 'on' : '') + (id === 'month' ? ' tab-main' : '')} onClick=${() => goTab(id)}>
          <span class="ti">${icon ?? html`<${TodayIcon} />`}</span><span>${label}</span>
        </button>`)}
    </nav>`;
}

document.title = APP_NAME;
document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', APP_NAME);
render(html`<${App} />`, document.getElementById('app'));

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
