import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.js';

const dir = mkdtempSync(join(tmpdir(), 'hesab-test-'));
let server;
let base;

test.before(async () => {
  const app = await createApp({ dbUrl: `file:${join(dir, 'test.db')}` });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => {
  server?.close();
});

const get = (path, cookie = '') =>
  fetch(`${base}${path}`, { redirect: 'manual', headers: cookie ? { cookie } : {} });

const post = (path, body, cookie = '') =>
  fetch(`${base}${path}`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      ...(cookie ? { cookie } : {}),
    },
    body: new URLSearchParams(body).toString(),
  });

const cookieFrom = (response) => {
  const raw = response.headers.getSetCookie?.() ?? [];
  const first = raw[0] ?? '';
  return first.split(';')[0];
};

test('الصفحة الرئيسية بتشتغل وبتعرض جدول الشرائح', async () => {
  const response = await get('/');
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /حساب/);
  assert.match(html, /مقابل خدمة العملاء/);
  assert.match(html, /تعريفة أغسطس 2026/);
});

test('حساب 250 ك.و.س بيظهر في الصفحة', async () => {
  const html = await (await get('/?units=250')).text();
  assert.match(html, /290\.88/);
  assert.match(html, /الشريحة الرابعة/);
});

test('مدخلات غلط بتطلع رسالة واضحة مش خطأ سيرفر', async () => {
  const response = await get('/?units=abc');
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /محتاج رقم استهلاك صحيح/);
});

test('الغاز بيتحسب على شرائحه', async () => {
  const html = await (await get('/?mode=gas&units=40')).text();
  assert.match(html, /260\.00/);
  assert.match(html, /متر مكعب/);
});

test('حساب الميزانية بيرجع أقصى استهلاك', async () => {
  const html = await (await get('/?budget=300')).text();
  assert.match(html, /255/);
});

test('صفحة التعريفة فيها الأسعار والمصادر', async () => {
  const html = await (await get('/tariff')).text();
  assert.match(html, /0\.68/);
  assert.match(html, /2\.89/);
  assert.match(html, /sfegypt/);
});

test('التسجيل بيعمل جلسة ويفتح شهوري', async () => {
  const response = await post('/signup', { email: 'sara@example.com', password: 'password123' });
  assert.equal(response.status, 303);
  const cookie = cookieFrom(response);
  assert.match(cookie, /^sid=/);
  const track = await get('/track', cookie);
  assert.equal(track.status, 200);
  assert.match(await track.text(), /شهوري/);
});

test('حفظ شهر بيظهر بفاتورته والفرق عن الشهر اللي قبله', async () => {
  const signup = await post('/signup', { email: 'omar@example.com', password: 'password123' });
  const cookie = cookieFrom(signup);

  const first = await post('/readings', { month: '2026-10', kwh: '200', m3: '30' }, cookie);
  assert.equal(first.status, 303);
  await post('/readings', { month: '2026-11', kwh: '250', m3: '0' }, cookie);

  const html = await (await get('/track', cookie)).text();
  assert.match(html, /نوفمبر 2026/);
  assert.match(html, /290\.88/);
  assert.match(html, /196\.08/); // 200 ك.و.س
  assert.match(html, /زيادة/);
});

test('نفس الشهر بيتحدث مش بيتكرر', async () => {
  const signup = await post('/signup', { email: 'mona@example.com', password: 'password123' });
  const cookie = cookieFrom(signup);
  await post('/readings', { month: '2026-11', kwh: '100' }, cookie);
  await post('/readings', { month: '2026-11', kwh: '150' }, cookie);
  const html = await (await get('/track', cookie)).text();
  assert.equal((html.match(/\/readings\/\d+\/delete/g) ?? []).length, 1);
  assert.match(html, /142\.88/); // 150 ك.و.س = 130.88 + 12 رسوم خدمة
});

test('مستخدم تاني مبيشوفش شهور غيره ومبيقدرش يمسحها', async () => {
  const a = cookieFrom(await post('/signup', { email: 'a@example.com', password: 'password123' }));
  await post('/readings', { month: '2026-09', kwh: '300' }, a);
  const trackA = await (await get('/track', a)).text();
  const id = /\/readings\/(\d+)\/delete/.exec(trackA)?.[1];
  assert.ok(id);

  const b = cookieFrom(await post('/signup', { email: 'b@example.com', password: 'password123' }));
  const deleteAsB = await post(`/readings/${id}/delete`, {}, b);
  assert.equal(deleteAsB.status, 303);

  const stillThere = await (await get('/track', a)).text();
  assert.match(stillThere, /سبتمبر 2026/);
});

test('مسح الحساب محتاج كلمة المرور الصح', async () => {
  const cookie = cookieFrom(await post('/signup', { email: 'kareem@example.com', password: 'password123' }));
  await post('/readings', { month: '2026-12', kwh: '120' }, cookie);

  const wrong = await post('/account/delete', { password: 'not-the-password' }, cookie);
  assert.equal(wrong.status, 403);
  assert.equal((await get('/track', cookie)).status, 200);

  const right = await post('/account/delete', { password: 'password123' }, cookie);
  assert.equal(right.status, 303);
  const after = await get('/track', cookie);
  assert.equal(after.status, 303); // الجلسة اتمسحت
});

test('إيميل مكرر بيترفض', async () => {
  await post('/signup', { email: 'dup@example.com', password: 'password123' });
  const again = await post('/signup', { email: 'dup@example.com', password: 'password123' });
  assert.equal(again.status, 409);
});

test('كلمة مرور قصيرة بتترفض', async () => {
  const response = await post('/signup', { email: 'short@example.com', password: '123' });
  assert.equal(response.status, 400);
  assert.match(await response.text(), /8 حروف/);
});

test('دخول بكلمة غلط بيترفض', async () => {
  await post('/signup', { email: 'login@example.com', password: 'password123' });
  const response = await post('/login', { email: 'login@example.com', password: 'wrong-password' });
  assert.equal(response.status, 401);
});

test('شهوري من غير جلسة بيروح للدخول', async () => {
  const response = await get('/track');
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/login');
});

test('صفحة مش موجودة وصفحة الخصوصية', async () => {
  const missing = await get('/nope');
  assert.equal(missing.status, 404);
  const privacy = await get('/privacy');
  assert.equal(privacy.status, 200);
  assert.match(await privacy.text(), /scrypt/);
});

test('healthz بيرد', async () => {
  const response = await get('/healthz');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
});
