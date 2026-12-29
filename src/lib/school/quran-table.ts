import { prisma } from "@/lib/prisma";
import { ayahId, type QuranTable } from "./plan-rules";

// The verified Quran table (numbers only), loaded once per run.
export async function loadQuranTable(): Promise<QuranTable> {
  const [surahs, ayahs] = await Promise.all([
    prisma.surah.findMany({ select: { number: true, ayahCount: true } }),
    prisma.quranAyah.findMany({ select: { surahNumber: true, ayahNumber: true, page: true, juz: true } }),
  ]);
  return {
    ayahCounts: new Map(surahs.map((s) => [s.number, s.ayahCount])),
    ayahs: new Map(ayahs.map((a) => [ayahId(a.surahNumber, a.ayahNumber), { page: a.page, juz: a.juz }])),
  };
}
