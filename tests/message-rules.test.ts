import { describe, expect, it } from "vitest";
import { checkAgentMessage, checkPlaceholders, checkTeacherMessage, renderMessage } from "@/lib/school/message-rules";

const numbers = new Set([5, 12, 80]);
const GOOD = "Dear {parent_name}, {student_name} has memorized 5 pages and attended 80% of the lessons this month. Please let us know if you would like to talk. Best wishes, your child's teacher";
const problems = (body: string) => checkAgentMessage(body, numbers);

describe("a message written by the AI", () => {
  it("accepts a good message", () => expect(problems(GOOD)).toEqual([]));

  it("must name the child with {student_name}; {parent_name} alone is not enough", () => {
    expect(problems("Dear {parent_name}, your child is doing well and we are pleased with the work so far this month.")).toEqual([expect.stringContaining("{student_name}")]);
  });

  describe("placeholders", () => {
    it.each([
      ["an unknown placeholder", "Dear {parent_name}, {student_name} and {teacher_name} are doing well this month. Best wishes, the school."],
      ["a misspelled placeholder", "Dear {parent_name}, {student_nam} is doing very well this month. Best wishes, the school teacher."],
      ["a stray opening brace", "Dear {parent_name}, {student_name} is doing well this month {and we are pleased. Best wishes, the teacher."],
      ["a stray closing brace", "Dear {parent_name}, {student_name} is doing well this month } and we are pleased. Best wishes, the teacher."],
      ["an empty placeholder", "Dear {}, {student_name} is doing well this month and we are very pleased. Best wishes, the teacher."],
      ["a nested placeholder", "Dear {parent_name}, {student_{name}} is doing well this month and we are pleased. Best wishes, teacher."],
    ])("refuses %s", (_name, body) => {
      expect(problems(body).length).toBeGreaterThan(0);
    });
    it("checkPlaceholders accepts both known ones, in any number", () => {
      expect(checkPlaceholders("{student_name} {student_name} {parent_name}")).toBeNull();
      expect(checkPlaceholders("no placeholders at all")).toBeNull();
    });
  });

  describe("contact details and anything that is not plain text", () => {
    it.each([
      ["an email address", "Dear {parent_name}, please write to teacher@example.com about {student_name} and how the month went for them."],
      ["a web address", "Dear {parent_name}, see https://example.com for how {student_name} is doing at the school this month."],
      ["a www address", "Dear {parent_name}, see www.example.com for how {student_name} is doing at the school this month."],
      ["a phone number", "Dear {parent_name}, call us about {student_name} on 0712345678 whenever you like, we are glad to help."],
      ["a phone number with spaces", "Dear {parent_name}, call us about {student_name} on 0712 345 678 whenever you like, we are glad to help."],
      ["a phone number with a plus", "Dear {parent_name}, call us about {student_name} on +254 712 345 678 whenever you like, we are glad."],
      ["a long number", "Dear {parent_name}, the reference for {student_name} is 123456789 for this month, please keep it for later."],
      ["html", "Dear {parent_name}, <b>{student_name}</b> is doing very well at school this month and we are very pleased."],
    ])("refuses %s", (_name, body) => {
      expect(problems(body).length).toBeGreaterThan(0);
    });
  });

  describe("a phone number is refused on its own, even if its digits were among the student's numbers", () => {
    // The "recorded numbers" rule would already refuse these digits. This tests the second layer by allowing them.
    const withDigits = new Set([712345678, 712, 345, 678, 254]);
    it.each([
      ["a plain number", "Dear {parent_name}, call us about {student_name} on 0712345678 whenever you like, we are glad to help."],
      ["a number with spaces", "Dear {parent_name}, call us about {student_name} on 0712 345 678 whenever you like, we are glad to help."],
      ["a number with a country code", "Dear {parent_name}, call us about {student_name} on +254 712 345 678 whenever you like, we are glad."],
    ])("refuses %s", (_name, body) => {
      expect(checkAgentMessage(body, withDigits)).toEqual(expect.arrayContaining([expect.stringContaining("phone number")]));
    });
    it("but a short number such as a percentage is fine", () => {
      expect(checkAgentMessage(GOOD, numbers)).toEqual([]);
    });
  });

  describe("English only: the AI never writes Arabic, so it can never write Quran text", () => {
    it.each([
      ["Arabic letters", "Dear {parent_name}, {student_name} learned بسم الله الرحمن الرحيم this month and we are very pleased."],
      ["Persian letters", "Dear {parent_name}, {student_name} is doing very well this month, پیشرفت خوب is what we saw, and we are pleased."],
      ["Arabic presentation forms", "Dear {parent_name}, {student_name} is doing very well this month ﷽ and we are very pleased with it."],
    ])("refuses %s", (_name, body) => {
      expect(problems(body)).toEqual(expect.arrayContaining([expect.stringContaining("English")]));
    });
  });

  describe("numbers: only this student's recorded numbers", () => {
    it("accepts numbers that are in the records, including a percentage", () => {
      expect(problems(GOOD)).toEqual([]);
    });
    it("refuses a number that is not in the records", () => {
      expect(problems(GOOD.replace("5 pages", "7 pages"))).toEqual([expect.stringContaining("The number 7")]);
    });
    it("refuses a decimal that is not in the records, and lists each invented number once", () => {
      const result = problems("Dear {parent_name}, {student_name} learned 3.5 pages and then 9 and 9 more this month. Best wishes, the teacher.");
      expect(result).toEqual([expect.stringMatching(/The number 3\.5, 9 /)]);
    });
    it("a message with no numbers needs none", () => {
      expect(problems("Dear {parent_name}, {student_name} has been working hard and we are pleased with the progress. Best wishes, the teacher.")).toEqual([]);
    });
  });

  describe("length", () => {
    it("refuses a message that is too short or too long", () => {
      expect(problems("Hi {student_name}")).toEqual([expect.stringContaining("too short")]);
      expect(problems(`${GOOD} ${"More words. ".repeat(60)}`)).toEqual(expect.arrayContaining([expect.stringContaining("too long")]));
    });
  });
});

describe("a message edited by a teacher", () => {
  it("is trusted with the wording, even Arabic, numbers and contact details", () => {
    expect(checkTeacherMessage("السلام عليكم {parent_name}, call 0712345678 about {student_name}")).toBeNull();
  });
  it("must not be empty, nor longer than 1000 characters", () => {
    expect(checkTeacherMessage("   ")).toMatch(/empty/);
    expect(checkTeacherMessage("x".repeat(1001))).toMatch(/too long/);
    expect(checkTeacherMessage("x".repeat(1000))).toBeNull();
  });
  it("must still use only the known placeholders", () => {
    expect(checkTeacherMessage("Dear {parent}, hello")).toMatch(/not a known placeholder/);
    expect(checkTeacherMessage("Dear {parent_name}, {student_name} }")).toMatch(/stray/);
  });
});

describe("what the parent reads", () => {
  it("has the real names in place of every placeholder", () => {
    expect(renderMessage("Dear {parent_name}, {student_name} and {student_name} again.", { studentName: "Amina Yusuf", parentName: "Hamdan" })).toBe("Dear Hamdan, Amina Yusuf and Amina Yusuf again.");
  });
  it("does not expand a placeholder that is inside a name", () => {
    expect(renderMessage("{student_name} / {parent_name}", { studentName: "{parent_name}", parentName: "P" })).toBe("{parent_name} / P");
  });
  it("does not treat a name with special characters as a pattern", () => {
    expect(renderMessage("{student_name}", { studentName: "$& O'Neil $1", parentName: "x" })).toBe("$& O'Neil $1");
  });
});
