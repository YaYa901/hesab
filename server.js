import express from 'express';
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
  app.use(express.static(join(here, 'public'), { maxAge: '1h' }));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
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
      next();
    } catch (error) {
      next(error);
    }
  });

  const requireUser = (req, res, next) => {
    if (!req.user) {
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
    res.type('html').send(tariffPage({ user: req.user }));
  });

  app.get('/privacy', (req, res) => {
    res.type('html').send(privacyPage({ user: req.user }));
  });

  app.get('/healthz', (req, res) => {
    res.json({ ok: true });
  });

  // الحساب ---------------------------------------------------------------

  app.get('/signup', (req, res) => {
    if (req.user) return res.redirect(303, '/track');
    res.type('html').send(authPage({ mode: 'signup' }));
  });

  app.post('/signup', limiter({ limit: 20 }), async (req, res) => {
    const email = String(req.body.email ?? '').trim();
    const password = String(req.body.password ?? '');
    const errors = validateSignup({ email, password });
    if (errors.length > 0) {
      res.status(400).type('html').send(authPage({ mode: 'signup', error: errors.join(' '), email }));
      return;
    }
    const existing = await store.findUserByEmail(db, email);
    if (existing) {
      res
        .status(409)
        .type('html')
        .send(authPage({ mode: 'signup', error: 'الإيميل ده عليه حساب بالفعل. جرّب تدخل.', email }));
      return;
    }
    const userId = await store.createUser(db, { email, passwordHash: hashPassword(password) });
    await signIn(res, userId);
    res.redirect(303, '/track?saved=new');
  });

  app.get('/login', (req, res) => {
    if (req.user) return res.redirect(303, '/track');
    res.type('html').send(authPage({ mode: 'login' }));
  });

  app.post('/login', limiter({ limit: 20 }), async (req, res) => {
    const email = String(req.body.email ?? '').trim();
    const password = String(req.body.password ?? '');
    const user = await store.findUserByEmail(db, email);
    if (!user || !verifyPassword(password, user.password_hash)) {
      res
        .status(401)
        .type('html')
        .send(authPage({ mode: 'login', error: 'الإيميل أو كلمة المرور مش صح.', email }));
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
    res.type('html').send(trackPage({ user: req.user, readings, notice }));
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
        .send(trackPage({ user: req.user, readings, error: 'كلمة المرور مش صح، فالحساب زي ما هو.' }));
      return;
    }
    await store.deleteUser(db, req.user.id);
    res.setHeader('Set-Cookie', clearCookie());
    res.redirect(303, '/');
  });

  app.use((req, res) => {
    res.status(404).type('html').send(notFoundPage({ user: req.user }));
  });

  app.use((error, req, res, next) => {
    console.error(error);
    if (res.headersSent) return next(error);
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
