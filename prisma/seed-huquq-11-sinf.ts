/**
 * "Huquq: 11-sinf" kursi — 30 mavzu + har mavzuga bitta test (jami 696 savol).
 *
 * Manba: prisma/data/huquq-11-sinf-testlar.json (darslik bo'yicha tayyorlangan
 * Excel testlar to'plamidan olingan; har savol — 4 variant, bitta to'g'ri javob,
 * darslik manbasi `explanation`ga yoziladi).
 *
 * Idempotent: kurs (ustoz + sarlavha), mavzu (kurs + tartib raqami) va test
 * (mavzu + sarlavha) allaqachon bo'lsa — qayta yaratilmaydi, faqat yetishmagani qo'shiladi.
 *
 * Ishga tushirish:
 *   npm run seed:huquq-11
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
type SourceTopic = { lesson: string; title: string; module: string; questions: SourceQuestion[] };
type Source = { course: { title: string; gradeLevel: number }; topics: SourceTopic[] };

const data: Source = JSON.parse(
  readFileSync(join(__dirname, 'data', 'huquq-11-sinf-testlar.json'), 'utf8'),
);

const COURSE_DESCRIPTION =
  '11-sinf "Huquq" darsligi asosidagi kurs: mehnat, ma’muriy, jinoyat va ekologiya huquqi. ' +
  'Har bir mavzu darslik sahifalariga bog‘langan test bilan mustahkamlanadi.';

const PASSING_SCORE = 80;

// Kurs muallifi — testlar to'plami shu ustoz nomidan chiqadi.
const DEFAULT_TEACHER_EMAIL = 'anvarqurbonov1512@gmail.com';

function validate(src: Source) {
  for (const t of src.topics) {
    if (!t.questions.length) throw new Error(`${t.lesson}-dars: savol yo'q`);
    t.questions.forEach((q, i) => {
      if (q.options.length !== 4 || q.options.some((o) => !o.trim())) {
        throw new Error(`${t.lesson}-dars, ${i + 1}-savol: 4 ta to'liq variant bo'lishi kerak`);
      }
      if (new Set(q.options).size !== 4) {
        throw new Error(`${t.lesson}-dars, ${i + 1}-savol: variantlar takrorlanmasligi kerak`);
      }
      if (!(q.correct >= 0 && q.correct <= 3)) {
        throw new Error(`${t.lesson}-dars, ${i + 1}-savol: to'g'ri javob noto'g'ri`);
      }
    });
  }
}

function topicTitle(t: SourceTopic) {
  return `${t.lesson}-dars. ${t.title}`;
}

async function main() {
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
          description: COURSE_DESCRIPTION,
          category: category.name,
          categoryId: category.id,
          subjectCategory: 'law_general',
          targetAudience: 'high_school',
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
            moduleTitle: src.module,
            description: `Darslikning ${src.lesson}-darsi: ${src.title}.`,
            content: `# ${src.title}\n\nDarslikning ${src.lesson}-darsini o'qib chiqing, so'ng mavzu testini yeching (${src.questions.length} ta savol).`,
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
