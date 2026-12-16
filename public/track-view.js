// رسم الإحصاءات والرسم البياني وجدول الشهور: نفس الكود بيشتغل على السيرفر
// (عشان الصفحة تظهر من غير جافاسكريبت) وفي المتصفح (عشان تتحدّث من الـ API
// من غير ما الصفحة تتعاد).
import { ELECTRICITY, GAS, billFor, formatNumber } from './core/tariff.js';

export const AR_MONTHS = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر',
];

export const AR_ORDINAL = [
  'الأولى', 'التانية', 'التالتة', 'الرابعة', 'الخامسة', 'السادسة', 'السابعة',
];

export const esc = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const money = (value) => `<span class="num" dir="ltr">${formatNumber(value)}</span> ج.م`;
export const plain = (value) => formatNumber(value);

/** أرقام الاستهلاك: من غير كسور لو الرقم صحيح. */
export const unitsText = (value) => formatNumber(value, Number.isInteger(Number(value)) ? 0 : 2);

export function monthLabel(month) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(month));
  if (!match) return String(month);
  return `${AR_MONTHS[Number(match[2]) - 1]} ${match[1]}`;
}

export function enrich(readings) {
  return readings.map((reading) => ({
    ...reading,
    bill: billFor(reading.kwh, ELECTRICITY),
    gasBill: reading.m3 > 0 ? billFor(reading.m3, GAS) : null,
  }));
}

export function summarise(enriched) {
  const withBill = enriched.filter((item) => item.kwh > 0);
  const average =
    withBill.length > 0
      ? withBill.reduce((sum, item) => sum + item.bill.total, 0) / withBill.length
      : 0;
  const highest = withBill.reduce(
    (best, item) => (!best || item.bill.total > best.bill.total ? item : best),
    null
  );
  return { withBill, average, highest, latest: enriched[0] ?? null };
}

export function renderStats(enriched) {
  const { withBill, average, highest, latest } = summarise(enriched);
  return `<div class="stat">
      <p class="stat-label">آخر شهر</p>
      <p class="stat-value">${latest ? money(latest.bill.total) : '—'}</p>
      <p class="stat-note">${latest ? esc(monthLabel(latest.month)) : 'لسه مفيش شهور'}</p>
    </div>
    <div class="stat">
      <p class="stat-label">المتوسط</p>
      <p class="stat-value">${withBill.length > 0 ? money(average) : '—'}</p>
      <p class="stat-note">${withBill.length > 0 ? `على ${withBill.length} ${withBill.length === 1 ? 'شهر' : 'شهور'}` : 'بيتحسب بعد أول شهر'}</p>
    </div>
    <div class="stat">
      <p class="stat-label">أعلى شهر</p>
      <p class="stat-value">${highest ? money(highest.bill.total) : '—'}</p>
      <p class="stat-note">${highest ? esc(monthLabel(highest.month)) : '—'}</p>
    </div>
    <div class="stat">
      <p class="stat-label">الشريحة دلوقتي</p>
      <p class="stat-value">${latest && latest.kwh > 0 ? esc(AR_ORDINAL[latest.bill.tier]) : '—'}</p>
      <p class="stat-note">${latest && latest.kwh > 0 ? esc(latest.bill.tierRange) + ' ك.و.س' : '—'}</p>
    </div>`;
}

export function renderChart(enriched) {
  const { withBill } = summarise(enriched);
  const points = [...withBill].slice(0, 12).reverse();
  if (points.length === 0) return '';
  const width = 760;
  const height = 240;
  const padX = 8;
  const padTop = 24;
  const padBottom = 34;
  const innerW = width - padX * 2;
  const innerH = height - padTop - padBottom;
  const max = Math.max(...points.map((point) => point.bill.total), 1);
  const slot = innerW / points.length;
  const barW = Math.min(64, slot * 0.6);

  const bars = points
    .map((point, index) => {
      const h = Math.max(2, (point.bill.total / max) * innerH);
      const x = padX + slot * index + (slot - barW) / 2;
      const y = padTop + innerH - h;
      const label = monthLabel(point.month).split(' ')[0];
      return `<g>
        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="3" class="bar"></rect>
        <text x="${(x + barW / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" class="bar-value" text-anchor="middle">${plain(point.bill.total)}</text>
        <text x="${(x + barW / 2).toFixed(1)}" y="${height - 12}" class="bar-label" text-anchor="middle">${esc(label)}</text>
      </g>`;
    })
    .join('');

  return `<section class="panel chart-panel"><svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="قيمة الفاتورة لكل شهر">
    <line x1="${padX}" y1="${padTop + innerH}" x2="${width - padX}" y2="${padTop + innerH}" class="axis"></line>
    ${bars}
  </svg></section>`;
}

export function renderRows(enriched, csrf = '') {
  return enriched
    .map((item, index) => {
      const previous = enriched[index + 1];
      const diff =
        previous && previous.kwh > 0 && item.kwh > 0
          ? item.bill.total - previous.bill.total
          : null;
      return `<tr>
        <td>${esc(monthLabel(item.month))}</td>
        <td class="num-cell"><span class="num" dir="ltr">${unitsText(item.kwh)}</span></td>
        <td class="num-cell">${money(item.bill.consumption)}</td>
        <td class="num-cell">${money(item.bill.serviceFee)}</td>
        <td class="num-cell"><strong>${money(item.bill.total)}</strong></td>
        <td class="num-cell ${diff === null ? 'muted' : diff > 0 ? 'diff-up' : 'diff-down'}">${
          diff === null
            ? '—'
            : diff === 0
              ? 'زي الشهر اللي فاته'
              : `${diff > 0 ? 'زيادة' : 'نقص'} ${money(Math.abs(diff))}`
        }</td>
        <td class="num-cell muted">${item.m3 > 0 ? `<span class="num" dir="ltr">${unitsText(item.m3)}</span> م³` : '—'}</td>
        <td class="row-actions">
          <form method="post" action="/readings/${item.id}/delete" class="inline" data-delete="${item.id}">
            <input type="hidden" name="_csrf" value="${esc(csrf)}">
            <button class="link-button danger" type="submit">حذف</button>
          </form>
        </td>
      </tr>`;
    })
    .join('');
}

export function renderTable(enriched, csrf = '') {
  if (enriched.length === 0) {
    return `<p class="muted">مفيش شهور محفوظة. ابدأ بالشهر الحالي.</p>`;
  }
  return `<div class="table-scroll"><table class="readings">
    <thead><tr><th>الشهر</th><th>ك.و.س</th><th>الاستهلاك</th><th>خدمة العملاء</th><th>الإجمالي</th><th>الفرق</th><th>غاز</th><th></th></tr></thead>
    <tbody>${renderRows(enriched, csrf)}</tbody>
  </table></div>`;
}
