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

  it("still lets a password manager recognise the password field", () => {
    const tag = inputTag(render(initialLoginState), "password");
    expect(attr(tag, "autoComplete")).toBe("current-password");
    expect(attr(tag, "type")).toBe("password");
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

describe("the login form while waiting for the server", () => {
  it("disables the button and says it is signing in", () => {
    const html = render(initialLoginState, true);
    expect(html).toContain("Signing in");
    expect(/<button[^>]*type="submit"[^>]*disabled/.test(html) || /<button[^>]*disabled[^>]*type="submit"/.test(html)).toBe(true);
  });
});
