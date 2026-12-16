import express from 'express';
import { timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as store from './src/db.js';
import { ELECTRICITY, GAS, TARIFFS, billFor, parseUnits, unitsForBudget } from './public/core/tariff.js';
import {
  hashPassword,
  verifyPassword,
  newToken,
  parseCookies,
  sessionCookie,
  clearCookie,
  validateSignup,
} from './src/auth.js';
import {
  homePage,
  tariffPage,
  trackPage,
  authPage,
  privacyPage,
  notFoundPage,
  currentMonth,
} from './src/views.js';

const here = dirname(fileURLToPath(import.meta.url));

function limiter({ limit = 60, windowMs = 60_000 } = {}) {
  const buckets = new Map();
  return (req, res, next) => {
    const key = req.ip || 'unknown';
    const stamp = Date.now();
    const bucket = buckets.get(key);
    if (!bucket || stamp - bucket.start > windowMs) {
      buckets.set(key, { start: stamp, count: 1 });
      return next();
    }
    bucket.count += 1;
    if (bucket.count > limit) {
      res.status(429).type('text').send('حاول تاني بعد شوية.');
      return;
    }
    next();
  };
}

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function createApp(options = {}) {
  const db = await store.openDb({ url: options.dbUrl, authToken: options.dbToken });
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.urlencoded({ extended: false, limit: '64kb' }));
  app.use(express.json({ limit: '32kb' }));
  app.use(express.static(join(here, 'public'), { maxAge: '1h' }));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
    );
    next();
  });

  app.use(async (req, res, next) => {
    try {
      const cookies = parseCookies(req.headers.cookie || '');
      req.sessionToken = cookies.sid;
      req.user = cookies.sid ? await store.findSessionUser(db, cookies.sid) : null;
      // توكن مضاد لتزوير الطلبات: بيتقارن بالحقل المخفي في كل فورم POST.
      const existing = /^[a-f0-9]{64}$/.test(cookies.csrf || '') ? cookies.csrf : '';
      req.csrfToken = existing || newToken();
      if (!existing) {
        res.append(
          'Set-Cookie',
          `csrf=${req.csrfToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24}`
        );
      }
      next();
    } catch (error) {
      next(error);
    }
  });

  const sameToken = (a, b) => {
    const left = Buffer.from(String(a ?? ''));
    const right = Buffer.from(String(b ?? ''));
    return left.length === right.length && timingSafeEqual(left, right);
  };

  app.use((req, res, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    const sent = req.get('x-csrf-token') ?? req.body?._csrf;
    if (!sameToken(sent, req.csrfToken)) {
      if (req.originalUrl.startsWith('/api/')) {
        res.status(403).json({ ok: false, error: 'csrf', message: 'الطلب مرفوض. حدّث الصفحة وجرب تاني.' });
        return;
      }
      res
        .status(403)
        .type('html')
        .send(
          notFoundPage({ user: req.user, csrf: req.csrfToken })
            .replace('الصفحة مش موجودة', 'الطلب مرفوض')
            .replace(
              'الرابط ده مش بيوصل لحاجة. <a href="/">ارجع للحاسبة</a>.',
              'الفورم ده قديم أو مش من الصفحة نفسها. <a href="/">ارجع للحاسبة</a> وحاول تاني.'
            )
        );
      return;
    }
    next();
  });

  const requireUser = (req, res, next) => {
    if (!req.user) {
      if (req.originalUrl.startsWith('/api/')) {
        res.status(401).json({ ok: false, error: 'unauthenticated', message: 'لازم تدخل الأول.' });
        return;
      }
      res.redirect(303, '/login');
      return;
    }
    next();
  };

  const signIn = async (res, userId) => {
    const token = newToken();
    await store.createSession(db, userId, token);
    res.setHeader('Set-Cookie', sessionCookie(token, { secure: process.env.NODE_ENV === 'production' }));
  };

  // الحاسبة -------------------------------------------------------------

  app.get('/', (req, res) => {
    const mode = req.query.mode === 'gas' ? 'gas' : 'electricity';
    const tariff = TARIFFS[mode];
    const unitsInput = typeof req.query.units === 'string' ? req.query.units.trim() : '';
    const extraInput = typeof req.query.extra === 'string' ? req.query.extra.trim() : '';
    const budgetInput = typeof req.query.budget === 'string' ? req.query.budget.trim() : '';

    let bill = null;
    let error = '';
    if (unitsInput !== '') {
      const units = parseUnits(unitsInput);
      if (units <= 0) {
        error = 'الاستهلاك لازم يكون رقم أكبر من صفر، زي 250 أو 40.5.';
      } else {
        bill = billFor(units, tariff, { extraFee: parseUnits(extraInput) });
      }
    }

    let budgetResult = null;
    let budgetError = '';
    if (budgetInput !== '') {
      const cap = parseUnits(budgetInput);
      if (cap <= 0) {
        budgetError = 'اكتب مبلغ أكبر من صفر.';
      } else {
        const units = unitsForBudget(cap, tariff);
        budgetResult = { units, ...billFor(units, tariff) };
      }
    }

    res.type('html').send(
      homePage({
        user: req.user,
        csrf: req.csrfToken,
        mode,
        unitsInput,
        extra: extraInput,
        bill,
        budget: budgetInput,
        budgetResult,
        budgetError,
        error,
      })
    );
  });

  app.get('/tariff', (req, res) => {
    res.type('html').send(tariffPage({ user: req.user, csrf: req.csrfToken }));
  });

  app.get('/privacy', (req, res) => {
    res.type('html').send(privacyPage({ user: req.user, csrf: req.csrfToken }));
  });

  app.get('/healthz', (req, res) => {
    res.json({ ok: true });
  });

  // الحساب ---------------------------------------------------------------

  app.get('/signup', (req, res) => {
    if (req.user) return res.redirect(303, '/track');
    res.type('html').send(authPage({ mode: 'signup', csrf: req.csrfToken }));
  });

  app.post('/signup', limiter({ limit: 20 }), async (req, res) => {
    const email = String(req.body.email ?? '').trim();
    const password = String(req.body.password ?? '');
    const errors = validateSignup({ email, password });
    if (errors.length > 0) {
      res.status(400).type('html').send(authPage({ mode: 'signup', error: errors.join(' '), email, csrf: req.csrfToken }));
      return;
    }
    const existing = await store.findUserByEmail(db, email);
    if (existing) {
      res
        .status(409)
        .type('html')
        .send(authPage({ mode: 'signup', error: 'الإيميل ده عليه حساب بالفعل. جرّب تدخل.', email, csrf: req.csrfToken }));
      return;
    }
    const userId = await store.createUser(db, { email, passwordHash: hashPassword(password) });
    await signIn(res, userId);
    res.redirect(303, '/track?saved=new');
  });

  app.get('/login', (req, res) => {
    if (req.user) return res.redirect(303, '/track');
    res.type('html').send(authPage({ mode: 'login', csrf: req.csrfToken }));
  });

  app.post('/login', limiter({ limit: 20 }), async (req, res) => {
    const email = String(req.body.email ?? '').trim();
    const password = String(req.body.password ?? '');
    const user = await store.findUserByEmail(db, email);
    if (!user || !verifyPassword(password, user.password_hash)) {
      res
        .status(401)
        .type('html')
        .send(authPage({ mode: 'login', error: 'الإيميل أو كلمة المرور مش صح.', email, csrf: req.csrfToken }));
      return;
    }
    await signIn(res, user.id);
    res.redirect(303, '/track');
  });

  app.post('/logout', async (req, res) => {
    if (req.sessionToken) await store.deleteSession(db, req.sessionToken);
    res.setHeader('Set-Cookie', clearCookie());
    res.redirect(303, '/');
  });

  // الشهور ---------------------------------------------------------------

  app.get('/track', requireUser, async (req, res) => {
    const readings = await store.listReadings(db, req.user.id);
    const notice = req.query.saved === 'new' ? 'الحساب جاهز. احفظ أول شهر وهتشوف الفرق من الشهر اللي بعده.' : '';
    res.type('html').send(trackPage({ user: req.user, readings, notice, csrf: req.csrfToken }));
  });

  app.post('/readings', requireUser, async (req, res) => {
    const monthNumber = Number(req.body.month);
    const year = Number(req.body.year);
    const month =
      Number.isInteger(monthNumber) && monthNumber >= 1 && monthNumber <= 12 && Number.isInteger(year)
        ? `${year}-${String(monthNumber).padStart(2, '0')}`
        : String(req.body.month ?? '').trim();
    const kwh = parseUnits(req.body.kwh);
    const m3 = parseUnits(req.body.m3);
    const note = String(req.body.note ?? '').trim();
    if (!MONTH_PATTERN.test(month) || kwh <= 0) {
      const readings = await store.listReadings(db, req.user.id);
      res
        .status(400)
        .type('html')
        .send(
          trackPage({
            user: req.user,
            readings,
            csrf: req.csrfToken,
            error: 'الشهر لازم يكون بصيغة سنة-شهر، والكهرباء لازم تكون أكبر من صفر.',
          })
        );
      return;
    }
    await store.saveReading(db, req.user.id, { month, kwh, m3, note });
    res.redirect(303, '/track');
  });

  app.post('/readings/:id/delete', requireUser, async (req, res) => {
    await store.deleteReading(db, req.user.id, Number(req.params.id));
    res.redirect(303, '/track');
  });

  app.post('/account/delete', requireUser, async (req, res) => {
    const password = String(req.body.password ?? '');
    if (!verifyPassword(password, req.user.password_hash)) {
      const readings = await store.listReadings(db, req.user.id);
      res
        .status(403)
        .type('html')
        .send(
          trackPage({
            user: req.user,
            readings,
            csrf: req.csrfToken,
            error: 'كلمة المرور مش صح، فالحساب زي ما هو.',
          })
        );
      return;
    }
    await store.deleteUser(db, req.user.id);
    res.setHeader('Set-Cookie', clearCookie());
    res.redirect(303, '/');
  });


  // الـ API ---------------------------------------------------------------

  const api = express.Router();

  const readingPayload = (reading) => ({
    id: Number(reading.id),
    month: reading.month,
    kwh: Number(reading.kwh),
    m3: Number(reading.m3),
    note: reading.note,
    createdAt: reading.created_at,
    bill: billFor(reading.kwh, ELECTRICITY),
    gasBill: Number(reading.m3) > 0 ? billFor(reading.m3, GAS) : null,
  });

  api.get('/tariff', (req, res) => {
    const mode = req.query.mode === 'gas' ? 'gas' : 'electricity';
    const units = parseUnits(req.query.units);
    if (!(units > 0)) {
      res.status(400).json({ ok: false, error: 'invalid', message: 'محتاج رقم استهلاك أكبر من صفر.' });
      return;
    }
    res.json({ ok: true, mode, units, bill: billFor(units, TARIFFS[mode]) });
  });

  api.get('/readings', requireUser, async (req, res, next) => {
    try {
      const readings = await store.listReadings(db, req.user.id);
      res.json({ ok: true, readings: readings.map(readingPayload) });
    } catch (error) {
      next(error);
    }
  });

  api.post('/readings', requireUser, async (req, res, next) => {
    try {
      const monthNumber = Number(req.body?.month);
      const year = Number(req.body?.year);
      const month =
        Number.isInteger(monthNumber) && monthNumber >= 1 && monthNumber <= 12 && Number.isInteger(year)
          ? `${year}-${String(monthNumber).padStart(2, '0')}`
          : String(req.body?.month ?? '').trim();
      const kwh = parseUnits(req.body?.kwh);
      const m3 = parseUnits(req.body?.m3);
      const note = String(req.body?.note ?? '').trim();
      if (!MONTH_PATTERN.test(month) || !(kwh > 0)) {
        res.status(400).json({
          ok: false,
          error: 'invalid',
          message: 'الشهر لازم يكون بصيغة سنة-شهر، والكهرباء لازم تكون أكبر من صفر.',
        });
        return;
      }
      const saved = await store.saveReading(db, req.user.id, { month, kwh, m3, note });
      res.status(201).json({ ok: true, reading: readingPayload(saved) });
    } catch (error) {
      next(error);
    }
  });

  api.post('/readings/:id/delete', requireUser, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ ok: false, error: 'invalid', message: 'شهر مش معروف.' });
        return;
      }
      const removed = await store.deleteReading(db, req.user.id, id);
      if (!removed) {
        res.status(404).json({ ok: false, error: 'not_found', message: 'الشهر ده مش موجود على حسابك.' });
        return;
      }
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  app.use('/api', api);

  app.use((req, res) => {
    if (req.originalUrl.startsWith('/api/')) {
      res.status(404).json({ ok: false, error: 'not_found', message: 'المسار مش موجود.' });
      return;
    }
    res.status(404).type('html').send(notFoundPage({ user: req.user, csrf: req.csrfToken }));
  });

  app.use((error, req, res, next) => {
    console.error(error);
    if (res.headersSent) return next(error);
    if (req.originalUrl.startsWith('/api/')) {
      res.status(500).json({ ok: false, error: 'server', message: 'حصلت مشكلة في السيرفر. حاول تاني.' });
      return;
    }
    res.status(500).type('text').send('حصلت مشكلة في السيرفر. حاول تاني.');
  });

  return app;
}

const startedDirectly = process.argv[1] && process.argv[1] === fileURLToPath(import.meta.url);
if (startedDirectly) {
  const port = Number(process.env.PORT ?? 3000);
  const app = await createApp();
  app.listen(port, () => {
    console.log(`حساب شغال على http://localhost:${port}`);
  });
}
