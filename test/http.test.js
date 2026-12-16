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

/** بيجيب توكن الفورم من صفحة، وبيستخدمه في أي POST. */
async function csrfFrom(path = '/login') {
  const response = await fetch(`${base}${path}`, { redirect: 'manual' });
  const html = await response.text();
  const cookies = (response.headers.getSetCookie?.() ?? []).map((value) => value.split(';')[0]);
  const cookie = cookies.find((value) => value.startsWith('csrf=')) ?? '';
  const token = /name="_csrf" value="([a-f0-9]{64})"/.exec(html)?.[1] ?? '';
  return { cookie, token };
}

const post = (path, body, jar = '') =>
  fetch(`${base}${path}`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      ...(jar ? { cookie: jar } : {}),
    },
    body: new URLSearchParams(body).toString(),
  });

const cookieFrom = (response) => {
  const raw = response.headers.getSetCookie?.() ?? [];
  const first = raw.find((value) => value.startsWith('sid=')) ?? raw[0] ?? '';
  return first.split(';')[0];
};

/** تسجيل حساب ويرجّع الكوكيز (csrf + sid) للاستخدام في الطلبات اللي بعده. */
async function signup(email, password = 'password123') {
  const { cookie, token } = await csrfFrom('/signup');
  const response = await post('/signup', { email, password, _csrf: token }, cookie);
  const sid = cookieFrom(response);
  return { jar: `${cookie}; ${sid}`, status: response.status, response, token };
}

// الحاسبة ---------------------------------------------------------------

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

// الحساب ---------------------------------------------------------------

test('التسجيل بيعمل جلسة ويفتح شهوري', async () => {
  const { jar, status } = await signup('sara@example.com');
  assert.equal(status, 303);
  const track = await get('/track', jar);
  assert.equal(track.status, 200);
  assert.match(await track.text(), /شهوري/);
});

test('حفظ شهر بيظهر بفاتورته والفرق عن الشهر اللي قبله', async () => {
  const { jar, token } = await signup('omar@example.com');
  const first = await post(
    '/readings',
    { month: '10', year: '2026', kwh: '200', m3: '30', _csrf: token },
    jar
  );
  assert.equal(first.status, 303);
  await post('/readings', { month: '11', year: '2026', kwh: '250', m3: '0', _csrf: token }, jar);

  const html = await (await get('/track', jar)).text();
  assert.match(html, /نوفمبر 2026/);
  assert.match(html, /290\.88/);
  assert.match(html, /196\.08/);
  assert.match(html, /زيادة/);
});

test('نفس الشهر بيتحدث مش بيتكرر', async () => {
  const { jar, token } = await signup('mona@example.com');
  await post('/readings', { month: '11', year: '2026', kwh: '100', _csrf: token }, jar);
  await post('/readings', { month: '11', year: '2026', kwh: '150', _csrf: token }, jar);
  const html = await (await get('/track', jar)).text();
  assert.equal((html.match(/\/readings\/\d+\/delete/g) ?? []).length, 1);
  assert.match(html, /142\.88/);
});

test('مستخدم تاني مبيشوفش شهور غيره ومبيقدرش يمسحها', async () => {
  const a = await signup('a@example.com');
  await post('/readings', { month: '9', year: '2026', kwh: '300', _csrf: a.token }, a.jar);
  const trackA = await (await get('/track', a.jar)).text();
  const id = /\/readings\/(\d+)\/delete/.exec(trackA)?.[1];
  assert.ok(id);

  const b = await signup('b@example.com');
  const deleteAsB = await post(`/readings/${id}/delete`, { _csrf: b.token }, b.jar);
  assert.equal(deleteAsB.status, 303);

  const stillThere = await (await get('/track', a.jar)).text();
  assert.match(stillThere, /سبتمبر 2026/);
});

test('مسح الحساب محتاج كلمة المرور الصح', async () => {
  const { jar, token } = await signup('kareem@example.com');
  await post('/readings', { month: '12', year: '2026', kwh: '120', _csrf: token }, jar);

  const wrong = await post('/account/delete', { password: 'not-the-password', _csrf: token }, jar);
  assert.equal(wrong.status, 403);
  assert.equal((await get('/track', jar)).status, 200);

  const right = await post('/account/delete', { password: 'password123', _csrf: token }, jar);
  assert.equal(right.status, 303);
  assert.equal((await get('/track', jar)).status, 303);
});

