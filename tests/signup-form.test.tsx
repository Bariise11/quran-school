import { renderToStaticMarkup } from "react-dom/server";
import { useActionState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SignupForm } from "@/app/signup/signup-form";
import { initialSignupState, type SignupFormState } from "@/app/signup/signup-state";
import { SIGNUP_RECEIVED_MESSAGE } from "@/lib/auth/signup-messages";

// The server action is not needed to look at what the form shows, and
// useActionState is replaced so each test can hand the form a chosen state.
vi.mock("@/app/signup/actions", () => ({ signupAction: vi.fn() }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useActionState: vi.fn(),
}));

function render(state: SignupFormState): string {
  vi.mocked(useActionState).mockReturnValue([state, vi.fn(), false] as never);
  return renderToStaticMarkup(<SignupForm />);
}
const tagOf = (html: string, id: string) => new RegExp(String.raw`<input[^>]*\sid="${id}"[^>]*>`).exec(html)?.[0] ?? "";
const attr = (tag: string, name: string) => new RegExp(String.raw`\s${name}="([^"]*)"`).exec(tag)?.[1];

beforeEach(() => vi.clearAllMocks());

describe("the sign-up form", () => {
  it("offers exactly two roles, Parent and Teacher, and no administrator choice anywhere", () => {
    const html = render(initialSignupState);
    const roles = [...html.matchAll(/<input[^>]*name="role"[^>]*value="([^"]*)"/g)].map((m) => m[1]);
    expect(roles).toEqual(["PARENT", "TEACHER"]);
    expect(html).not.toMatch(/ADMIN/i);
    expect(html).not.toMatch(/administrator/i);
  });

  it("starts with every field empty and no role chosen", () => {
    const html = render(initialSignupState);
    expect(html).not.toMatch(/\schecked[=\s/>]/); // the attribute, not the "peer-checked:" style class
    for (const id of ["name", "email", "phone"]) expect(attr(tagOf(html, id), "value") ?? "").toBe("");
  });

  it("asks for each password twice, hidden, and lets the browser suggest a new one", () => {
    const html = render(initialSignupState);
    for (const id of ["password", "confirmPassword"]) {
      expect(attr(tagOf(html, id), "type")).toBe("password");
      expect(attr(tagOf(html, id), "autoComplete")).toBe("new-password");
    }
  });

  it("has a trap field that people can not see or reach, and that browsers will not fill", () => {
    const html = render(initialSignupState);
    const trap = tagOf(html, "nickname");
    expect(trap).not.toBe("");
    expect(attr(trap, "tabindex")).toBe("-1");
    expect(attr(trap, "autoComplete")).toBe("off");
    // its wrapper is hidden from screen readers and moved off the page
    expect(html).toMatch(/<div aria-hidden="true" class="[^"]*-left-\[9999px\]/);
  });

  it("after a mistake keeps the typed text and the role, but never a password", () => {
    const html = render({
      values: { name: "Amina Yusuf", email: "amina@example.com", phone: "0700", role: "TEACHER" },
      fieldErrors: { password: ["Password must be at least 12 characters."], confirmPassword: ["The two passwords are not the same."] },
    });
    expect(attr(tagOf(html, "name"), "value")).toBe("Amina Yusuf");
    expect(attr(tagOf(html, "email"), "value")).toBe("amina@example.com");
    expect(html).toMatch(/value="TEACHER"[^>]*checked|checked[^>]*value="TEACHER"/);
    expect(html).toContain("Password must be at least 12 characters.");
    expect(html).toContain("The two passwords are not the same.");
    expect(attr(tagOf(html, "password"), "value")).toBeUndefined();
    expect(attr(tagOf(html, "confirmPassword"), "value")).toBeUndefined();
  });

  it("shows the too-many-attempts message as an alert", () => {
    const html = render({ ...initialSignupState, message: "Too many sign-up attempts. Try again in 12 minutes." });
    expect(html).toContain('role="alert"');
    expect(html).toContain("Too many sign-up attempts. Try again in 12 minutes.");
  });

  it("after success shows only the thank-you message and a way back, not the form", () => {
    const html = render({ ...initialSignupState, done: true });
    expect(html).toContain(SIGNUP_RECEIVED_MESSAGE);
    expect(html).toContain('href="/login"');
    expect(html).not.toContain("<form");
  });

  it("the thank-you message says an administrator must approve first, and never mentions the email", () => {
    expect(SIGNUP_RECEIVED_MESSAGE).toMatch(/administrator must approve/);
    expect(SIGNUP_RECEIVED_MESSAGE).not.toMatch(/already|registered|exists|taken/i);
  });
});
