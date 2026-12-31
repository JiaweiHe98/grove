import { BlockList, isIP } from "node:net";
import { GROVE_ERROR_CODES, GroveError } from "../core/index.js";

export const DEFAULT_LISTEN_HOST = "127.0.0.1";

export const LOOPBACK_CIDRS = ["127.0.0.0/8", "::1/128"] as const;

/**
 * Default peer allowlist when binding a non-loopback host without explicit
 * `--allowed-cidr` flags: loopback, RFC 1918 LAN, Tailscale/CGNAT
 * (100.64.0.0/10), IPv6 ULA (fc00::/7), and IPv6 link-local (fe80::/10).
 * Public internet peers are never allowed unless explicitly configured.
 */
export const DEFAULT_PRIVATE_AND_VPN_CIDRS = [
  "127.0.0.0/8",
  "::1/128",
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "100.64.0.0/10",
  "fc00::/7",
  "fe80::/10",
] as const;

export interface ParsedCidr {
  readonly network: string;
  readonly prefix: number;
  readonly family: "ipv4" | "ipv6";
  readonly normalized: string;
}

export interface ParsedOrigin {
  readonly origin: string;
  readonly host: string;
}

export interface PersonalNetworkPolicyOptions {
  readonly host?: string;
  readonly allowedCidrs?: readonly string[];
  readonly allowedOrigins?: readonly string[];
}

export interface PersonalNetworkPolicy {
  readonly listenHost: string;
  readonly isLoopbackOnly: boolean;
  readonly allowedCidrs: readonly string[];
  readonly allowedOrigins: readonly string[];
  isPeerAllowed(remoteAddress: string | undefined): boolean;
  isHostAllowed(hostHeader: string | undefined, port: number): boolean;
  isOriginAllowed(originHeader: string | undefined, port: number): boolean;
  formatListenUrl(port: number): string;
}

export function normalizeListenHost(raw: string | undefined): string {
  if (raw === undefined) return DEFAULT_LISTEN_HOST;
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_BINDING,
      "Listen host must be a valid IP address or 'localhost'",
      { field: "host" },
    );
  }
  const unwrapped =
    trimmed.startsWith("[") && trimmed.endsWith("]")
      ? trimmed.slice(1, -1)
      : trimmed;
  const lower = unwrapped.toLowerCase();
  if (lower === "localhost") {
    return "127.0.0.1";
  }
  if (isIP(unwrapped) === 0) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_BINDING,
      `Invalid listen host '${raw}' (expected an IPv4/IPv6 address or 'localhost')`,
      { field: "host" },
    );
  }
  return unwrapped;
}

export function isLoopbackHost(host: string): boolean {
  const lower = host.trim().toLowerCase();
  if (lower === "localhost" || lower === "::1" || lower === "[::1]") {
    return true;
  }
  if (isIP(lower) === 4 && lower.startsWith("127.")) {
    return true;
  }
  return false;
}

export function normalizePeerIp(
  raw: string | undefined,
): { readonly ip: string; readonly family: "ipv4" | "ipv6" } | undefined {
  if (!raw) return undefined;
  let candidate = raw.trim();
  if (!candidate) return undefined;

  // Strip IPv6 zone index (e.g. fe80::1%eth0).
  const zoneIdx = candidate.indexOf("%");
  if (zoneIdx !== -1) {
    candidate = candidate.slice(0, zoneIdx);
  }

  // Unwrap IPv4-mapped IPv6 addresses (e.g. ::ffff:192.168.1.5).
  if (candidate.toLowerCase().startsWith("::ffff:")) {
    const mapped = candidate.slice(7);
    if (isIP(mapped) === 4) {
      return { ip: mapped, family: "ipv4" };
    }
  }

  const version = isIP(candidate);
  if (version === 4) return { ip: candidate, family: "ipv4" };
  if (version === 6) return { ip: candidate, family: "ipv6" };
  return undefined;
}

export function parseCidr(raw: string): ParsedCidr {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_BINDING,
      `Invalid CIDR '${raw}'`,
      { field: "allowedCidrs" },
    );
  }

  const parts = trimmed.split("/");
  if (parts.length > 2) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_BINDING,
      `Invalid CIDR '${raw}'`,
      { field: "allowedCidrs" },
    );
  }

  const network = parts[0]!;
  const version = isIP(network);
  if (version !== 4 && version !== 6) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_BINDING,
      `Invalid IP address in CIDR '${raw}'`,
      { field: "allowedCidrs" },
    );
  }

  const family = version === 4 ? "ipv4" : "ipv6";
  const maxPrefix = version === 4 ? 32 : 128;
  const prefixRaw = parts[1];
  const prefix = prefixRaw === undefined ? maxPrefix : Number(prefixRaw);
  if (
    prefixRaw !== undefined &&
    (!/^\d+$/.test(prefixRaw) ||
      !Number.isInteger(prefix) ||
      prefix < 0 ||
      prefix > maxPrefix)
  ) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_BINDING,
      `Invalid CIDR prefix in '${raw}' (expected 0..${maxPrefix})`,
      { field: "allowedCidrs" },
    );
  }

  return {
    network,
    prefix,
    family,
    normalized: `${network}/${prefix}`,
  };
}

export function parseAllowedOrigin(raw: string): ParsedOrigin {
  const trimmed = raw.trim().replace(/\/+$/, "");
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_BINDING,
      `Invalid allowed origin '${raw}' (expected http:// or https:// origin)`,
      { field: "allowedOrigins" },
    );
  }

  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username !== "" ||
    url.password !== "" ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw new GroveError(
      GROVE_ERROR_CODES.INVALID_BINDING,
      `Invalid allowed origin '${raw}' (must be an http(s) origin without path, query, or credentials)`,
      { field: "allowedOrigins" },
    );
  }

  return {
    origin: url.origin.toLowerCase(),
    host: url.host.toLowerCase(),
  };
}

