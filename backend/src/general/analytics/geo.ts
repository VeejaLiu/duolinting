import type { Request } from "express";
import { isIP } from "node:net";

export type GeoContext = {
  countryCode: string;
  source: string;
  observedAt: string | null;
  dbVersion: string | null;
};
export const trustedProxyRanges = () =>
  (process.env.TRUSTED_PROXY_CIDRS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
export const requestClientIp = (req: Request) =>
  req.ip ?? req.socket.remoteAddress ?? "unknown";
// A local database adapter can be installed at bootstrap; no IP is sent to a third-party API.
let lookup:
  | ((ip: string) => { countryCode: string; version: string } | undefined)
  | undefined;
let databaseState = "not_configured";
let databaseMetadata: (() => { version: string; updatedAt: string }) | undefined;
const countryProvider = () => {
  const provider = process.env.ANALYTICS_GEO_DB_PROVIDER;
  return provider === "ipinfo_lite" || provider === "dbip_lite" ? provider : "other";
};
/** IPinfo uses a flat country_code; DB-IP/GeoIP use country.iso_code.
 * Keep this conversion explicit so changing providers never silently loses geography.
 */
export function countryFromRecord(record: unknown, provider: string): string | undefined {
  if (!record || typeof record !== "object") return undefined;
  const data = record as { country_code?: unknown; country?: { iso_code?: unknown } };
  const code = provider === "ipinfo_lite" ? data.country_code : data.country?.iso_code;
  return typeof code === "string" && /^[A-Z]{2}$/.test(code) && !["XX", "T1"].includes(code)
    ? code : undefined;
}
/** Only configuration state is exposed to Admin, never paths or proxy addresses. */
export function geoCollectionStatus() {
  return {
    database: databaseState,
    provider: countryProvider(),
    // MMDB build epoch is the dataset timestamp, not the file download time.
    version: databaseMetadata?.().version ?? null,
    updatedAt: databaseMetadata?.().updatedAt ?? null,
    trustedProxyConfigured: trustedProxyRanges().length > 0,
    trustedHeaderEnabled: process.env.ANALYTICS_TRUST_GEO_HEADER === "true",
  };
}
export function setCountryDatabase(adapter: typeof lookup) {
  lookup = adapter;
}
export function resolveRequestGeoContext(req: Request): GeoContext {
  const unknown: GeoContext = {
    countryCode: "unknown",
    source: "unknown",
    observedAt: null,
    dbVersion: null,
  };
  const ip = requestClientIp(req);
  if (
    !isIP(ip) ||
    /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd]|fe80)/i.test(
      ip.replace(/^::ffff:/, ""),
    )
  )
    return unknown;
  // Internal geo headers are only accepted from an explicitly trusted immediate proxy.
  // That ingress must overwrite both headers; CF headers received directly are never trusted.
  const trust = req.app.get("trust proxy fn") as
    | ((ip: string, hop: number) => boolean)
    | undefined;
  if (
    process.env.ANALYTICS_TRUST_GEO_HEADER === "true" &&
    trust?.(req.socket.remoteAddress ?? "", 0)
  ) {
    const country = req.get("x-analytics-country") ?? "";
    if (/^[A-Z]{2}$/.test(country) && !["XX", "T1"].includes(country))
      return {
        countryCode: country,
        source: "trusted_ingress",
        observedAt: new Date().toISOString(),
        dbVersion: null,
      };
  }
  try {
    const result = lookup?.(ip);
    if (result && /^[A-Z]{2}$/.test(result.countryCode))
      return {
        countryCode: result.countryCode,
        source: "local_database",
        observedAt: new Date().toISOString(),
        dbVersion: result.version,
      };
  } catch {
    /* Geo failure must not block registration or playback. */
  }
  return unknown;
}

/** MMDB files are provisioned locally; the reader reloads atomically when operators replace the database. */
export async function loadCountryDatabase() {
  const file = process.env.ANALYTICS_GEO_DB_PATH;
  if (!file) return;
  databaseState = "unavailable";
  try {
    const { open } = await import("maxmind");
    const provider = countryProvider();
    const reader = await open<Record<string, unknown>>(file, {
      cache: { max: 5000 },
      watchForUpdates: true,
      watchForUpdatesNonPersistent: true,
    });
    databaseMetadata = () => ({
      version: String(Math.floor(reader.metadata.buildEpoch.getTime() / 1000)),
      updatedAt: reader.metadata.buildEpoch.toISOString(),
    });
    setCountryDatabase((ip) => {
      const countryCode = countryFromRecord(reader.get(ip), provider);
      return countryCode ? { countryCode, version: String(Math.floor(reader.metadata.buildEpoch.getTime() / 1000)) } : undefined;
    });
    databaseState = "ready";
  } catch {
    /* Missing/corrupt optional MMDB yields explicit unknown geography. */
  }
}
