import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { DataCredit } from "@/app/_components/data-credit";
import { prisma } from "@/lib/prisma";
import { CrossCheckFailed, importQuranReference } from "@/lib/quran/import";
import { ReferenceDataError, buildAyahRows, parseTanzil } from "@/lib/quran/tanzil";
import { checkKnownFacts, compareWithSecondSource, type SecondSource } from "@/lib/quran/verify";
import { disconnect, resetDatabase } from "./helpers/db";

const TANZIL_FILE = "data/reference/quran-data.xml";
const SECOND_FILE = "data/reference/quran-com-pages.json";
const xml = readFileSync(TANZIL_FILE, "utf8");
const data = parseTanzil(xml);
const rows = buildAyahRows(data);

// A "second source" built from the same rows, for tests that need an agreeing
// source without the network. (The real one is tested below when it is on disk.)
function secondFrom(source: typeof rows): SecondSource {
  const chapters: Record<string, [number, number][]> = {};
  for (const r of source) (chapters[String(r.surah)] ??= []).push([r.page, r.juz]);
  return { chapters };
}
const asBytes = (value: unknown) => Buffer.from(JSON.stringify(value), "utf8");
const input = (second: unknown = secondFrom(rows), tanzil = Buffer.from(xml, "utf8")) => ({
  tanzilBytes: tanzil,
  secondSourceBytes: asBytes(second),
  retrievedAt: new Date("2026-12-27T12:00:00Z"),
});
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

beforeEach(resetDatabase);
afterAll(disconnect);

describe("Tanzil's file, read and turned into one row per ayah", () => {
  it("has 114 surahs, 604 pages, 30 juz and 6,236 ayahs", () => {
    expect(data.surahs).toHaveLength(114);
    expect(data.pageStarts).toHaveLength(604);
    expect(data.juzStarts).toHaveLength(30);
    expect(rows).toHaveLength(6236);
    expect(data.surahs.reduce((sum, s) => sum + s.ayahCount, 0)).toBe(6236);
  });

  it("puts the known boundaries where they are in the mushaf", () => {
    const first = (field: "page" | "juz", value: number) => rows.find((r) => r[field] === value)!;
    expect([first("juz", 2).surah, first("juz", 2).ayah]).toEqual([2, 142]);
    expect([first("juz", 3).surah, first("juz", 3).ayah]).toEqual([2, 253]);
    expect([first("juz", 30).surah, first("juz", 30).ayah]).toEqual([78, 1]);
    expect([first("page", 2).surah, first("page", 2).ayah]).toEqual([2, 1]);
    expect([first("page", 50).surah, first("page", 50).ayah]).toEqual([3, 1]);
    expect([first("page", 604).surah, first("page", 604).ayah]).toEqual([112, 1]);
  });

  it("puts all of Al-Fatiha on page 1 and the last surah on page 604", () => {
    expect(rows.filter((r) => r.surah === 1).every((r) => r.page === 1 && r.juz === 1)).toBe(true);
    expect(rows.filter((r) => r.surah === 114).every((r) => r.page === 604 && r.juz === 30)).toBe(true);
  });

  it("never goes backwards: pages and juz only increase, by at most one step", () => {
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i].page - rows[i - 1].page).toBeGreaterThanOrEqual(0);
      expect(rows[i].page - rows[i - 1].page).toBeLessThanOrEqual(1);
      expect(rows[i].juz - rows[i - 1].juz).toBeGreaterThanOrEqual(0);
      expect(rows[i].juz - rows[i - 1].juz).toBeLessThanOrEqual(1);
    }
  });

  it("passes every known-fact check", () => {
    expect(checkKnownFacts(data, rows)).toEqual([]);
  });

  it("contains no Quran text: the rows are four numbers", () => {
    expect(Object.keys(rows[0]).sort()).toEqual(["ayah", "juz", "page", "surah"]);
    expect(Object.keys(data.surahs[0]).sort()).toEqual(["ayahCount", "nameEnglish", "nameLatin", "number"]);
  });
});

