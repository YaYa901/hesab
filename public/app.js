// تحسين تدريجي: نفس الحساب بيتم في المتصفح من غير ما تروح للسيرفر،
// بنفس الموديول اللي السيرفر بيستخدمه، فالأرقام متطابقة.

import {
  TARIFFS,
  billFor,
  formatNumber,
  rateText,
  tierRange,
} from '/core/tariff.js';

const ORDINAL = ['الأولى', 'التانية', 'التالتة', 'الرابعة', 'الخامسة', 'السادسة', 'السابعة'];

const form = document.querySelector('[data-calc]');
const resultHost = document.querySelector('[data-result]');

const money = (value) => `<span class="num" dir="ltr">${formatNumber(value)}</span> ج.م`;
const unitsText = (value) => formatNumber(value, Number.isInteger(Number(value)) ? 0 : 2);

function currentMode() {
  const checked = form?.querySelector('input[name="mode"]:checked');
  return checked?.value === 'gas' ? 'gas' : 'electricity';
}

function renderResult(tariff, bill, error) {
  if (!resultHost) return;
  if (error) {
    resultHost.className = 'panel panel-error';
    resultHost.innerHTML = `<p class="panel-title">محتاج رقم استهلاك صحيح</p><p class="muted">${error}</p>`;
    return;
  }
  if (!bill || bill.units <= 0) {
    resultHost.className = 'panel';
    resultHost.innerHTML = `<p class="panel-title">اكتب الاستهلاك وشوف الفاتورة</p>
      <p class="muted">الحساب بيتم على السيرفر وفي المتصفح بنفس المعادلة، فالناتج واحد.</p>`;
    return;
  }

  const rows = bill.rows
    .map(
      (row) => `<tr>
        <td>${tierRange(row.index, tariff.blocks)}</td>
        <td class="num-cell"><span class="num" dir="ltr">${unitsText(row.units)}</span> ${tariff.unit}</td>
        <td class="num-cell">${rateText(row.rate)}</td>
        <td class="num-cell">${money(row.cost)}</td>
      </tr>`
    )
    .join('');

  const feeRow =
    bill.serviceFee > 0
      ? `<tr><td colspan="3">${tariff.feeLabel} (شريحة ${ORDINAL[bill.tier]})</td><td class="num-cell">${money(bill.serviceFee)}</td></tr>`
      : '';
  const extraRow =
    bill.extra > 0
      ? `<tr><td colspan="3">رسوم إضافية</td><td class="num-cell">${money(bill.extra)}</td></tr>`
      : '';
  const nextLine = bill.next
    ? `<p class="next-tier${bill.nearNextTier ? ' is-near' : ''}">
        ${bill.nearNextTier ? '<strong>قربت من الشريحة اللي بعدها.</strong> ' : ''}
        باقي <span class="num" dir="ltr">${unitsText(bill.next.remaining)}</span> ${tariff.unit}
        وتدخل شريحة ${tierRange(bill.next.index, tariff.blocks)}، وساعتها الوحدة الجاية بتتحاسب بـ
        ${rateText(bill.next.rate)}${bill.next.feeJump > 0 ? ` ومقابل خدمة العملاء بيزيد ${money(bill.next.feeJump)}` : ''}.
      </p>`
    : `<p class="next-tier">إنت في أعلى شريحة، مفيش شريحة بعدها.</p>`;

  resultHost.className = 'panel result';
  resultHost.innerHTML = `
    <div class="result-head">
      <div>
        <p class="result-label">${tariff.mode === 'gas' ? 'قيمة استهلاك الغاز' : 'الفاتورة المتوقعة'}</p>
        <p class="result-total" data-total><span class="num" dir="ltr">${formatNumber(bill.total)}</span> <span class="result-currency">ج.م</span></p>
      </div>
      <div class="tier-badge">
        <span class="tier-badge-label">الشريحة ${ORDINAL[bill.tier]}</span>
        <span class="tier-badge-range">${bill.tierRange} ${tariff.unit}</span>
      </div>
    </div>
    <table class="breakdown">
      <thead><tr><th>الشريحة</th><th>الكمية</th><th>سعر الوحدة</th><th>التكلفة</th></tr></thead>
      <tbody data-breakdown>${rows}</tbody>
      <tfoot>
        <tr><td colspan="3">قيمة الاستهلاك</td><td class="num-cell" data-consumption>${money(bill.consumption)}</td></tr>
        ${feeRow}${extraRow}
        <tr class="total-row"><td colspan="3">الإجمالي</td><td class="num-cell">${money(bill.total)}</td></tr>
      </tfoot>
    </table>
    ${nextLine}
    <p class="marginal">سعر الوحدة اللي إنت فيها دلوقتي: ${rateText(bill.marginal)} لكل ${tariff.unit}.</p>
    <p class="tiny muted">${tariff.note}</p>`;

  highlightTier(bill.tier);
  updateEstimator(tariff, bill);
}

function highlightTier(tier) {
  document.querySelectorAll('.tiers tbody tr').forEach((row, index) => {
    row.classList.toggle('is-active-tier', index === tier);
  });
}

