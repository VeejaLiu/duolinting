import test from 'node:test';
import assert from 'node:assert/strict';
const { countryFromRecord, geoCollectionStatus } = await import('../../../backend/src/general/analytics/geo.ts');

test('country reader supports IPinfo flat records and existing DB-IP records', () => {
  assert.equal(countryFromRecord({ country_code: 'JP', country: 'Japan' }, 'ipinfo_lite'), 'JP');
  assert.equal(countryFromRecord({ country: { iso_code: 'TH' } }, 'dbip_lite'), 'TH');
  assert.equal(countryFromRecord({ country_code: 'XX' }, 'ipinfo_lite'), undefined);
  assert.equal(countryFromRecord({ country_code: 'T1' }, 'ipinfo_lite'), undefined);
  assert.equal(countryFromRecord({ country_code: 'Japan' }, 'ipinfo_lite'), undefined);
  assert.equal(countryFromRecord(null, 'ipinfo_lite'), undefined);
});

test('geo status identifies IPinfo without exposing database paths', () => {
  const prior = process.env.ANALYTICS_GEO_DB_PROVIDER;
  try {
    process.env.ANALYTICS_GEO_DB_PROVIDER = 'ipinfo_lite';
    assert.equal(geoCollectionStatus().provider, 'ipinfo_lite');
    assert.equal('path' in geoCollectionStatus(), false);
  } finally {
    if (prior === undefined) delete process.env.ANALYTICS_GEO_DB_PROVIDER;
    else process.env.ANALYTICS_GEO_DB_PROVIDER = prior;
  }
});

test('invalid database update preserves the active database', async () => {
  const { mkdtemp, writeFile, readFile, rm, readdir } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { installIpinfoDatabase } = await import('../../../scripts/prepare-analytics-ipinfo-db.mjs');
  const directory = await mkdtemp(join(tmpdir(), 'ipinfo-update-'));
  try {
    const target = join(directory, 'ipinfo-lite.mmdb');
    await writeFile(target, 'existing database');
    await assert.rejects(installIpinfoDatabase(Buffer.from('invalid download'), directory));
    assert.equal(await readFile(target, 'utf8'), 'existing database');
    assert.deepEqual(await readdir(directory), ['ipinfo-lite.mmdb']);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