test('إيميل مكرر بيترفض', async () => {
  await signup('dup@example.com');
  const again = await signup('dup@example.com');
  assert.equal(again.status, 409);
});

test('كلمة مرور قصيرة بتترفض', async () => {
  const { cookie, token } = await csrfFrom('/signup');
  const response = await post(
    '/signup',
    { email: 'short@example.com', password: '123', _csrf: token },
    cookie
  );
  assert.equal(response.status, 400);
  assert.match(await response.text(), /8 حروف/);
});

test('الدخول الغلط بيرد بنفس الرسالة سواء الإيميل موجود أو لأ', async () => {
  await signup('login@example.com');
  const { cookie, token } = await csrfFrom('/login');

  const wrongPassword = await post(
    '/login',
    { email: 'login@example.com', password: 'wrong-password', _csrf: token },
    cookie
  );
  const unknownEmail = await post(
    '/login',
    { email: 'ghost@example.com', password: 'whatever12', _csrf: token },
    cookie
  );

  assert.equal(wrongPassword.status, 401);
  assert.equal(unknownEmail.status, 401);
  const a = await wrongPassword.text();
  const b = await unknownEmail.text();
  assert.match(a, /الإيميل أو كلمة المرور مش صح/);
  assert.match(b, /الإيميل أو كلمة المرور مش صح/);
  assert.equal(a.includes('login@example.com'), b.includes('ghost@example.com'));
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

// الحمايات ---------------------------------------------------------------

test('كل فورم POST فيه توكن CSRF', async () => {
  const { token } = await csrfFrom('/login');
  assert.equal(token.length, 64);
  const { jar } = await signup('csrfcheck@example.com');
  const track = await (await get('/track', jar)).text();
  const forms = track.match(/<form[^>]*method="post"[^>]*>/g) ?? [];
  assert.ok(forms.length >= 3);
  assert.equal((track.match(/name="_csrf"/g) ?? []).length, forms.length);
});

test('POST من غير توكن أو بتوكن غلط بيترفض', async () => {
  const missing = await post('/login', { email: 'x@example.com', password: 'password123' });
  assert.equal(missing.status, 403);

  const { cookie } = await csrfFrom('/login');
  const forged = await post(
    '/login',
    { email: 'x@example.com', password: 'password123', _csrf: 'a'.repeat(64) },
    cookie
  );
  assert.equal(forged.status, 403);
});

test('الردود فيها هيدرات الحماية', async () => {
  const response = await get('/');
  assert.match(response.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('referrer-policy'), 'same-origin');
  assert.equal(response.headers.get('x-powered-by'), null);
  assert.equal(response.headers.get('strict-transport-security'), null);
});

test('كوكي الجلسة HttpOnly وSameSite', async () => {
  const { cookie, token } = await csrfFrom('/signup');
  const response = await post(
    '/signup',
    { email: 'cookie@example.com', password: 'password123', _csrf: token },
    cookie
  );
  const raw = (response.headers.getSetCookie?.() ?? []).join(' | ');
  assert.match(raw, /sid=[a-f0-9]{64}/);
  assert.match(raw, /HttpOnly/i);
  assert.match(raw, /SameSite=Lax/i);
});

test('محاولات الدخول محدودة', async () => {
  const { cookie, token } = await csrfFrom('/login');
  let last = 0;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const response = await post(
      '/login',
      { email: 'brute@example.com', password: `wrong-${attempt}`, _csrf: token },
      cookie
    );
    last = response.status;
    if (last === 429) break;
  }
  assert.equal(last, 429);
});

test('كلمة المرور مخزنة كـ scrypt hash مش نص', async () => {
  const { jar } = await signup('hash@example.com', 'plaintext-check-123');
  assert.ok(jar);
  const { openDb, findUserByEmail } = await import('../src/db.js');
  const db = await openDb({ url: `file:${join(dir, 'test.db')}` });
  const user = await findUserByEmail(db, 'hash@example.com');
  assert.match(user.password_hash, /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
  assert.ok(!user.password_hash.includes('plaintext-check-123'));
});
