import { describe, expect, it } from "vitest";
import { getClientIp } from "@/lib/client-ip";

const headers = (values: Record<string, string>) => new Headers(values);

describe("getClientIp", () => {
  it("ignores the headers unless they are trusted, so a visitor cannot fake an IP", () => {
    const fake = headers({ "x-forwarded-for": "6.6.6.6", "x-real-ip": "7.7.7.7" });
    expect(getClientIp(fake, false)).toBeNull();
  });

  it("uses x-real-ip when the headers are trusted", () => {
    expect(getClientIp(headers({ "x-real-ip": "203.0.113.7" }), true)).toBe("203.0.113.7");
  });

  it("prefers x-real-ip over x-forwarded-for", () => {
    const both = headers({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.1" });
    expect(getClientIp(both, true)).toBe("203.0.113.7");
  });

  it("takes the first address of x-forwarded-for", () => {
    const chain = headers({ "x-forwarded-for": " 203.0.113.7 , 10.0.0.1, 10.0.0.2" });
    expect(getClientIp(chain, true)).toBe("203.0.113.7");
  });

  it("accepts an IPv6 address", () => {
    expect(getClientIp(headers({ "x-real-ip": "2001:db8::1" }), true)).toBe("2001:db8::1");
  });

  it("returns null when the headers are missing or blank", () => {
    expect(getClientIp(headers({}), true)).toBeNull();
    expect(getClientIp(headers({ "x-real-ip": "   " }), true)).toBeNull();
    expect(getClientIp(headers({ "x-forwarded-for": "" }), true)).toBeNull();
  });

  it("returns null for a value too long to be an IP address", () => {
    expect(getClientIp(headers({ "x-real-ip": "9".repeat(46) }), true)).toBeNull();
    expect(getClientIp(headers({ "x-real-ip": "9".repeat(45) }), true)).toBe("9".repeat(45));
  });
});
