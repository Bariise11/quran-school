import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { useActionState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LoginForm } from "@/app/login/login-form";
import { initialLoginState, type LoginFormState } from "@/app/login/login-state";

// The server action is not needed to look at what the form shows, and
// useActionState is replaced so each test can hand the form a chosen state.
vi.mock("@/app/login/actions", () => ({ loginAction: vi.fn() }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useActionState: vi.fn(),
}));

function render(state: LoginFormState, pending = false): string {
  vi.mocked(useActionState).mockReturnValue([state, vi.fn(), pending] as never);
  return renderToStaticMarkup(<LoginForm />);
}

// The opening tag of the input with this id, e.g. <input id="email" ... />
function inputTag(html: string, id: string): string {
  const match = new RegExp(String.raw`<input[^>]*\sid="${id}"[^>]*>`).exec(html);
  expect(match, `an input with id="${id}" is rendered`).not.toBeNull();
  return match![0];
}
const attr = (tag: string, name: string) => new RegExp(String.raw`\s${name}="([^"]*)"`).exec(tag)?.[1];

beforeEach(() => vi.clearAllMocks());

describe("the login form when the page is first shown", () => {
  it("has an empty email field and an empty password field", () => {
    const html = render(initialLoginState);
    expect(attr(inputTag(html, "email"), "value") ?? "").toBe(""); // React writes an empty default as value=""
    expect(attr(inputTag(html, "password"), "value") ?? "").toBe("");
  });

  it("shows no error message", () => {
    const html = render(initialLoginState);
    expect(html).not.toContain('role="alert"');
  });

  it("asks the browser not to refill or suggest the email (autocomplete off)", () => {
    expect(attr(inputTag(render(initialLoginState), "email"), "autoComplete")).toBe("off");
  });

  it("tells browsers not to fill a saved password here (autocomplete new-password)", () => {
    expect(attr(inputTag(render(initialLoginState), "password"), "autoComplete")).toBe("new-password");
  });

  it("keeps the password field masked", () => {
    expect(attr(inputTag(render(initialLoginState), "password"), "type")).toBe("password");
  });

  it("carries the opt-out attributes of the common password-manager extensions on both fields", () => {
    const html = render(initialLoginState);
    for (const id of ["email", "password"]) {
      const tag = inputTag(html, id);
      expect(attr(tag, "data-lpignore"), id + " data-lpignore").toBe("true");
      expect(attr(tag, "data-1p-ignore"), id + " data-1p-ignore").toBe("true");
      expect(attr(tag, "data-bwignore"), id + " data-bwignore").toBe("true");
      expect(attr(tag, "data-form-type"), id + " data-form-type").toBe("other");
    }
  });
});

describe("the login form after a wrong password", () => {
  const afterWrongPassword: LoginFormState = {
    email: "amina@school.com",
    message: "Invalid email or password.",
  };

  it("keeps the typed email", () => {
    expect(attr(inputTag(render(afterWrongPassword), "email"), "value")).toBe("amina@school.com");
  });

  it("shows the error message", () => {
    const html = render(afterWrongPassword);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Invalid email or password.");
  });

  it("never puts a password back into the form", () => {
    const html = render(afterWrongPassword);
    expect(attr(inputTag(html, "password"), "value")).toBeUndefined();
    expect(Object.keys(afterWrongPassword)).not.toContain("password");
  });
});

describe("the login form after invalid input", () => {
  it("keeps what was typed in the email field and shows the messages next to the fields", () => {
    const html = render({
      email: "not-an-email",
      fieldErrors: { email: ["Enter a valid email address."], password: ["Enter your password."] },
    });
    expect(attr(inputTag(html, "email"), "value")).toBe("not-an-email");
    expect(html).toContain("Enter a valid email address.");
    expect(html).toContain("Enter your password.");
    expect(attr(inputTag(html, "password"), "value")).toBeUndefined();
  });
});

describe("the second layer: detecting a browser autofill", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  const source = readFileSync("src/app/login/login-form.tsx", "utf8");

  it("globals.css defines the animation that fires when a browser fills an input", () => {
    expect(css).toMatch(/@keyframes autofill-detected/);
  });

  it("applies it to autofilled inputs, one rule per selector (a browser drops a rule with a selector it does not know)", () => {
    expect(css).toMatch(/input:-webkit-autofill\s*{[^}]*animation-name:\s*autofill-detected/);
    expect(css).toMatch(/input:autofill\s*{[^}]*animation-name:\s*autofill-detected/);
  });

  it("the form listens for that same animation name", () => {
    expect(source).toContain('const AUTOFILL_ANIMATION = "autofill-detected"');
  });
});

describe("the login form while waiting for the server", () => {
  it("disables the button and says it is signing in", () => {
    const html = render(initialLoginState, true);
    expect(html).toContain("Signing in");
    expect(/<button[^>]*type="submit"[^>]*disabled/.test(html) || /<button[^>]*disabled[^>]*type="submit"/.test(html)).toBe(true);
  });
});
