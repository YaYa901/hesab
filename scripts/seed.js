// بيانات تجريبية للتطوير فقط: بترفض تشتغل في الإنتاج أو على قاعدة فيها مستخدمين.
import * as store from '../src/db.js';
import { hashPassword } from '../src/auth.js';

if (process.env.NODE_ENV === 'production') {
  console.error('السكربت ده للتطوير بس. مش بيشتغل في الإنتاج.');
  process.exit(1);
}

const db = await store.openDb();
const users = await store.countUsers(db);
if (users > 0) {
  console.error(`القاعدة فيها ${users} مستخدم بالفعل. السكربت مش بيضيف بيانات على بيانات حقيقية.`);
  process.exit(1);
}

const email = 'demo@hesab.local';
const password = 'demo12345';
const userId = await store.createUser(db, { email, passwordHash: hashPassword(password) });

const months = [
  { month: '2026-06', kwh: 212, m3: 24, note: 'بداية الصيف' },
  { month: '2026-07', kwh: 318, m3: 21, note: 'التكييف اتشغل' },
  { month: '2026-08', kwh: 396, m3: 20, note: 'أعلى شهر' },
  { month: '2026-09', kwh: 331, m3: 23, note: '' },
  { month: '2026-10', kwh: 243, m3: 31, note: '' },
  { month: '2026-11', kwh: 205, m3: 44, note: 'السخان بدأ' },
];

for (const reading of months) {
  await store.saveReading(db, userId, reading);
}

console.log(`تم إنشاء حساب تجريبي: ${email} / ${password} مع ${months.length} شهور.`);