function formatHostForUrl(host: string): string {
  return isIP(host) === 6 ? `[${host}]` : host;
}

function parseHostHeader(
  hostHeader: string,
): { readonly hostname: string; readonly port: number } | undefined {
  const trimmed = hostHeader.trim().toLowerCase();
  if (!trimmed || /\s/.test(trimmed)) return undefined;
  try {
    const parsed = new URL(`http://${trimmed}`);
    if (parsed.pathname !== "/" || parsed.search || parsed.hash) {
      return undefined;
    }
    if (!parsed.port) return undefined;
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return undefined;
    }
    const hostname =
      parsed.hostname.startsWith("[") && parsed.hostname.endsWith("]")
        ? parsed.hostname.slice(1, -1)
        : parsed.hostname;
    return { hostname, port: portNum };
  } catch {
    return undefined;
  }
}

export function createPersonalNetworkPolicy(
  options: PersonalNetworkPolicyOptions = {},
): PersonalNetworkPolicy {
  const listenHost = normalizeListenHost(options.host);
  const loopbackOnly = isLoopbackHost(listenHost);

  const explicitCidrs = (options.allowedCidrs ?? []).map(parseCidr);
  const effectiveCidrs: readonly ParsedCidr[] =
    explicitCidrs.length > 0
      ? [...LOOPBACK_CIDRS.map(parseCidr), ...explicitCidrs]
      : loopbackOnly
        ? LOOPBACK_CIDRS.map(parseCidr)
        : DEFAULT_PRIVATE_AND_VPN_CIDRS.map(parseCidr);

  const blockList = new BlockList();
  const normalizedCidrs: string[] = [];
  const seenCidrs = new Set<string>();
  for (const cidr of effectiveCidrs) {
    if (seenCidrs.has(cidr.normalized)) continue;
    seenCidrs.add(cidr.normalized);
    normalizedCidrs.push(cidr.normalized);
    blockList.addSubnet(cidr.network, cidr.prefix, cidr.family);
  }

  const parsedOrigins = (options.allowedOrigins ?? []).map(parseAllowedOrigin);
  const explicitOriginSet = new Set(parsedOrigins.map((o) => o.origin));
  const explicitHostSet = new Set(parsedOrigins.map((o) => o.host));
  const isSpecificNonWildcardHost =
    !loopbackOnly && listenHost !== "0.0.0.0" && listenHost !== "::";

  function isIpInAllowedCidrs(ip: string): boolean {
    const peer = normalizePeerIp(ip);
    if (!peer) return false;
    return blockList.check(peer.ip, peer.family);
  }

  function isHostAllowed(
    hostHeader: string | undefined,
    port: number,
  ): boolean {
    if (!hostHeader) return false;
    const normalized = hostHeader.trim().toLowerCase();
    if (!normalized) return false;

    if (
      normalized === `127.0.0.1:${port}` ||
      normalized === `localhost:${port}` ||
      normalized === `[::1]:${port}`
    ) {
      return true;
    }

    if (explicitHostSet.has(normalized)) {
      return true;
    }

    if (
      isSpecificNonWildcardHost &&
      normalized === `${formatHostForUrl(listenHost).toLowerCase()}:${port}`
    ) {
      return true;
    }

    // For non-loopback bindings, allow direct numeric IP literals at the bound
    // port only when that IP falls inside the configured CIDR allowlist.
    // Domain names still require explicit `--allowed-origin` (DNS-rebinding protection).
    if (!loopbackOnly) {
      const parsed = parseHostHeader(normalized);
      if (
        parsed &&
        parsed.port === port &&
        isIP(parsed.hostname) !== 0 &&
        isIpInAllowedCidrs(parsed.hostname)
      ) {
        return true;
      }
    }

    return false;
  }

  function isOriginAllowed(
    originHeader: string | undefined,
    port: number,
  ): boolean {
    if (!originHeader) return false;
    const normalized = originHeader.trim().toLowerCase();
    if (!normalized) return false;

    if (
      normalized === `http://127.0.0.1:${port}` ||
      normalized === `http://localhost:${port}` ||
      normalized === `http://[::1]:${port}`
    ) {
      return true;
    }

    if (explicitOriginSet.has(normalized)) {
      return true;
    }

    if (
      isSpecificNonWildcardHost &&
      normalized ===
        `http://${formatHostForUrl(listenHost).toLowerCase()}:${port}`
    ) {
      return true;
    }

    if (!loopbackOnly) {
      try {
        const url = new URL(normalized);
        if (
          url.protocol === "http:" &&
          url.pathname === "/" &&
          url.search === "" &&
          url.hash === "" &&
          Number(url.port) === port
        ) {
          const hostname =
            url.hostname.startsWith("[") && url.hostname.endsWith("]")
              ? url.hostname.slice(1, -1)
              : url.hostname;
          if (isIP(hostname) !== 0 && isIpInAllowedCidrs(hostname)) {
            return true;
          }
        }
      } catch {
        return false;
      }
    }

    return false;
  }

  return {
    listenHost,
    isLoopbackOnly: loopbackOnly,
    allowedCidrs: normalizedCidrs,
    allowedOrigins: parsedOrigins.map((o) => o.origin),
    isPeerAllowed(remoteAddress: string | undefined): boolean {
      const peer = normalizePeerIp(remoteAddress);
      if (!peer) return false;
      return blockList.check(peer.ip, peer.family);
    },
    isHostAllowed,
    isOriginAllowed,
    formatListenUrl(port: number): string {
      return `http://${formatHostForUrl(listenHost)}:${port}`;
    },
  };
}
