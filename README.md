# بَين — المستشار القانوني العسكري الذكي

منصة عربية تقدّم **رأياً استشارياً أولياً** في المسائل النظامية العسكرية، مبنياً على النصوص المستوردة في قاعدة المعرفة، مع تحليل المستندات والإدخال الصوتي وقفل الجلسات الحساسة. الإجابات ليست قرارات أو أحكاماً رسمية.

- جدول المتطلبات والتحقق: [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md)
- مسار البيانات والخصوصية وحدود القفل: [docs/PRIVACY-AND-DATA.md](docs/PRIVACY-AND-DATA.md)
- استيراد النصوص النظامية: [knowledge/README.md](knowledge/README.md)

## البنية

| الطبقة | التقنية |
|---|---|
| الواجهة | Vite + React 18 + TypeScript + Tailwind + shadcn/ui، RTL |
| الخادم | Supabase (Lovable Cloud): Postgres + RLS، Storage خاص، Edge Functions (Deno) |
| الذكاء الاصطناعي | واجهة متوافقة مع OpenAI (افتراضياً Lovable AI Gateway) |
| تحويل الكلام | ElevenLabs Scribe أو واجهة `/audio/transcriptions` متوافقة |

الدوال (`supabase/functions`): `legal-advisor` (المحادثة والاسترجاع والتحقق من الاستشهادات)، `documents` (الرفع والاستخراج وOCR والحذف)، `stt-transcribe`، `translate-text`، `compare-cases`، `regulations-list`، و`auto-title`/`ocr-image` (للتوافق مع الإصدارات السابقة). كلها تتحقق من هوية المستخدم بنفسها.

الترحيل: `supabase/migrations/20261214120000_bayn_core_security.sql` (إضافي، لا يحذف بيانات قائمة).

## متغيرات البيئة

**الواجهة** (`.env`، قيم عامة): `VITE_SUPABASE_URL`، `VITE_SUPABASE_PUBLISHABLE_KEY`، `VITE_SUPABASE_PROJECT_ID`.

**الخادم** (أسرار الدوال، الأسماء فقط في [supabase/functions/.env.example](supabase/functions/.env.example)):
`AI_BASE_URL`، `AI_API_KEY` أو `LOVABLE_API_KEY`، `AI_CHAT_MODEL`، `AI_FAST_MODEL`، `AI_VISION_MODEL`، `ELEVENLABS_API_KEY`، `ELEVENLABS_STT_MODEL`، `STT_API_KEY`، `STT_BASE_URL`، `STT_MODEL`، `LEGAL_JURISDICTION_LABEL`، `ALLOWED_ORIGINS`، `QUOTA_SCALE` (للاختبار فقط).
توفّر المنصة تلقائياً: `SUPABASE_URL`، `SUPABASE_ANON_KEY`، `SUPABASE_SERVICE_ROLE_KEY`.

بدون مفتاح ذكاء اصطناعي تُرجع المحادثة 503 برسالة واضحة. وبدون مفتاح تحويل كلام يُرجع الإدخال الصوتي 503 `stt_not_configured`.

## التشغيل المحلي

المتطلبات: Node 22.18+ (مُختبر على 24)، Docker، وSupabase CLI (`npx supabase`).

```
npm install
npx supabase start                      # المنافذ محددة في supabase/config.toml (58320–58329)
npm run dev:ai-stub                     # محاكي محلي لمزود الذكاء والصوت (اختبار فقط)
npx supabase functions serve --env-file supabase/functions/.env.local
npm run dev:local                       # الواجهة على http://localhost:8080 ضد الحزمة المحلية
```

`supabase/functions/.env.local` (غير متتبَّع) للاختبار المحلي:

```
AI_BASE_URL=http://host.docker.internal:58399/v1
AI_API_KEY=stub-key
STT_API_KEY=stub-key
STT_BASE_URL=http://host.docker.internal:58399/v1
QUOTA_SCALE=3
```

`npm run dev:local` يقرأ `.env.localstack.local` (غير متتبَّع) بقيم `npx supabase status`: `VITE_SUPABASE_URL=http://127.0.0.1:58321` و`VITE_SUPABASE_PUBLISHABLE_KEY=<المفتاح المحلي>`. أما `npm run dev` فيستخدم `.env` (المشروع المستضاف).

