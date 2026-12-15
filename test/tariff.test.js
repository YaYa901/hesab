import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ELECTRICITY,
  GAS,
  billFor,
  breakdown,
  parseUnits,
  tierIndex,
  unitsForBudget,
  tierRange,
} from '../public/core/tariff.js';

test('الاستهلاك الصغير في الشريحة الأولى ورسومها 3 جنيه', () => {
  const bill = billFor(50, ELECTRICITY);
  assert.equal(bill.tier, 0);
  assert.equal(bill.consumption, 34);
  assert.equal(bill.serviceFee, 3);
  assert.equal(bill.total, 37);
});

test('حدود الشرائح بتتقفل على الرقم الصح', () => {
  assert.equal(tierIndex(0, ELECTRICITY.blocks), 0);
  assert.equal(tierIndex(50, ELECTRICITY.blocks), 0);
  assert.equal(tierIndex(51, ELECTRICITY.blocks), 1);
  assert.equal(tierIndex(100, ELECTRICITY.blocks), 1);
  assert.equal(tierIndex(101, ELECTRICITY.blocks), 2);
  assert.equal(tierIndex(200, ELECTRICITY.blocks), 2);
  assert.equal(tierIndex(201, ELECTRICITY.blocks), 3);
  assert.equal(tierIndex(350, ELECTRICITY.blocks), 3);
  assert.equal(tierIndex(351, ELECTRICITY.blocks), 4);
  assert.equal(tierIndex(650, ELECTRICITY.blocks), 4);
  assert.equal(tierIndex(651, ELECTRICITY.blocks), 5);
  assert.equal(tierIndex(1000, ELECTRICITY.blocks), 5);
  assert.equal(tierIndex(1001, ELECTRICITY.blocks), 6);
  assert.equal(tierIndex(5000, ELECTRICITY.blocks), 6);
});

test('أمثلة الحساب المعلنة بتطلع بنفس الأرقام', () => {
  // 100 ك.و.س: 34 + 43.68 = 77.68، وخدمة العملاء 6
  assert.equal(billFor(100, ELECTRICITY).total, 83.68);
  // 250 ك.و.س: 270.88 + 20
  assert.equal(billFor(250, ELECTRICITY).total, 290.88);
  // 400 ك.و.س: 553.68 + 50
  assert.equal(billFor(400, ELECTRICITY).total, 603.68);
  // 1200 ك.و.س: 2500.88 + 100
  assert.equal(billFor(1200, ELECTRICITY).total, 2600.88);
});

test('التفصيل بيغطي كل الكمية وبيساوي قيمة الاستهلاك', () => {
  const bill = billFor(777, ELECTRICITY);
  const totalUnits = bill.rows.reduce((sum, row) => sum + row.units, 0);
  const totalCost = bill.rows.reduce((sum, row) => sum + row.cost, 0);
  assert.equal(Math.round(totalUnits * 100) / 100, 777);
  assert.equal(Math.round(totalCost * 100) / 100, bill.consumption);
  assert.equal(bill.rows.length, 6); // ٧٧٧ ك.و.س بتلمس ست شرائح
});

test('الشريحة الجاية بتوضح الباقي والزيادة', () => {
  const bill = billFor(250, ELECTRICITY);
  assert.equal(bill.next.at, 350);
  assert.equal(bill.next.remaining, 100);
  assert.equal(bill.next.feeJump, 30); // 20 → 50
  assert.equal(bill.nearNextTier, false);

  const close = billFor(345, ELECTRICITY);
  assert.equal(close.nearNextTier, true);
  assert.equal(close.next.remaining, 5);

  assert.equal(billFor(1200, ELECTRICITY).next, null);
});

test('سعر الوحدة الحدّي بيتبع الشريحة', () => {
  assert.equal(billFor(40, ELECTRICITY).marginal, 68);
  assert.equal(billFor(300, ELECTRICITY).marginal, 173.6);
  assert.equal(billFor(2000, ELECTRICITY).marginal, 289);
});

test('الغاز بشرائحه التلاتة', () => {
  assert.equal(billFor(20, GAS).total, 120);
  assert.equal(billFor(40, GAS).total, 260);
  assert.equal(billFor(60, GAS).total, 420);
  assert.equal(billFor(100, GAS).total, 900);
  assert.equal(billFor(100, GAS).serviceFee, 0);
});

test('قراءة الأرقام من نص المستخدم', () => {
  assert.equal(parseUnits('250'), 250);
  assert.equal(parseUnits(' 250 '), 250);
  assert.equal(parseUnits('1,250.75'), 1250.75);
  assert.equal(parseUnits('١٢٠'), 120);
  assert.equal(parseUnits('٤٠٫٥'), 40.5);
  assert.equal(parseUnits('0'), 0);
  assert.equal(parseUnits('-30'), 0);
  assert.equal(parseUnits('abc'), 0);
  assert.equal(parseUnits(''), 0);
  assert.equal(parseUnits(undefined), 0);
  assert.equal(parseUnits('Infinity'), 0);
  assert.equal(parseUnits('99999999'), 1_000_000);
});

test('أقصى استهلاك في حدود ميزانية', () => {
  const units = unitsForBudget(300, ELECTRICITY);
  assert.equal(units, 255);
  assert.ok(billFor(units, ELECTRICITY).total <= 300);
  assert.ok(billFor(units + 1, ELECTRICITY).total > 300);
  assert.equal(unitsForBudget(0, ELECTRICITY), 0);
  assert.equal(unitsForBudget('abc', ELECTRICITY), 0);
});

test('الرسوم الإضافية بتتضاف مرة واحدة', () => {
  const bill = billFor(100, ELECTRICITY, { extraFee: 12.5 });
  assert.equal(bill.extra, 12.5);
  assert.equal(bill.total, 96.18);
});

test('نص الشريحة بالعربي', () => {
  assert.equal(tierRange(0, ELECTRICITY.blocks), 'من 0 إلى 50');
  assert.equal(tierRange(1, ELECTRICITY.blocks), 'من 51 إلى 100');
  assert.equal(tierRange(6, ELECTRICITY.blocks), 'أكثر من 1000');
});

test('التفصيل بيدي صفر صفوف للاستهلاك صفر', () => {
  assert.deepEqual(breakdown(0, ELECTRICITY.blocks), []);
  assert.equal(billFor(0, ELECTRICITY).total, 3); // الرسوم بس للشريحة الأولى
});
