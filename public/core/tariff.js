// حساب الفاتورة: نفس الموديول بيشتغل على السيرفر وفي المتصفح،
// فالرقم اللي بتشوفه قبل الإرسال هو نفسه اللي بيتحسب في الصفحة.

export const ELECTRICITY = {
  mode: 'electricity',
  label: 'الكهرباء',
  unit: 'ك.و.س',
  unitLong: 'كيلووات ساعة',
  unitStep: '1',
  // السعر بالقروش لكل كيلووات ساعة
  blocks: [
    { upTo: 50, rate: 68 },
    { upTo: 100, rate: 87.36 },
    { upTo: 200, rate: 106.4 },
    { upTo: 350, rate: 173.6 },
    { upTo: 650, rate: 218.4 },
    { upTo: 1000, rate: 235.2 },
    { upTo: null, rate: 289 },
  ],
  // مقابل خدمة العملاء بالجنيه، حسب الشريحة اللي بيقع فيها الاستهلاك
  serviceFees: [3, 6, 12, 20, 50, 60, 100],
  effectiveLabel: 'استهلاك يوليو 2026 (بتُحصّل في فاتورة أغسطس 2026)',
  feeLabel: 'مقابل خدمة العملاء',
  note: 'الحساب على التعريفة المنزلية المعلنة، وبيضاف عليها مقابل خدمة العملاء للشريحة. أي بنود تانية في فاتورتك الورقية (دمغات أو رسوم محلية) مش داخلة هنا.',
};

export const GAS = {
  mode: 'gas',
  label: 'الغاز',
  unit: 'م³',
  unitLong: 'متر مكعب',
  unitStep: '0.1',
  blocks: [
    { upTo: 30, rate: 600 },
    { upTo: 60, rate: 800 },
    { upTo: null, rate: 1200 },
  ],
  serviceFees: null,
  effectiveLabel: 'من مارس 2026، ولسه من غير تغيير في ديسمبر 2026',
  feeLabel: 'رسوم وضرائب الفاتورة',
  note: 'قيمة الاستهلاك بس. فاتورة الغاز فيها رسوم وضرائب مش منشورة بأرقام ثابتة، فلو عندك الرقم من فاتورتك اكتبه في خانة الرسوم.',
};

export const TARIFFS = { electricity: ELECTRICITY, gas: GAS };

const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

/** رقم الاستهلاك من نص المستخدم: بيقبل الفاصلة العادية والعشرية ويرفض السالب. */
export function parseUnits(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : 0;
  const text = String(raw ?? '')
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[,\u066C\s]/g, '')
    .replace(/٫/g, '.');
  if (text === '') return 0;
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(value, 1_000_000);
}

/** رقم الشريحة (من 0) اللي بيقع فيها الاستهلاك. */
export function tierIndex(units, blocks) {
  for (let index = 0; index < blocks.length; index += 1) {
    const limit = blocks[index].upTo;
    if (limit === null || units <= limit) return index;
  }
  return blocks.length - 1;
}

const blockStart = (index, blocks) => (index === 0 ? 0 : blocks[index - 1].upTo);

/** تفصيل كل شريحة: الكمية اللي وقعت فيها × سعرها. */
export function breakdown(units, blocks) {
  const rows = [];
  let remaining = units;
  for (let index = 0; index < blocks.length && remaining > 0; index += 1) {
    const start = blockStart(index, blocks);
    const limit = blocks[index].upTo;
    const size = limit === null ? remaining : limit - start;
    const used = Math.min(remaining, size);
    if (used > 0) {
      rows.push({
        index,
        from: start,
        to: limit,
        units: round2(used),
        rate: blocks[index].rate,
        cost: round2((used * blocks[index].rate) / 100),
      });
    }
    remaining = round2(remaining - used);
  }
  return rows;
}

export function tierRange(index, blocks) {
  const start = blockStart(index, blocks);
  const limit = blocks[index]?.upTo;
  if (limit === null) return `أكثر من ${start}`;
  if (start === 0) return `من 0 إلى ${limit}`;
  return `من ${start + 1} إلى ${limit}`;
}

/**
 * فاتورة كاملة: تفصيل الشرائح + رسوم الخدمة + إجمالي،
 * ومعاها الشريحة الجاية والزيادة اللي هتحصل لو دخلتها.
 */
export function billFor(units, tariff, { extraFee = 0 } = {}) {
  const safeUnits = parseUnits(units);
  const rows = breakdown(safeUnits, tariff.blocks);
  const consumption = round2(rows.reduce((sum, row) => sum + row.cost, 0));
  const index = tierIndex(safeUnits, tariff.blocks);
  const serviceFee = tariff.serviceFees ? tariff.serviceFees[index] : 0;
  const extra = round2(Math.max(0, parseUnits(extraFee)));
  const total = round2(consumption + serviceFee + extra);

  const currentLimit = tariff.blocks[index]?.upTo;
  const next = currentLimit === null || currentLimit === undefined
    ? null
    : {
        index: index + 1,
        at: currentLimit,
        remaining: round2(currentLimit - safeUnits),
        fee: tariff.serviceFees ? tariff.serviceFees[index + 1] : 0,
        feeJump: tariff.serviceFees ? tariff.serviceFees[index + 1] - serviceFee : 0,
        rate: tariff.blocks[index + 1].rate,
      };

  return {
    units: safeUnits,
    mode: tariff.mode,
    unit: tariff.unit,
    tier: index,
    tierRange: tierRange(index, tariff.blocks),
    rows,
    consumption,
    serviceFee,
    extra,
    total,
    next,
    marginal: tariff.blocks[index].rate,
    nearNextTier: Boolean(next && next.remaining <= Math.max(10, safeUnits * 0.1)),
  };
}

/** أكبر استهلاك ممكن من غير ما تعدّي ميزانية معينة. */
export function unitsForBudget(budget, tariff, { extraFee = 0 } = {}) {
  const cap = parseUnits(budget);
  if (cap <= 0) return 0;
  let low = 0;
  let high = 1_000_000;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const bill = billFor(mid, tariff, { extraFee });
    if (bill.total <= cap) low = mid;
    else high = mid - 1;
  }
  return low;
}

export function formatNumber(value, digits = 2) {
  const number = Number(value) || 0;
  return number.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export const egp = (value) => `${formatNumber(value)} ج.م`;
export const rateText = (rate) => `${formatNumber(rate / 100, rate % 100 === 0 ? 0 : 2)} ج.م`;