لاستخدام مزود حقيقي محلياً، ضع `AI_API_KEY` أو `LOVABLE_API_KEY` و`ELEVENLABS_API_KEY` في `.env.local` بدلاً من قيم المحاكي.

## الاختبارات

| الأمر | ما يغطيه |
|---|---|
| `npx tsc -p tsconfig.app.json --noEmit` | أنواع الواجهة |
| `npm run lint` | ESLint |
| `npm test` | Vitest: التحقق من الاستشهادات، التطبيع العربي، تقسيم المواد، فحص الملفات، اختيار سياق المستندات، XSS في Markdown، محلل SSE، مسجّل الصوت |
| `npx supabase test db` | pgTAP: العزل بين المستخدمين، صلاحيات الأعمدة، القفل والرمز، الحصص |
| `npm run test:e2e:api` | 71 فحصاً على الحزمة المحلية مع المحاكي: المحادثة والبث والتكرار والإيقاف، المصادر، المستندات وOCR، الصوت، القفل، الوصول بين المستخدمين، أعطال المزود، الحصص، الحذف |
| `npm run build` | بناء الإنتاج |

## النشر

لم يُنشر أي شيء. **الترحيل والدوال والواجهة يجب أن تُنشر معاً**: الترحيل يسحب صلاحيات أعمدة يعتمد عليها الإصدار القديم من الواجهة، والواجهة الجديدة تحتاج الجداول والدوال الجديدة. لذلك فإن `npm run dev` (الذي يتصل بالمشروع المستضاف غير المرحَّل حالياً) لن يعمل بالواجهة الجديدة قبل النشر؛ استخدم `npm run dev:local`.

قبل النشر إلى Lovable Cloud:

1. راجع الترحيل وطبّقه على قاعدة الإنتاج بعد أخذ نسخة احتياطية.
2. اضبط أسرار الدوال (أعلاه)، ومنها `ALLOWED_ORIGINS` بنطاق التطبيق.
3. انشر الدوال، ثم اختبر بمزود حقيقي: سؤال مع متابعة، رفع PDF ممسوح، إدخال صوتي عربي، قفل وفتح.
4. استورد النصوص النظامية الرسمية (انظر `knowledge/README.md`).

### النشر على Vercel

`vercel.json` جاهز: إطار Vite، وتوجيه كل المسارات إلى `index.html`، وترويسات أمان. الواجهة على Vercel تحتاج مشروع Supabase مرحَّلاً.

**متغيرات البناء في Vercel** (تتقدّم على ملف `.env` الموجود في المستودع):

| المتغير | القيمة |
|---|---|
| `VITE_SUPABASE_URL` | رابط مشروع Supabase المرحَّل |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | المفتاح العام (anon/publishable) لذلك المشروع |
| `VITE_SUPABASE_PROJECT_ID` | معرّف المشروع |
| `VITE_LOVABLE_OAUTH` | `false`: يخفي الدخول بـ Google لأنه يمر عبر خدمة Lovable ولا يعمل خارج استضافتها |

**في مشروع Supabase:**

1. طبّق الترحيلات بالترتيب وانشر الدوال الثماني.
2. أسرار الدوال: `AI_API_KEY` مع `AI_BASE_URL` و`AI_CHAT_MODEL` (مفتاح Lovable لا يعمل خارج Lovable)، و`ELEVENLABS_API_KEY` للصوت (اختياري)، و`ALLOWED_ORIGINS` بنطاق Vercel.
3. Authentication ← URL Configuration: اجعل Site URL نطاق Vercel وأضفه إلى Redirect URLs.
4. Authentication ← Email: خادم البريد المدمج في Supabase لا يرسل رسائل التفعيل إلا لأعضاء فريق المشروع؛ اضبط SMTP خاصاً للمستخدمين الحقيقيين.

## الصيانة

- `legacy/`: الشيفرة المتقاعدة ولقطة المشروع قبل التعديلات (`baseline-2026-12-14.zip`)، خارج البناء والفحص.

- `scripts/maintenance/purge-orphan-documents.mjs`: يحذف ملفات التخزين التي لا يقابلها مستند (مثلاً بعد حذف حساب من لوحة Supabase). يعمل تجريبياً ما لم يُمرَّر `--apply`.
