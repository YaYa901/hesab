import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.js';

const dir = mkdtempSync(join(tmpdir(), 'hesab-api-'));
let server;
let base;

test.before(async () => {
  const app = await createApp({ dbUrl: `file:${join(dir, 'api.db')}` });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => {
  server?.close();
});

const cookieFrom = (response) => {
  const raw = response.headers.getSetCookie?.() ?? [];
  const first = raw.find((value) => value.startsWith('sid=')) ?? raw[0] ?? '';
  return first.split(';')[0];
};

async function signup(email) {
  const page = await fetch(`${base}/signup`, { redirect: 'manual' });
  const html = await page.text();
  const cookies = (page.headers.getSetCookie?.() ?? []).map((value) => value.split(';')[0]);
  const csrfCookie = cookies.find((value) => value.startsWith('csrf=')) ?? '';
  const token = /name="_csrf" value="([a-f0-9]{64})"/.exec(html)?.[1] ?? '';
  const response = await fetch(`${base}/signup`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: csrfCookie },
    body: new URLSearchParams({ email, password: 'password123', _csrf: token }).toString(),
  });
  return { jar: `${csrfCookie}; ${cookieFrom(response)}`, token };
}

const api = (path, { method = 'GET', body, jar = '', csrf = '' } = {}) =>
  fetch(`${base}${path}`, {
    method,
    headers: {
      accept: 'application/json',
      ...(jar ? { cookie: jar } : {}),
      ...(csrf ? { 'x-csrf-token': csrf } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

test('التعريفة عبر الـ API بترجع نفس رقم الصفحة', async () => {
  const response = await api('/api/tariff?units=250');
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.bill.total.toFixed(2), '290.88');
  assert.equal(data.bill.tier, 3);
});

test('التعريفة بترفض استهلاك مش رقم', async () => {
  const response = await api('/api/tariff?units=abc');
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, 'invalid');
});

test('الـ API محتاج جلسة', async () => {
  const response = await api('/api/readings');
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, 'unauthenticated');
});

test('حفظ شهر عبر الـ API وقراءته من نفس الحساب', async () => {
  const { jar, token } = await signup('api-user@example.com');
  const saved = await api('/api/readings', {
    method: 'POST',
    jar,
    csrf: token,
    body: { month: '11', year: '2026', kwh: '250', m3: '30', note: 'التكييف' },
  });
  assert.equal(saved.status, 201);
  const created = (await saved.json()).reading;
  assert.equal(created.month, '2026-11');
  assert.equal(created.bill.total.toFixed(2), '290.88');
  assert.ok(created.gasBill.total > 0);

  const list = await api('/api/readings', { jar });
  const data = await list.json();
  assert.equal(data.readings.length, 1);
  assert.equal(data.readings[0].note, 'التكييف');

  const again = await api('/api/readings', {
    method: 'POST',
    jar,
    csrf: token,
    body: { month: '11', year: '2026', kwh: '300', m3: '0' },
  });
  assert.equal(again.status, 201);
  const afterUpdate = await (await api('/api/readings', { jar })).json();
  assert.equal(afterUpdate.readings.length, 1);
  assert.equal(afterUpdate.readings[0].kwh, 300);
});

test('الحفظ من غير توكن CSRF مرفوض', async () => {
  const { jar } = await signup('no-csrf@example.com');
  const response = await api('/api/readings', {
    method: 'POST',
    jar,
    body: { month: '11', year: '2026', kwh: '100' },
  });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, 'csrf');
});

test('المدخلات الغلط بترجع 400 برسالة عربية', async () => {
  const { jar, token } = await signup('bad-input@example.com');
  const zero = await api('/api/readings', {
    method: 'POST',
    jar,
    csrf: token,
    body: { month: '11', year: '2026', kwh: '0' },
  });
  assert.equal(zero.status, 400);
  assert.match((await zero.json()).message, /أكبر من صفر/);

  const badMonth = await api('/api/readings', {
    method: 'POST',
    jar,
    csrf: token,
    body: { month: '2026-13', kwh: '120' },
  });
  assert.equal(badMonth.status, 400);
});

test('كل حساب بيشوف شهوره هو بس، ومش بيحذف شهور حد تاني', async () => {
  const first = await signup('owner-a@example.com');
  const created = await (
    await api('/api/readings', {
      method: 'POST',
      jar: first.jar,
      csrf: first.token,
      body: { month: '9', year: '2026', kwh: '180' },
    })
  ).json();

  const second = await signup('owner-b@example.com');
  const theirList = await (await api('/api/readings', { jar: second.jar })).json();
  assert.equal(theirList.readings.length, 0);

  const steal = await api(`/api/readings/${created.reading.id}/delete`, {
    method: 'POST',
    jar: second.jar,
    csrf: second.token,
  });
  assert.equal(steal.status, 404);

  const own = await api(`/api/readings/${created.reading.id}/delete`, {
    method: 'POST',
    jar: first.jar,
    csrf: first.token,
  });
  assert.equal(own.status, 200);
  const after = await (await api('/api/readings', { jar: first.jar })).json();
  assert.equal(after.readings.length, 0);
});

test('صفحة شهوري بترندر الجدول من نفس موديول الواجهة', async () => {
  const { jar, token } = await signup('render@example.com');
  await api('/api/readings', {
    method: 'POST',
    jar,
    csrf: token,
    body: { month: '10', year: '2026', kwh: '200', m3: '25' },
  });
  const page = await fetch(`${base}/track`, { headers: { cookie: jar } });
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /data-delete="\d+"/);
  assert.match(html, /أكتوبر 2026/);
  assert.match(html, /class="chart"/);
});

test('مسارات الـ API الغلط بترجع JSON مش صفحة', async () => {
  const response = await api('/api/nope');
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error, 'not_found');
});
