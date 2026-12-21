/**
 * "Davlat va huquq asoslari: 8, 9 va 10-sinf" kurslari — har dars/mavzuga bitta test.
 *
 * Manba: prisma/data/huquq-{8,9,10}-sinf-testlar.json — «8–11-sinf Davlat va huquq asoslari
 * yagona test banki» (Excel) dan olingan; har savol — 4 variant, bitta to'g'ri javob,
 * darslik manbasi `explanation`ga yoziladi. 8-sinf: 23 mavzu, 784 savol; 9-sinf: 31 mavzu, 914 savol;
 * 10-sinf: 30 mavzu, 863 savol.
 *
 * Idempotent: kurs (ustoz + sarlavha), mavzu (kurs + tartib raqami) va test
 * (mavzu + sarlavha) allaqachon bo'lsa — qayta yaratilmaydi, faqat yetishmagani qo'shiladi.
 *
 * Ishga tushirish:
 *   GRADE=8 npm run seed:huquq-sinf
 *   GRADE=9 npm run seed:huquq-sinf
 *   GRADE=10 npm run seed:huquq-sinf
 *   (kurs egasi standart holatda — DEFAULT_TEACHER_EMAIL; boshqa ustoz uchun
 *    TEACHER_EMAIL=... bering; kursni darhol nashr qilish uchun: PUBLISH=1 qo'shing)
 * Muhit: DATABASE_URL (.env orqali).
 */

import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '../src/generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

type SourceQuestion = { question: string; options: string[]; correct: number; source: string | null };
type SourceTopic = { lesson: string | null; title: string; questions: SourceQuestion[] };
type Source = { course: { title: string; gradeLevel: number }; topics: SourceTopic[] };

const DESCRIPTIONS: Record<string, string> = {
  '8':
    '8-sinf "Davlat va huquq asoslari" darsligi asosidagi kurs: shaxs, jamiyat va davlat, huquq manbalari ' +
    'va normalari, huquqbuzarlik va yuridik javobgarlik, voyaga yetmaganlarning huquqiy holati. ' +
    'Har bir mavzu darslik sahifalariga bog‘langan test bilan mustahkamlanadi.',
  '9':
    '9-sinf "Davlat va huquq asoslari" darsligi asosidagi kurs: Konstitutsiya, fuqarolik, inson huquq va ' +
    'erkinliklari, Oliy Majlis, Prezident, Vazirlar Mahkamasi, mahalliy hokimiyat va sud hokimiyati. ' +
    'Har bir mavzu darslik sahifalariga bog‘langan test bilan mustahkamlanadi.',
  '10':
    '10-sinf "Davlat va huquq asoslari" darsligi asosidagi kurs: inson huquqlari va ularni himoya qilish, ' +
    'oila huquqi, fuqarolik huquqi asoslari, xalqaro huquq va BMT, O‘zbekiston fuqaroligi. ' +
    'Har bir mavzu darslik sahifalariga bog‘langan test bilan mustahkamlanadi.',
};

// Kurs muqovasi (11-sinf kursi kabi Unsplash rasmi; prod'da 21-dek qo'yilgan).
const COVERS: Record<string, string> = {
  '8': 'https://images.unsplash.com/photo-1436450412740-6b988f486c6b',
  '9': 'https://images.unsplash.com/photo-1450101499163-c8848c66ca85',
  '10': 'https://images.unsplash.com/photo-1505664194779-8beaceb93744',
};

const PASSING_SCORE = 80;

// Kurs muallifi — 11-sinf kursi bilan bir xil ustoz.
const DEFAULT_TEACHER_EMAIL = 'anvarqurbonov1512@gmail.com';

function loadSource(grade: string): Source {
  if (!DESCRIPTIONS[grade]) throw new Error(`GRADE 8, 9 yoki 10 bo'lishi kerak (berildi: "${grade}")`);
  return JSON.parse(readFileSync(join(__dirname, 'data', `huquq-${grade}-sinf-testlar.json`), 'utf8'));
}

function validate(src: Source) {
  for (const t of src.topics) {
    const where = t.lesson ? `${t.lesson}-dars` : t.title;
    if (!t.questions.length) throw new Error(`${where}: savol yo'q`);
    t.questions.forEach((q, i) => {
      if (q.options.length !== 4 || q.options.some((o) => !o.trim())) {
        throw new Error(`${where}, ${i + 1}-savol: 4 ta to'liq variant bo'lishi kerak`);
      }
      if (new Set(q.options).size !== 4) {
        throw new Error(`${where}, ${i + 1}-savol: variantlar takrorlanmasligi kerak`);
      }
      if (!(q.correct >= 0 && q.correct <= 3)) {
        throw new Error(`${where}, ${i + 1}-savol: to'g'ri javob noto'g'ri`);
      }
    });
  }
}

function topicTitle(t: SourceTopic) {
  return t.lesson ? `${t.lesson}-dars. ${t.title}` : t.title;
}

function topicIntro(t: SourceTopic) {
  return t.lesson
    ? `Darslikning ${t.lesson}-darsini o'qib chiqing, so'ng mavzu testini yeching (${t.questions.length} ta savol).`
    : `Darslikdagi atamalarni takrorlang, so'ng testni yeching (${t.questions.length} ta savol).`;
}

