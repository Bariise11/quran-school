// Works out the visitor's IP address for the failed-login limit.
//
// The address comes from a request header, and ANYONE can send any header.
// It is only trustworthy when our hosting puts its own value there, replacing
// whatever the visitor sent. So the headers are ignored unless
// TRUST_PROXY_HEADERS=true is set, which must only be done after checking how
// the hosting sets them. Ignored means "unknown": then only the per-email
// limit applies.
export function getClientIp(
  headers: { get(name: string): string | null },
  trustProxyHeaders: boolean,
): string | null {
  if (!trustProxyHeaders) {
    return null;
  }

  const candidate =
    headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",")[0] ?? "";
  const ip = candidate.trim();

  // An IPv6 address is at most 45 characters; anything longer is not an IP.
  return ip.length > 0 && ip.length <= 45 ? ip : null;
}