describe("refusing a damaged Tanzil file", () => {
  const damage = (from: string | RegExp, to: string) => {
    const changed = xml.replace(from, to);
    expect(changed).not.toBe(xml); // the damage really happened
    return changed;
  };

  it("refuses a missing page", () => {
    expect(() => parseTanzil(damage(/<page index="300"[^>]*>/, ""))).toThrow(/expected 604 pages, found 603/);
  });

  it("refuses a juz that starts at an ayah that does not exist", () => {
    expect(() => parseTanzil(damage(/(<juz index="2" sura="2" aya=")142"/, "$1999\""))).toThrow(/not an ayah/);
  });

  it("refuses starts that go backwards", () => {
    expect(() => parseTanzil(damage(/(<page index="3" sura=")2(" aya=")\d+"/, '$11$21"'))).toThrow(/does not start after/);
  });

  it("refuses a wrong ayah count", () => {
    expect(() => parseTanzil(damage(/(<sura index="1" ayas=")7"/, '$1700"'))).toThrow(/bad ayah count/);
  });

  it("does not parse a file with no data at all", () => {
    expect(() => parseTanzil("<quran></quran>")).toThrow(ReferenceDataError);
  });

  it("catches a start that is valid in shape but wrong in fact (juz 2 moved by one ayah)", () => {
    const moved = parseTanzil(damage(/(<juz index="2" sura="2" aya=")142"/, '$1143"'));
    expect(checkKnownFacts(moved, buildAyahRows(moved)).join("\n")).toMatch(/juz 2 should start at 2:142, it starts at 2:143/);
  });
});

describe("comparing with a second source", () => {
  it("finds no difference when they agree", () => {
    expect(compareWithSecondSource(data, rows, secondFrom(rows))).toEqual([]);
  });

  it("reports one changed page exactly, without choosing between the sources", () => {
    const second = secondFrom(rows);
    const before = second.chapters["2"][141][0];
    second.chapters["2"][141][0] = before + 1;
    expect(compareWithSecondSource(data, rows, second)).toEqual([
      { surah: 2, ayah: 142, what: "page", tanzil: before, second: before + 1 },
    ]);
  });

  it("reports a changed juz", () => {
    const second = secondFrom(rows);
    second.chapters["78"][0][1] = 29;
    expect(compareWithSecondSource(data, rows, second)).toEqual([
      { surah: 78, ayah: 1, what: "juz", tanzil: 30, second: 29 },
    ]);
  });

  it("reports a different ayah count and the ayah that is missing", () => {
    const second = secondFrom(rows);
    second.chapters["1"].pop();
    const found = compareWithSecondSource(data, rows, second);
    expect(found.map((d) => d.what).sort()).toEqual(["ayah_count", "missing_in_second_source"]);
  });

  it("reports an extra ayah and an extra chapter", () => {
    const second = secondFrom(rows);
    second.chapters["114"].push([604, 30]);
    second.chapters["115"] = [[604, 30]];
    const found = compareWithSecondSource(data, rows, second);
    expect(found.map((d) => d.what)).toContain("missing_in_tanzil");
    expect(found.filter((d) => d.surah === 115)).toHaveLength(1);
  });

  it.skipIf(!existsSync(SECOND_FILE))("agrees with the REAL second source, ayah by ayah (when it has been downloaded)", () => {
    const real = JSON.parse(readFileSync(SECOND_FILE, "utf8")) as SecondSource;
    expect(compareWithSecondSource(data, rows, real)).toEqual([]);
  });
});

const counts = async () => ({
  surahs: await prisma.surah.count(),
  ayahs: await prisma.quranAyah.count(),
  sources: await prisma.referenceSource.count(),
});

describe("importing into the database", () => {
  it("saves 114 surahs and 6,236 ayahs covering all 604 pages and 30 juz", async () => {
    const result = await importQuranReference(input());
    expect(result).toEqual({ status: "imported", surahs: 114, ayahs: 6236 });

    expect(await counts()).toEqual({ surahs: 114, ayahs: 6236, sources: 2 });
    expect((await prisma.quranAyah.groupBy({ by: ["page"] })).length).toBe(604);
    expect((await prisma.quranAyah.groupBy({ by: ["juz"] })).length).toBe(30);
    const sum = await prisma.surah.aggregate({ _sum: { ayahCount: true } });
    expect(sum._sum.ayahCount).toBe(6236);
  });

  it("stores what was imported: the known boundaries, read back from the database", async () => {
    await importQuranReference(input());
    const where = (surahNumber: number, ayahNumber: number) =>
      prisma.quranAyah.findUniqueOrThrow({ where: { surahNumber_ayahNumber: { surahNumber, ayahNumber } } });
    expect(await where(1, 7)).toMatchObject({ page: 1, juz: 1 });
    expect(await where(2, 141)).toMatchObject({ juz: 1 });
    expect(await where(2, 142)).toMatchObject({ juz: 2 });
    expect(await where(78, 1)).toMatchObject({ juz: 30 });
    expect(await where(112, 1)).toMatchObject({ page: 604 });
  });

  it("records where the data came from, with the file's real checksum and the Tanzil licence", async () => {
    const tanzil = Buffer.from(xml, "utf8");
    await importQuranReference(input(secondFrom(rows), tanzil));
    const source = await prisma.referenceSource.findFirstOrThrow({ where: { url: { contains: "tanzil.net" } } });
    expect(source.sha256).toBe(sha256(readFileSync(TANZIL_FILE)));
    expect(source.licence).toMatch(/CC BY/);
    expect(source.licence).toMatch(/Tanzil/);
    expect(await prisma.surah.count({ where: { sourceId: source.id } })).toBe(114);
  });

  it("running it again changes nothing", async () => {
    await importQuranReference(input());
    const again = await importQuranReference(input());
    expect(again.status).toBe("already_imported");
    expect(await counts()).toEqual({ surahs: 114, ayahs: 6236, sources: 2 });
  });

  it("refuses to overwrite different data that is already there", async () => {
    await importQuranReference(input());
    await prisma.$executeRawUnsafe(`UPDATE "quran_ayahs" SET "page" = 5 WHERE "surah_number" = 1 AND "ayah_number" = 1`);

    await expect(importQuranReference(input())).rejects.toThrow(/never overwritten/);
    const kept = await prisma.quranAyah.findUniqueOrThrow({ where: { surahNumber_ayahNumber: { surahNumber: 1, ayahNumber: 1 } } });
    expect(kept.page).toBe(5);
  });

  it("STOPS when the second source differs by one ayah, shows the difference and saves nothing", async () => {
    const second = secondFrom(rows);
    second.chapters["3"][0][0] = 49; // Tanzil says 3:1 is on page 50

    const error = await importQuranReference(input(second)).catch((e) => e);

    expect(error).toBeInstanceOf(CrossCheckFailed);
    expect(error.differences).toEqual([{ surah: 3, ayah: 1, what: "page", tanzil: 50, second: 49 }]);
    expect(error.message).toContain("3:1: page (Tanzil: 50, second source: 49)");
    expect(await counts()).toEqual({ surahs: 0, ayahs: 0, sources: 0 });
  });

  it("STOPS when Tanzil's file fails a known fact, even if the second source agrees with it", async () => {
    const wrong = Buffer.from(xml.replace(/(<juz index="2" sura="2" aya=")142"/, '$1143"'), "utf8");
    const wrongRows = buildAyahRows(parseTanzil(wrong.toString("utf8")));

    await expect(importQuranReference(input(secondFrom(wrongRows), wrong))).rejects.toThrow(ReferenceDataError);
    expect(await counts()).toEqual({ surahs: 0, ayahs: 0, sources: 0 });
  });

  it("STOPS on a damaged Tanzil file and saves nothing", async () => {
    const damaged = Buffer.from(xml.replace(/<page index="300"[^>]*>/, ""), "utf8");
    await expect(importQuranReference(input(secondFrom(rows), damaged))).rejects.toThrow(/603/);
    expect(await counts()).toEqual({ surahs: 0, ayahs: 0, sources: 0 });
  });

  it("saves nothing at all if the database refuses part of it (all or nothing)", async () => {
    // A temporary trigger makes the database refuse the LAST surah's ayahs, after
    // the sources, all 114 surahs and thousands of ayahs were already inserted.
    await prisma.$executeRawUnsafe(`CREATE FUNCTION "test_refuse"() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'refused on purpose'; END; $$ LANGUAGE plpgsql`);
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER "test_refuse_last_surah" BEFORE INSERT ON "quran_ayahs" FOR EACH ROW WHEN (NEW."surah_number" = 114) EXECUTE FUNCTION "test_refuse"()`,
    );
    try {
      await expect(importQuranReference(input())).rejects.toThrow();
      expect(await counts()).toEqual({ surahs: 0, ayahs: 0, sources: 0 });
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER "test_refuse_last_surah" ON "quran_ayahs"`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION "test_refuse"()`);
    }
  });
});

describe("the Tanzil credit that the licence requires", () => {
  const html = renderToStaticMarkup(<DataCredit />);

  it("names Tanzil, says the licence, and links to tanzil.net safely", () => {
    expect(html).toContain("Tanzil.info");
    expect(html).toMatch(/CC\sBY/); // \s also matches the non-breaking space the page uses
    expect(html).toMatch(/href="https:\/\/tanzil\.net"/);
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("is on the login page, and in the frame of every signed-in page (so on the dashboard too)", () => {
    // The frame (AppShell) puts it at the bottom of every signed-in page.
    for (const file of ["src/app/login/page.tsx", "src/app/_components/app-shell.tsx"]) {
      expect(readFileSync(file, "utf8"), file).toMatch(/<DataCredit[\s/]/);
    }
  });

  it("the dashboard page uses that frame for every kind of person", () => {
    const source = readFileSync("src/app/dashboard/page.tsx", "utf8");
    expect(source.match(/<AppShell[\s]/g)?.length).toBe(2); // the administrator's, and everyone else's
  });
});
