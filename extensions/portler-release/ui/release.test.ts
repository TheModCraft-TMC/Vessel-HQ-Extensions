import { describe, expect, it } from 'vitest';

import {
  composeFixture,
  manifestFixture,
  releaseRefs,
} from './__tests__/fixtures';
import {
  checkPair,
  compareRunning,
  composeVariables,
  parseRelease,
  stackName,
  type Release,
} from './release';

function release(version = 'v1.0.0'): Release {
  const parsed = parseRelease(manifestFixture(version));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

describe('parseRelease', () => {
  it('reads name, version, lowercase commit and sorted images', () => {
    expect(release()).toEqual({
      name: 'lantern-board',
      version: 'v1.0.0',
      commit: '1f2e3d4c5b6a79881f2e3d4c5b6a79881f2e3d4c',
      images: [
        { service: 'api', ref: releaseRefs.api, digest: expect.any(String) },
        { service: 'web', ref: releaseRefs.web, digest: expect.any(String) },
      ],
    });
  });

  it.each([
    ['not JSON', '{', /not valid JSON/],
    ['another schema', '{"schemaVersion":2}', /schemaVersion 1/],
    ['another kind', '{"schemaVersion":1,"kind":"build"}', /not a release/],
    [
      'no images',
      '{"schemaVersion":1,"name":"a","version":"1","images":{}}',
      /no images/,
    ],
    [
      'a ref not pinned to its digest',
      JSON.stringify({
        schemaVersion: 1,
        name: 'a',
        version: '1',
        images: {
          web: { digest: `sha256:${'a'.repeat(64)}`, ref: 'nginx:latest' },
        },
      }),
      /ref pinned/,
    ],
  ])('refuses %s', (_name, text, error) => {
    const parsed = parseRelease(text);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toMatch(error);
  });
});

describe('checkPair', () => {
  it('accepts the file Portler rendered for this release and lists its variables', () => {
    expect(checkPair(release(), composeFixture())).toEqual({
      ok: true,
      value: [{ name: 'API_TOKEN', required: true }],
    });
  });

  it('refuses a file that runs other images', () => {
    const result = checkPair(
      release(),
      composeFixture().replace(
        releaseRefs.web,
        'docker.io/library/nginx:latest'
      )
    );
    expect(result).toEqual({
      ok: false,
      error: expect.stringContaining('pinned image for web'),
    });
  });

  it('refuses a file rendered from another version', () => {
    expect(checkPair(release('v2.0.0'), composeFixture('v1.0.0')).ok).toBe(
      false
    );
  });
});

it('ignores escaped dollars and keeps the strictest variable form', () => {
  expect(
    composeVariables('a: $${NOT}\nb: ${X}\nc: ${X:?required}\nd: ${Y:-d}')
  ).toEqual([
    { name: 'X', required: true },
    { name: 'Y', required: false },
  ]);
});

it('derives a Compose project name', () => {
  expect(stackName({ ...release(), name: '@Acme/Shop Front' })).toBe(
    'acme-shop-front'
  );
});

describe('compareRunning', () => {
  const labels = (version: string) => ({
    'portler.release.version': version,
    'portler.release.commit': '1f2e3d4c5b6a79881f2e3d4c5b6a79881f2e3d4c',
  });

  it('reports current, other-release, other-image, missing and extra services', () => {
    const rows = compareRunning(
      {
        ...release(),
        images: [
          ...release().images,
          { service: 'worker', ref: 'w@sha256:1', digest: 'sha256:1' },
        ],
      },
      {
        workloads: [
          { name: 'lb-api-1', service: 'api', labels: labels('v1.0.0') },
          { name: 'lb-web-1', service: 'web', labels: labels('v0.9.0') },
          { name: 'lb-db-1', service: 'db', labels: {} },
        ],
      },
      {
        images: [
          { name: 'lb-api-1', reference: releaseRefs.api },
          { name: 'lb-web-1', reference: releaseRefs.web },
          { name: 'lb-db-1', reference: 'postgres:18' },
        ],
      }
    );
    expect(rows.map((row) => [row.service, row.state])).toEqual([
      ['api', 'current'],
      ['db', 'extra'],
      ['web', 'other-release'],
      ['worker', 'missing'],
    ]);
  });

  it('flags a service that runs another image', () => {
    const [api] = compareRunning(
      release(),
      {
        workloads: [
          { name: 'lb-api-1', service: 'api', labels: labels('v1.0.0') },
        ],
      },
      { images: [{ name: 'lb-api-1', reference: 'traefik/whoami:latest' }] }
    );
    expect(api.state).toBe('other-image');
  });
});
