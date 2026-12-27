// Saves the verified Quran reference (surahs, and the page and juz of every
// ayah) into the database. Nothing is saved unless ALL of these hold:
//   1. Tanzil's file has the expected shape (114 surahs, 604 pages, 30 juz, ...)
//   2. the known facts hold (6,236 ayahs, where juz 2, 3, 30 and pages 2, 50, 604 start)
//   3. a second, independent source agrees on every ayah's page and juz
// If a check fails, the differences are reported and NOTHING is chosen or saved.
// It never overwrites: if the tables already hold data, they must be identical.

import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { ReferenceDataError, buildAyahRows, parseTanzil, type AyahRow } from "./tanzil";
import { checkKnownFacts, compareWithSecondSource, describeDifference, type Difference, type SecondSource } from "./verify";

export const TANZIL_URL = "https://tanzil.net/res/text/metadata/quran-data.xml";
export const SECOND_SOURCE_URL = "https://api.quran.com/api/v4/verses/by_chapter/{surah}";

// Thrown when the two sources disagree. Carries every difference.
export class CrossCheckFailed extends Error {
  constructor(public readonly differences: Difference[]) {
    super(`The two sources disagree on ${differences.length} point(s):\n${differences.map(describeDifference).join("\n")}`);
    this.name = "CrossCheckFailed";
  }
}

export type ImportInput = {
  tanzilBytes: Buffer;
  secondSourceBytes: Buffer;
  retrievedAt: Date;
};
export type ImportResult = { status: "imported" | "already_imported"; surahs: number; ayahs: number };

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

export async function importQuranReference(input: ImportInput): Promise<ImportResult> {
  // 1 and 2: the shape, then the known facts.
  const data = parseTanzil(input.tanzilBytes.toString("utf8"));
  const rows = buildAyahRows(data);
  const problems = checkKnownFacts(data, rows);
  if (problems.length > 0) throw new ReferenceDataError(problems);

  // 3: the second source.
  const second = JSON.parse(input.secondSourceBytes.toString("utf8")) as SecondSource;
  const differences = compareWithSecondSource(data, rows, second);
  if (differences.length > 0) throw new CrossCheckFailed(differences);

  // Already imported? Then it must be exactly the same, and nothing is written.
  if ((await prisma.surah.count()) > 0 || (await prisma.quranAyah.count()) > 0) {
    const stored = await prisma.quranAyah.findMany({
      orderBy: [{ surahNumber: "asc" }, { ayahNumber: "asc" }],
      select: { surahNumber: true, ayahNumber: true, page: true, juz: true },
    });
    const same =
      stored.length === rows.length &&
      stored.every((s, i) => s.surahNumber === rows[i].surah && s.ayahNumber === rows[i].ayah && s.page === rows[i].page && s.juz === rows[i].juz);
    if (!same) {
      throw new ReferenceDataError(["the database already holds different Quran reference data; it is never overwritten"]);
    }
    return { status: "already_imported", surahs: data.surahs.length, ayahs: rows.length };
  }

  await prisma.$transaction(
    async (tx) => {
      const source = await tx.referenceSource.create({
        data: {
          name: "Tanzil Quran Navigator metadata (quran-data.xml)",
          url: TANZIL_URL,
          licence: "CC BY (Creative Commons Attribution): credit Tanzil.info",
          version: "metadata version 1.0",
          retrievedAt: input.retrievedAt,
          sha256: sha256(input.tanzilBytes),
        },
      });
      // The cross-check source is recorded too, so the check can be repeated and audited.
      await tx.referenceSource.create({
        data: {
          name: "Quran Foundation API v4: page and juz numbers only, used to cross-check Tanzil",
          url: SECOND_SOURCE_URL,
          licence: "Not stored or shown: used only to compare numbers",
          retrievedAt: input.retrievedAt,
          sha256: sha256(input.secondSourceBytes),
        },
      });
      await tx.surah.createMany({
        data: data.surahs.map((s) => ({
          number: s.number,
          ayahCount: s.ayahCount,
          nameLatin: s.nameLatin,
          nameEnglish: s.nameEnglish,
          sourceId: source.id,
        })),
      });
      for (let i = 0; i < rows.length; i += 2000) {
        await tx.quranAyah.createMany({ data: rows.slice(i, i + 2000).map(toColumns) });
      }

      // Read it back from the database: these totals are what the app will rely on.
      const after = await readBackTotals(tx);
      const wrong = Object.entries(EXPECTED_TOTALS).filter(([name, value]) => after[name as keyof typeof after] !== value);
      if (wrong.length > 0) {
        throw new ReferenceDataError(wrong.map(([name, value]) => `after saving, ${name} is ${after[name as keyof typeof after]}, expected ${value}`));
      }
    },
    { timeout: 60_000 },
  );

  return { status: "imported", surahs: data.surahs.length, ayahs: rows.length };
}

const toColumns = (r: AyahRow) => ({ surahNumber: r.surah, ayahNumber: r.ayah, page: r.page, juz: r.juz });

const EXPECTED_TOTALS = { surahs: 114, ayahs: 6236, pages: 604, juz: 30, ayahCountSum: 6236 };

async function readBackTotals(tx: Pick<typeof prisma, "$queryRaw">) {
  const [r] = await tx.$queryRaw<{ surahs: number; ayahs: number; pages: number; juz: number; ayah_count_sum: number }[]>`
    SELECT (SELECT count(*) FROM surahs)::int AS surahs,
           (SELECT count(*) FROM quran_ayahs)::int AS ayahs,
           (SELECT count(DISTINCT page) FROM quran_ayahs)::int AS pages,
           (SELECT count(DISTINCT juz) FROM quran_ayahs)::int AS juz,
           (SELECT sum(ayah_count) FROM surahs)::int AS ayah_count_sum`;
  return { surahs: r.surahs, ayahs: r.ayahs, pages: r.pages, juz: r.juz, ayahCountSum: r.ayah_count_sum };
}