async function main() {
  const grade = (process.env.GRADE || '').trim();
  const data = loadSource(grade);
  validate(data);

  const email = (process.env.TEACHER_EMAIL || DEFAULT_TEACHER_EMAIL).trim().toLowerCase();
  const publish = process.env.PUBLISH === '1';

  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
  const prisma = new PrismaClient({ adapter } as ConstructorParameters<typeof PrismaClient>[0]);

  try {
    const user = await prisma.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
      select: { role: true, profile: { select: { id: true } } },
    });
    if (!user?.profile?.id) {
      throw new Error(`Foydalanuvchi topilmadi: ${email} — avval shu email bilan saytda ro'yxatdan o'ting`);
    }
    if (user.role !== 'teacher' && user.role !== 'admin') {
      throw new Error(`${email} ustoz emas (rol: ${user.role})`);
    }
    const teacherId = user.profile.id;

    const category = await prisma.category.findUnique({ where: { slug: 'huquq' } });
    if (!category) throw new Error('"huquq" kategoriyasi topilmadi');

    const now = new Date();
    let course = await prisma.course.findFirst({
      where: { teacherId, title: data.course.title },
      select: { id: true },
    });
    if (course) {
      console.log(`↷ kurs mavjud: ${data.course.title} — yetishmaganlari qo'shiladi`);
    } else {
      course = await prisma.course.create({
        data: {
          teacherId,
          title: data.course.title,
          description: DESCRIPTIONS[grade],
          coverImage: COVERS[grade],
          category: category.name,
          categoryId: category.id,
          subjectCategory: 'law_general',
          targetAudience: data.course.gradeLevel >= 10 ? 'high_school' : 'middle_school',
          gradeLevel: data.course.gradeLevel,
          priceUsd: 0,
          priceUzs: BigInt(0),
          language: 'uz',
          difficultyLevel: 'intermediate',
          isPublished: publish,
          moderationStatus: publish ? 'approved' : 'draft',
          publishedAt: publish ? now : null,
          reviewedAt: publish ? now : null,
        },
        select: { id: true },
      });
      console.log(`✅ kurs yaratildi: ${data.course.title} (${course.id})`);
    }

    let topicsCreated = 0;
    let testsCreated = 0;
    let questionsCreated = 0;

    for (let i = 0; i < data.topics.length; i++) {
      const src = data.topics[i];
      const orderIndex = i + 1;
      const title = topicTitle(src);

      let topic = await prisma.courseTopic.findFirst({
        where: { courseId: course.id, orderIndex },
        select: { id: true, title: true },
      });
      if (topic && topic.title !== title) {
        throw new Error(
          `${orderIndex}-o'rindagi mavzu boshqa ("${topic.title}"), kutilgan: "${title}". To'xtatildi.`,
        );
      }
      if (!topic) {
        topic = await prisma.courseTopic.create({
          data: {
            courseId: course.id,
            title,
            orderIndex,
            description: src.lesson ? `Darslikning ${src.lesson}-darsi: ${src.title}.` : `${src.title}.`,
            content: `# ${src.title}\n\n${topicIntro(src)}`,
            hasQuiz: true,
            isFreePreview: orderIndex === 1,
          },
          select: { id: true, title: true },
        });
        topicsCreated++;
      }

      const testTitle = `${title} — test`;
      const existingTest = await prisma.courseTest.findFirst({
        where: { topicId: topic.id, title: testTitle },
        select: { id: true },
      });
      if (existingTest) continue;

      await prisma.courseTest.create({
        data: {
          teacherId,
          courseId: course.id,
          topicId: topic.id,
          title: testTitle,
          description: `${src.title} mavzusi bo'yicha ${src.questions.length} ta savol. To'g'ri javobdan keyin darslikdagi manba ko'rsatiladi.`,
          passingScore: PASSING_SCORE,
          timeLimitSec: 0,
          allowedAttempts: 0,
          status: 'published',
          randomizeQuestions: true,
          showCorrectAnswers: true,
          totalPoints: src.questions.length,
          moderationStatus: 'approved',
          reviewedAt: now,
          questions: {
            create: src.questions.map((q, qi) => ({
              questionOrder: qi + 1,
              questionText: q.question,
              questionType: 'single',
              options: q.options.map((text, oi) => ({ text, isCorrect: oi === q.correct })),
              correctAnswers: [q.options[q.correct]],
              points: 1,
              explanation: q.source ? `Darslik: ${q.source}` : null,
            })),
          },
        },
      });
      testsCreated++;
      questionsCreated += src.questions.length;
      console.log(`  ✓ ${title} — ${src.questions.length} savol`);
    }

    console.log('\n──────── XULOSA ────────');
    console.log(`Ustoz          : ${email}`);
    console.log(`Kurs           : ${data.course.title} (${publish ? 'nashr qilingan' : 'qoralama'})`);
    console.log(`Yangi mavzular : ${topicsCreated}`);
    console.log(`Yangi testlar  : ${testsCreated}`);
    console.log(`Yangi savollar : ${questionsCreated}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error('❌', e instanceof Error ? e.message : e);
  process.exit(1);
});
