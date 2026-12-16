import {
  ELECTRICITY,
  GAS,
  TARIFFS,
  billFor,
  tierRange,
  formatNumber,
  rateText,
} from '../public/core/tariff.js';

import {
  AR_MONTHS,
  AR_ORDINAL,
  esc,
  money,
  monthLabel,
  enrich,
  renderChart,
  renderRows,
  renderStats,
  renderTable,
  unitsText,
} from '../public/track-view.js';

export function currentMonth(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

// الهيكل العام ----------------------------------------------------------

function nav(user, active, csrf = '') {
  const link = (href, label, key) =>
    `<a class="nav-link${active === key ? ' is-active' : ''}" href="${href}">${label}</a>`;
  return `<nav class="nav">
      ${link('/', 'الحاسبة', 'calc')}
      ${link('/tariff', 'التعريفة', 'tariff')}
      ${user ? link('/track', 'شهوري', 'track') : ''}
      ${
        user
          ? `<form class="inline" method="post" action="/logout"><input type="hidden" name="_csrf" value="${esc(csrf)}"><button class="link-button" type="submit">خروج</button></form>`
          : link('/login', 'دخول', 'login')
      }
    </nav>`;
}

function layout({ title, description, body, user, active, csrf = '', scripts = true }) {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="#0f2a3d">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%230f2a3d'/%3E%3Cpath d='M18 5 9 18h6l-1 9 9-13h-6z' fill='%23f0b429'/%3E%3C/svg%3E">
<link rel="stylesheet" href="/styles.css">
</head>
<body>
<header class="site-header">
  <div class="wrap header-inner">
    <a class="brand" href="/">
      <span class="brand-mark">حساب</span>
      <span class="brand-note">فاتورة الكهرباء والغاز</span>
    </a>
    ${nav(user, active, csrf)}
  </div>
</header>
<main class="wrap">
${body}
</main>
<footer class="site-footer">
  <div class="wrap footer-inner">
    <div>
      <p class="small">التعريفة المنزلية المطبّقة من أغسطس 2026، وغاز المنازل من مارس 2026. الأرقام بتتراجع كل ما الوزارة تعلن تعديل.</p>
      <p class="small muted">المصادر: <a href="https://www.vetogate.com/5705982" rel="nofollow noopener">فيتو — أسعار الشرائح ورسوم الخدمة</a> · <a href="https://www.sfegypt.com/62169" rel="nofollow noopener">شرائح الغاز ديسمبر 2026</a></p>
    </div>
    <div class="footer-links small">
      <a href="/tariff">جدول التعريفة</a>
      <a href="/privacy">الخصوصية</a>
    </div>
  </div>
</footer>
${scripts ? '<script type="module" src="/app.js"></script>' : ''}
</body>
</html>`;
}

// الحاسبة ---------------------------------------------------------------

function calcForm({ mode = 'electricity', units = '', extra = '' }) {
  const tariff = TARIFFS[mode] ?? ELECTRICITY;
  return `<form class="calc-card" method="get" action="/" data-calc>
    <div class="segmented" role="group" aria-label="نوع الفاتورة">
      <label><input type="radio" name="mode" value="electricity" ${mode === 'electricity' ? 'checked' : ''}><span>كهرباء</span></label>
      <label><input type="radio" name="mode" value="gas" ${mode === 'gas' ? 'checked' : ''}><span>غاز</span></label>
    </div>
    <label class="field-label" for="units">الاستهلاك الشهري</label>
    <div class="field-row">
      <input class="field-input" id="units" name="units" inputmode="decimal" autocomplete="off"
             value="${esc(units)}" placeholder="${mode === 'gas' ? '40' : '250'}" data-units>
      <span class="field-unit" data-unit-label>${tariff.unit}</span>
    </div>
    <details class="extra-fee" ${extra ? 'open' : ''}>
      <summary>رسوم إضافية من فاتورتك (اختياري)</summary>
      <div class="field-row">
        <input class="field-input" id="extra" name="extra" inputmode="decimal" autocomplete="off"
               value="${esc(extra)}" placeholder="0" data-extra>
        <span class="field-unit">ج.م</span>
      </div>
      <p class="tiny muted">${mode === 'gas' ? 'رسوم وضرائب الفاتورة، لو عندك رقمها من فاتورة قديمة.' : 'أي بنود تانية في الفاتورة الورقية مش من ضمن التعريفة.'}</p>
    </details>
    <button class="button button-wide" type="submit">احسب</button>
    <p class="tiny muted calc-foot">التعريفة: ${esc(tariff.effectiveLabel)}</p>
  </form>`;
}

function resultPanel({ mode, bill, error }) {
  const tariff = TARIFFS[mode] ?? ELECTRICITY;
  if (error) {
    return `<section class="panel panel-error" id="result">
      <p class="panel-title">محتاج رقم استهلاك صحيح</p>
      <p class="muted">${esc(error)}</p>
    </section>`;
  }
  if (!bill || bill.units <= 0) {
    return `<section class="panel" id="result" data-result>
      <p class="panel-title">اكتب الاستهلاك وشوف الفاتورة</p>
      <p class="muted">الحساب بيتم على السيرفر وفي المتصفح بنفس المعادلة، فالناتج واحد.</p>
    </section>`;
  }

  const rows = bill.rows
    .map(
      (row) => `<tr>
        <td>${esc(tierRange(row.index, tariff.blocks))}</td>
        <td class="num-cell"><span class="num" dir="ltr">${unitsText(row.units)}</span> ${esc(tariff.unit)}</td>
        <td class="num-cell">${rateText(row.rate)}</td>
        <td class="num-cell">${money(row.cost)}</td>
      </tr>`
    )
    .join('');

  const nextLine = bill.next
    ? `<p class="next-tier${bill.nearNextTier ? ' is-near' : ''}">
         ${bill.nearNextTier ? '<strong>قربت من الشريحة اللي بعدها.</strong> ' : ''}
         باقي <span class="num" dir="ltr">${unitsText(bill.next.remaining)}</span> ${esc(tariff.unit)}
         وتدخل شريحة ${esc(tierRange(bill.next.index, tariff.blocks))}، وساعتها الوحدة الجاية بتتحاسب بـ
         ${rateText(bill.next.rate)}${bill.next.feeJump > 0 ? ` ومقابل خدمة العملاء بيزيد ${money(bill.next.feeJump)}` : ''}.
       </p>`
    : `<p class="next-tier">إنت في أعلى شريحة، مفيش شريحة بعدها.</p>`;

  return `<section class="panel result" id="result" data-result>
    <div class="result-head">
      <div>
        <p class="result-label">${mode === 'gas' ? 'قيمة استهلاك الغاز' : 'الفاتورة المتوقعة'}</p>
        <p class="result-total" data-total><span class="num" dir="ltr">${formatNumber(bill.total)}</span> <span class="result-currency">ج.م</span></p>
      </div>
      <div class="tier-badge">
        <span class="tier-badge-label">الشريحة ${esc(AR_ORDINAL[bill.tier])}</span>
        <span class="tier-badge-range">${esc(bill.tierRange)} ${esc(tariff.unit)}</span>
      </div>
    </div>
    <table class="breakdown">
      <thead>
        <tr><th>الشريحة</th><th>الكمية</th><th>سعر الوحدة</th><th>التكلفة</th></tr>
      </thead>
      <tbody data-breakdown>${rows}</tbody>
      <tfoot>
        <tr><td colspan="3">قيمة الاستهلاك</td><td class="num-cell" data-consumption>${money(bill.consumption)}</td></tr>
        ${
          bill.serviceFee > 0
            ? `<tr><td colspan="3">${esc(tariff.feeLabel)} (شريحة ${esc(AR_ORDINAL[bill.tier])})</td><td class="num-cell" data-fee>${money(bill.serviceFee)}</td></tr>`
            : ''
        }
        ${
          bill.extra > 0
            ? `<tr><td colspan="3">رسوم إضافية</td><td class="num-cell" data-extra-row>${money(bill.extra)}</td></tr>`
            : ''
        }
        <tr class="total-row"><td colspan="3">الإجمالي</td><td class="num-cell" data-total-cell>${money(bill.total)}</td></tr>
      </tfoot>
    </table>
    ${nextLine}
    <p class="marginal">سعر الوحدة اللي إنت فيها دلوقتي: ${rateText(bill.marginal)} لكل ${esc(tariff.unit)}.</p>
    <p class="tiny muted">${esc(tariff.note)}</p>
  </section>`;
}

function budgetCard({ mode, budget, result, error }) {
  const tariff = TARIFFS[mode] ?? ELECTRICITY;
  return `<section class="panel budget">
    <h2 class="panel-title">عندك ميزانية محددة؟</h2>
    <p class="muted small">اكتب المبلغ اللي مستعد تدفعه في الشهر، ونقولك أقصى استهلاك يوصلك له من غير ما تعدّيه.</p>
    <form class="budget-form" method="get" action="/" data-budget-form>
      <input type="hidden" name="mode" value="${esc(mode)}">
      <div class="field-row">
        <input class="field-input" name="budget" inputmode="decimal" autocomplete="off" value="${esc(budget)}" placeholder="300">
        <span class="field-unit">ج.م</span>
      </div>
      <button class="button button-quiet" type="submit">احسب</button>
    </form>
    ${
      error
        ? `<p class="panel-error-inline">${esc(error)}</p>`
        : result
          ? `<p class="budget-answer">أقصى استهلاك: <strong><span class="num" dir="ltr">${unitsText(result.units)}</span> ${esc(tariff.unit)}</strong> وفاتورته ${money(result.total)}.</p>`
          : ''
    }
  </section>`;
}

const APPLIANCES = [
  { key: 'ac', name: 'تكييف 1.5 حصان', watts: 1200 },
  { key: 'heater', name: 'سخان كهرباء', watts: 2000 },
  { key: 'fridge', name: 'ثلاجة', watts: 150 },
  { key: 'washer', name: 'غسالة', watts: 500 },
  { key: 'iron', name: 'مكواة', watts: 1000 },
  { key: 'tv', name: 'تليفزيون', watts: 100 },
  { key: 'fan', name: 'مروحة', watts: 60 },
  { key: 'lights', name: '٦ لمبات ليد', watts: 60 },
  { key: 'router', name: 'راوتر', watts: 10 },
  { key: 'laptop', name: 'لابتوب', watts: 60 },
];

function estimator() {
  const rows = APPLIANCES.map(
    (item) => `<tr data-appliance data-watts="${item.watts}">
      <td>${esc(item.name)}</td>
      <td class="num-cell muted">${item.watts}</td>
      <td class="num-cell"><input class="field-input field-tiny" name="h_${item.key}" inputmode="decimal" autocomplete="off" value="0" data-hours aria-label="ساعات التشغيل اليومية لـ${esc(item.name)}"></td>
      <td class="num-cell" data-appliance-cost>0</td>
    </tr>`
  ).join('');

  return `<section class="panel estimator" data-estimator>
    <h2 class="panel-title">مين اللي بياكل الكهرباء؟</h2>
    <p class="muted small">اكتب ساعات التشغيل في اليوم لكل جهاز، والتقدير هيبان جنب كل واحد، ومجموع الزيادة على الفاتورة في الآخر.</p>
    <table class="appliances">
      <thead><tr><th>الجهاز</th><th>القدرة (وات)</th><th>ساعات/يوم</th><th>تكلفة الشهر</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p class="estimator-total">مجموع الأجهزة: <strong><span class="num" dir="ltr" data-appliance-kwh>0</span> ك.و.س</strong> في الشهر، بتكلفة حوالي <strong data-appliance-total>0 ج.م</strong>.</p>
    <p class="tiny muted">التقدير على القدرة الاسمية للجهاز وسعر الوحدة في شريحتك الحالية. الأجهزة اللي بتسخّن أو بتبرّد بتسحب أكتر من المكتوب على اللزقة، فخد الرقم كتقدير مش كحساب نهائي.</p>
  </section>`;
}

function tierTable(mode, activeTier = null) {
  const tariff = TARIFFS[mode];
  const rows = tariff.blocks
    .map(
      (block, index) => `<tr${activeTier === index ? ' class="is-active-tier"' : ''}>
        <td>${esc(AR_ORDINAL[index])}</td>
        <td>${esc(tierRange(index, tariff.blocks))}</td>
        <td class="num-cell">${rateText(block.rate)}</td>
        ${tariff.serviceFees ? `<td class="num-cell">${money(tariff.serviceFees[index])}</td>` : ''}
      </tr>`
    )
    .join('');
  return `<table class="tiers">
    <thead><tr><th>الشريحة</th><th>الاستهلاك (${esc(tariff.unit)})</th><th>سعر الوحدة</th>${tariff.serviceFees ? '<th>مقابل خدمة العملاء</th>' : ''}</tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
}

export function homePage({
  user = null,
  csrf = '',
  mode = 'electricity',
  unitsInput = '',
  extra = '',
  bill = null,
  budget = '',
  budgetResult = null,
  budgetError = '',
  error = '',
}) {
  const tariff = TARIFFS[mode] ?? ELECTRICITY;
  const body = `
  <section class="hero">
    <div class="hero-copy">
      <p class="eyebrow">تعريفة أغسطس 2026</p>
      <h1>اعرف فاتورة الكهرباء قبل ما توصل</h1>
      <p class="lead">اكتب استهلاك الشهر، وشوف الشريحة اللي إنت فيها، وتفصيل كل شريحة، وقد إيه فاضل قبل ما تدخل الشريحة اللي بعدها. والغاز كمان على نفس الصفحة.</p>
      <ul class="hero-points">
        <li>الحساب تراكمي زي ما الوزارة بتحسبه، مش ضربة واحدة</li>
        <li>مقابل خدمة العملاء بيتحدد لوحده حسب شريحتك</li>
        <li>لو سجّلت، بتتابع شهورك وتشوف الفرق بين كل شهر</li>
      </ul>
    </div>
    ${calcForm({ mode, units: unitsInput, extra })}
  </section>
  ${resultPanel({ mode, bill, error })}
  <section class="steps">
    <h2 class="section-title">الفاتورة بتتحسب إزاي</h2>
    <ol class="step-list">
      <li><strong>الشريحة بتتحدد بالاستهلاك الكلي.</strong> ٢٥٠ كيلو في الشهر معناها إنك في الشريحة الرابعة.</li>
      <li><strong>كل شريحة بتحاسب الجزء اللي وقع فيها بس.</strong> أول ٥٠ كيلو بسعر، الـ٥٠ اللي بعدهم بسعر تاني، وهكذا.</li>
      <li><strong>مقابل خدمة العملاء بيتحدد بالشريحة.</strong> مرة واحدة في الشهر، وبيزيد كل ما الشريحة تعلى.</li>
    </ol>
  </section>
  <section class="panel tiers-panel">
    <h2 class="panel-title">جدول تعريفة ${esc(tariff.label)}</h2>
    <p class="muted small">${esc(tariff.effectiveLabel)}. ${mode === 'electricity' ? 'الأسعار بالقروش لكل كيلووات ساعة.' : 'الأسعار بالجنيه لكل متر مكعب.'}</p>
    ${tierTable(mode, bill ? bill.tier : null)}
    <p class="tiny muted">${esc(tariff.note)}</p>
  </section>
  ${estimator()}
  ${budgetCard({ mode, budget, result: budgetResult, error: budgetError })}
  ${
    user
      ? ''
      : `<section class="cta">
          <div>
            <h2>عايز تتابع شهورك؟</h2>
            <p class="muted">سجّل بإيميل وكلمة مرور، واحفظ استهلاك كل شهر. بعد كام شهر هتعرف متوسطك وإمتى بتقرب من شريحة أعلى.</p>
          </div>
          <a class="button" href="/signup">اعمل حساب</a>
        </section>`
  }`;
  return layout({
    title: 'حساب — احسب فاتورة الكهرباء والغاز بالشرائح المصرية',
    description:
      'حاسبة فاتورة الكهرباء والغاز في مصر على تعريفة أغسطس 2026: تفصيل الشرائح، مقابل خدمة العملاء، والفرق قبل الشريحة اللي بعدها.',
    body,
    user,
    csrf,
    active: 'calc',
  });
}

// صفحة التعريفة ---------------------------------------------------------

export function tariffPage({ user = null, csrf = '' }) {
  const body = `
  <section class="page-head">
    <h1>جدول التعريفة</h1>
    <p class="lead">الأرقام اللي الحاسبة ماشية عليها، ومصدرها، وتاريخ آخر مراجعة.</p>
  </section>
  <section class="panel">
    <h2 class="panel-title">كهرباء المنازل</h2>
    <p class="muted small">${esc(ELECTRICITY.effectiveLabel)}. الأسعار بالقروش لكل كيلووات ساعة، ومقابل خدمة العملاء بالجنيه شهريًا.</p>
    ${tierTable('electricity')}
  </section>
  <section class="panel">
    <h2 class="panel-title">غاز المنازل</h2>
    <p class="muted small">${esc(GAS.effectiveLabel)}. الأسعار بالجنيه لكل متر مكعب.</p>
    ${tierTable('gas')}
    <p class="tiny muted">${esc(GAS.note)}</p>
  </section>
  <section class="panel">
    <h2 class="panel-title">المصادر وآخر مراجعة</h2>
    <ul class="source-list">
      <li><a href="https://www.vetogate.com/5705982" rel="nofollow noopener">فيتو، ٣ أغسطس ٢٠٢٦</a> — أسعار الشرائح السبع ورسوم خدمة العملاء بعد الزيادة.</li>
      <li><a href="https://www.sfegypt.com/62169" rel="nofollow noopener">شرائح الغاز، ١٤ ديسمبر ٢٠٢٦</a> — ٦ و٨ و١٢ جنيه للمتر، من غير تغيير.</li>
      <li><a href="https://public.amwaly.com/blog/235365" rel="nofollow noopener">أموالي، ٩ ديسمبر ٢٠٢٦</a> — أمثلة حسابية مطابقة لنفس الأرقام.</li>
    </ul>
    <p class="small muted">آخر مراجعة: ١٥ ديسمبر ٢٠٢٦. لو الوزارة أعلنت تعديل، الأرقام في <code>public/core/tariff.js</code> هي المكان الوحيد اللي بيتغير، والحاسبة والجداول بياخدوا منها.</p>
  </section>`;
  return layout({
    title: 'جدول تعريفة الكهرباء والغاز — حساب',
    description: 'شرائح الكهرباء والغاز للمنازل في مصر بأرقامها ومصادرها، وآخر تاريخ مراجعة.',
    body,
    user,
    csrf,
    active: 'tariff',
    scripts: false,
  });
}

// متابعة الشهور ---------------------------------------------------------

export function trackPage({ user, readings, csrf = '', error = '', notice = '' }) {
  const enriched = enrich(readings);
  const rows = renderRows(enriched, csrf);


  const body = `
  <section class="page-head">
    <h1>شهوري</h1>
    <p class="lead">كل شهر بتحفظه بيظهر هنا بفاتورته المحسوبة، والفرق عن الشهر اللي قبله.</p>
  </section>
  ${notice ? `<p class="notice">${esc(notice)}</p>` : ''}
  ${error ? `<p class="notice notice-error">${esc(error)}</p>` : ''}
  <section class="stat-row">${renderStats(enriched)}</section>
  <div id="chart-host">${renderChart(enriched)}</div>
  <section class="panel">
    <h2 class="panel-title">أضف شهر</h2>
    <form class="reading-form" method="post" action="/readings">
      <input type="hidden" name="_csrf" value="${esc(csrf)}">
      <div class="field">
        <span>الشهر</span>
        <div class="month-select">
          <select class="field-input" name="month" aria-label="شهر الاستهلاك">
            ${AR_MONTHS.map((name, index) => `<option value="${index + 1}"${Number(currentMonth().slice(5, 7)) === index + 1 ? ' selected' : ''}>${esc(name)}</option>`).join('')}
          </select>
          <select class="field-input" name="year" aria-label="سنة الاستهلاك">
            ${[Number(currentMonth().slice(0, 4)), Number(currentMonth().slice(0, 4)) - 1].map((year) => `<option value="${year}"${year === Number(currentMonth().slice(0, 4)) ? ' selected' : ''}>${year}</option>`).join('')}
          </select>
        </div>
      </div>
      <label class="field">
        <span>كهرباء (ك.و.س)</span>
        <input class="field-input" name="kwh" inputmode="decimal" placeholder="250" required>
      </label>
      <label class="field">
        <span>غاز (م³) — اختياري</span>
        <input class="field-input" name="m3" inputmode="decimal" placeholder="0">
      </label>
      <label class="field field-wide">
        <span>ملاحظة — اختياري</span>
        <input class="field-input" name="note" maxlength="280" placeholder="مثلاً: التكييف اشتغل أكتر">
      </label>
      <button class="button" type="submit">احفظ الشهر</button>
    </form>
    <p class="tiny muted">لو حفظت نفس الشهر تاني، الأرقام بتتحدث مش بتتكرر.</p>
  </section>
  <section class="panel">
    <h2 class="panel-title">الجدول</h2>
    <div id="readings-table">${renderTable(enriched, csrf)}</div>
  </section>
  <section class="panel danger-zone">
    <h2 class="panel-title">حسابك</h2>
    <p class="muted small">مسح الحساب بيمسح الإيميل وكل الشهور المحفوظة نهائيًا. محتاج تكتب كلمة المرور للتأكيد.</p>
    <form method="post" action="/account/delete" class="reading-form" data-confirm="مسح الحساب نهائيًا؟">
      <input type="hidden" name="_csrf" value="${esc(csrf)}">
      <label class="field">
        <span>كلمة المرور</span>
        <input class="field-input" type="password" name="password" autocomplete="current-password" required>
      </label>
      <button class="button button-danger" type="submit">امسح حسابي</button>
    </form>
  </section>`;

  return layout({
    title: 'شهوري — حساب',
    description: 'متابعة فاتورة الكهرباء شهر بشهر: الفرق بين الشهور، المتوسط، والشريحة الحالية.',
    body,
    user,
    csrf,
    active: 'track',
  });
}

// الدخول والتسجيل -------------------------------------------------------

export function authPage({ mode = 'login', csrf = '', error = '', email = '', notice = '' }) {
  const isLogin = mode === 'login';
  const body = `
  <section class="auth">
    <div class="panel auth-card">
      <h1>${isLogin ? 'دخول' : 'حساب جديد'}</h1>
      <p class="muted small">${isLogin ? 'ادخل عشان تشوف الشهور اللي حفظتها.' : 'إيميل وكلمة مرور، وبس. من غير تأكيد ولا بيانات تانية.'}</p>
      ${notice ? `<p class="notice">${esc(notice)}</p>` : ''}
      ${error ? `<p class="notice notice-error">${esc(error)}</p>` : ''}
      <form method="post" action="${isLogin ? '/login' : '/signup'}">
        <input type="hidden" name="_csrf" value="${esc(csrf)}">
        <label class="field">
          <span>البريد الإلكتروني</span>
          <input class="field-input" type="email" name="email" value="${esc(email)}" autocomplete="email" required>
        </label>
        <label class="field">
          <span>كلمة المرور</span>
          <input class="field-input" type="password" name="password" autocomplete="${isLogin ? 'current-password' : 'new-password'}" minlength="8" required>
        </label>
        <button class="button button-wide" type="submit">${isLogin ? 'ادخل' : 'اعمل الحساب'}</button>
      </form>
      <p class="small muted auth-switch">
        ${isLogin ? 'مفيش حساب؟ <a href="/signup">اعمل واحد</a>' : 'عندك حساب؟ <a href="/login">ادخل</a>'}
      </p>
    </div>
  </section>`;
  return layout({
    title: isLogin ? 'دخول — حساب' : 'حساب جديد — حساب',
    description: 'سجّل عشان تحفظ استهلاك كل شهر وتتابع فاتورتك.',
    body,
    user: null,
    csrf,
    active: 'login',
    scripts: false,
  });
}

// الخصوصية وصفحة 404 ---------------------------------------------------

export function privacyPage({ user = null, csrf = '' }) {
  const body = `
  <section class="page-head">
    <h1>الخصوصية</h1>
    <p class="lead">إيه اللي بيتخزن، وفين، وإزاي يتمسح.</p>
  </section>
  <section class="panel prose">
    <h2>اللي بيتخزن</h2>
    <ul>
      <li>الإيميل اللي سجّلت بيه.</li>
      <li>كلمة المرور كـ hash بـ scrypt مع salt لكل حساب. الباسورد نفسه مش مخزّن ومش ممكن يترجع.</li>
      <li>الشهور اللي بتحفظها: الشهر، الكيلووات، المتر المكعب، والملاحظة اللي بتكتبها.</li>
    </ul>
    <h2>الكوكيز</h2>
    <p>كوكي واحدة اسمها <code>sid</code>، HttpOnly وSameSite=Lax، بتفضل ٣٠ يوم. وظيفتها إنها تعرف إنك مسجّل دخول. مفيش تحليلات ولا إعلانات ولا سكربتات من مواقع تانية.</p>
    <h2>الحساب المجاني</h2>
    <p>الحاسبة نفسها شغالة من غير حساب ومن غير ما تحفظ حاجة. الحفظ بيبدأ بس لما تعمل حساب.</p>
    <h2>مسح البيانات</h2>
    <p>من صفحة <a href="/track">شهوري</a> فيه زرار مسح الحساب. بيمسح الإيميل وكل الشهور والجلسات نهائيًا. الحذف فوري ومش قابل للرجوع.</p>
    <h2>ملاحظات صادقة</h2>
    <p>لو الموقع ده اشتغل على استضافة، سيرفر الاستضافة ممكن يسجّل بيانات تقنية زي عنوان IP ووقت الطلب في اللوجات بتاعته. الكود نفسه مبيعملش كده.</p>
    <p>الأرقام بتتحسب على التعريفة المعلنة ومش بديل عن فاتورة الشركة. لو في فرق، الفاتورة الرسمية هي المرجع.</p>
  </section>`;
  return layout({
    title: 'الخصوصية — حساب',
    description: 'إيه اللي بيتخزن في حساب، وإزاي يتمسح.',
    body,
    user,
    csrf,
    active: '',
    scripts: false,
  });
}

export function notFoundPage({ user = null, csrf = '' }) {
  const body = `<section class="page-head">
    <h1>الصفحة مش موجودة</h1>
    <p class="lead">الرابط ده مش بيوصل لحاجة. <a href="/">ارجع للحاسبة</a>.</p>
  </section>`;
  return layout({
    title: 'مش موجودة — حساب',
    description: 'الصفحة مش موجودة.',
    body,
    user,
    csrf,
    active: '',
    scripts: false,
  });
}
