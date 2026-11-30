import { mkdir, writeFile, rename, copyFile, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
const { Reader } = createRequire(new URL('../backend/package.json', import.meta.url))('maxmind');

/** Validate in memory before touching the active file. A same-directory rename
 * keeps readers on the old complete MMDB until the replacement is ready.
 * Build epoch is the provider's dataset timestamp, not our download time.
 */
export async function installIpinfoDatabase(bytes, directory = 'temp/geoip') {
  const reader = new Reader(bytes);
  const country = reader.get('1.0.0.1')?.country_code;
  const epoch = reader.metadata.buildEpoch.getTime() / 1000;
  if (!/^[A-Z]{2}$/.test(country ?? '') || ['XX', 'T1'].includes(country) ||
      !Number.isFinite(epoch) || epoch <= 0 || epoch * 1000 > Date.now() + 86400000) {
    throw new Error('IPinfo country database validation failed');
  }
  await mkdir(directory, { recursive: true });
  const target = join(directory, 'ipinfo-lite.mmdb');
  const pending = `${target}.${randomUUID()}.pending`;
  try {
    await writeFile(pending, bytes, { flag: 'wx' });
    // Copy rather than move: failure leaves the active database intact.
    try { await copyFile(target, `${target}.previous`); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    await rename(pending, target);
  } finally { await rm(pending, { force: true }); }
  return { version: String(epoch), updatedAt: new Date(epoch * 1000).toISOString() };
}

async function main() {
  const token = process.env.IPINFO_TOKEN?.trim();
  if (!token) throw new Error('Set IPINFO_TOKEN in the download process environment; never pass it as a command argument.');
  // Fixed HTTPS endpoint; the token is a header and never appears in logs or URLs.
  // Timeout covers reading the body as well as receiving response headers.
  const response = await fetch('https://ipinfo.io/data/ipinfo_lite.mmdb', {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw new Error(`IPinfo download failed (HTTP ${response.status})`);
  const result = await installIpinfoDatabase(Buffer.from(await response.arrayBuffer()));
  console.log(`IPinfo Lite database validated and installed locally (dataset ${result.updatedAt}). Previous database retained. No server was changed.`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(() => {
    // Do not serialize fetch exceptions: they may contain authentication context.
    console.error(process.env.IPINFO_TOKEN ? 'IPinfo database update failed; active database was preserved. Check token access, connectivity and database validity.' : 'Missing IPINFO_TOKEN in download process environment.');
    process.exitCode = 1;
  });
}