function readNumber(input) {
  if (!input) return 0;
  const raw = String(input.value).replace(/[,\s]/g, '');
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function recompute() {
  const mode = currentMode();
  const tariff = TARIFFS[mode];
  const unitLabel = document.querySelector('[data-unit-label]');
  if (unitLabel) unitLabel.textContent = tariff.unit;
  const unitsInput = document.querySelector('[data-units]');
  if (unitsInput) unitsInput.placeholder = mode === 'gas' ? '40' : '250';
  const extraInput = document.querySelector('[data-extra]');
  const rawUnits = unitsInput ? String(unitsInput.value).trim() : '';

  if (rawUnits === '') {
    renderResult(tariff, null, '');
    return;
  }
  const units = readNumber(unitsInput);
  if (units <= 0) {
    renderResult(tariff, null, 'الاستهلاك لازم يكون رقم أكبر من صفر، زي 250 أو 40.5.');
    return;
  }
  const bill = billFor(units, tariff, { extraFee: readNumber(extraInput) });
  renderResult(tariff, bill, '');
}

function updateEstimator(tariff, bill) {
  const host = document.querySelector('[data-estimator]');
  if (!host) return;
  const base = bill && bill.units > 0 ? bill.units : 0;
  const marginal = bill && bill.units > 0 ? bill.marginal / 100 : TARIFFS.electricity.blocks[0].rate / 100;
  let totalKwh = 0;
  host.querySelectorAll('[data-appliance]').forEach((row) => {
    const watts = Number(row.dataset.watts) || 0;
    const hours = readNumber(row.querySelector('[data-hours]'));
    const kwh = (watts * hours * 30) / 1000;
    totalKwh += kwh;
    const cell = row.querySelector('[data-appliance-cost]');
    if (cell) cell.innerHTML = kwh > 0 ? money(kwh * marginal) : '0';
  });
  const kwhCell = host.querySelector('[data-appliance-kwh]');
  const totalCell = host.querySelector('[data-appliance-total]');
  if (kwhCell) kwhCell.textContent = unitsText(Math.round(totalKwh * 10) / 10);
  if (totalCell) {
    const withAll = billFor(base + totalKwh, TARIFFS.electricity).total;
    const now = billFor(base, TARIFFS.electricity).total;
    const delta = withAll - now;
    totalCell.textContent = `${formatNumber(delta)} ج.م`;
  }
}

form?.addEventListener('input', (event) => {
  if (event.target.matches('[data-units], [data-extra], input[name="mode"]')) recompute();
});

document.querySelectorAll('[data-hours]').forEach((input) => {
  input.addEventListener('input', () => {
    const units = readNumber(document.querySelector('[data-units]'));
    const tariff = TARIFFS[currentMode()];
    updateEstimator(tariff, billFor(units, tariff));
  });
});

document.querySelectorAll('form[data-confirm]').forEach((form) => {
  form.addEventListener('submit', (event) => {
    if (!window.confirm(form.dataset.confirm)) event.preventDefault();
  });
});

if (form) recompute();

// صفحة الشهور -----------------------------------------------------------
// الحفظ والحذف بيمشوا على الـ API (JSON)، والجدول والإحصاءات والرسم البياني
// بيتعاد رسمهم من GET /api/readings من غير ما الصفحة تتعاد. الفورمات نفسها
// بتفضل شغالة من غير جافاسكريبت لأنها بتبعت لنفس المسارات على السيرفر.

import { enrich, monthLabel, renderChart, renderStats, renderTable } from '/track-view.js';

const readingForm = document.querySelector('form.reading-form[action="/readings"]');
const csrfToken = readingForm?.querySelector('input[name="_csrf"]')?.value ?? '';

function toast(message, isError = false) {
  let box = document.getElementById('toast');
  if (!box) {
    box = document.createElement('p');
    box.id = 'toast';
    box.className = 'toast';
    document.body.appendChild(box);
  }
  box.textContent = message;
  box.classList.toggle('is-error', isError);
  box.classList.add('is-visible');
  clearTimeout(box._timer);
  box._timer = setTimeout(() => box.classList.remove('is-visible'), 4000);
}

async function callApi(path, { method = 'GET', body } = {}) {
  try {
    const response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        'X-CSRF-Token': csrfToken,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json().catch(() => ({ ok: false, message: 'حصل خطأ في الاتصال.' }));
    return { ok: response.ok && data.ok !== false, data };
  } catch {
    return { ok: false, data: { ok: false, message: 'مفيش اتصال بالسيرفر.' } };
  }
}

async function refreshReadings() {
  const { ok, data } = await callApi('/api/readings');
  if (!ok) return;
  const enriched = enrich(data.readings);
  const statRow = document.querySelector('.stat-row');
  if (statRow) statRow.innerHTML = renderStats(enriched);
  const tableHost = document.querySelector('#readings-table');
  if (tableHost) tableHost.innerHTML = renderTable(enriched, csrfToken);
  const chartHost = document.querySelector('#chart-host');
  if (chartHost) chartHost.innerHTML = renderChart(enriched);
}

if (readingForm) {
  readingForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = readingForm.querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    const payload = Object.fromEntries(new FormData(readingForm).entries());
    const { ok, data } = await callApi('/api/readings', { method: 'POST', body: payload });
    if (button) button.disabled = false;
    if (!ok) {
      toast(data.message ?? 'مش عارف أحفظ الشهر.', true);
      return;
    }
    readingForm.querySelectorAll('input[name="kwh"], input[name="m3"], input[name="note"]').forEach((input) => {
      if (input.name !== 'm3') input.value = '';
      else input.value = '';
    });
    await refreshReadings();
    toast(`اتحفظ ${monthLabel(data.reading.month)}.`);
  });

  document.addEventListener('submit', async (event) => {
    const form = event.target.closest('form[data-delete]');
    if (!form) return;
    event.preventDefault();
    const { ok, data } = await callApi(`/api/readings/${form.dataset.delete}/delete`, { method: 'POST' });
    if (!ok) {
      toast(data.message ?? 'مش عارف أحذف الشهر.', true);
      return;
    }
    await refreshReadings();
    toast('اتمسح الشهر.');
  });
}
