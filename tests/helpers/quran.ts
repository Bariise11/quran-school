import { prisma } from "@/lib/prisma";

// A tiny, made-up Quran reference table for tests ONLY (the test database; the
// real one is imported by `npm run quran:import`). The numbers are not the real
// ones, they only have the right SHAPE so the rules can be tested:
//
//   surah 1: 7 ayahs, all on page 1, juz 1
//   surah 2: 6 ayahs; ayahs 1-3 on page 2 (juz 1), ayahs 4-6 on page 3 (juz 2)
//   surah 3 is NOT in the table (to test that it is refused)
export async function seedMiniReference(): Promise<void> {
  const source = await prisma.referenceSource.create({
    data: { name: "test fixture", url: "https://example.invalid", licence: "none", retrievedAt: new Date("2026-01-01T00:00:00Z"), sha256: "0".repeat(64) },
  });
  await prisma.surah.createMany({
    data: [
      { number: 1, ayahCount: 7, nameLatin: "Test One", nameEnglish: "Test One", sourceId: source.id },
      { number: 2, ayahCount: 6, nameLatin: "Test Two", nameEnglish: "Test Two", sourceId: source.id },
    ],
  });
  const ayah = (surahNumber: number, ayahNumber: number, page: number, juz: number) => ({ surahNumber, ayahNumber, page, juz });
  await prisma.quranAyah.createMany({
    data: [
      ...[1, 2, 3, 4, 5, 6, 7].map((n) => ayah(1, n, 1, 1)),
      ...[1, 2, 3].map((n) => ayah(2, n, 2, 1)),
      ...[4, 5, 6].map((n) => ayah(2, n, 3, 2)),
    ],
  });
}
