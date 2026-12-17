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
  portlerLayout,
  renderedServices,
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

  it('refuses a file whose services swapped their pinned images', () => {
    const swapped = composeFixture()
      .replace(releaseRefs.api, 'SWAP')
      .replace(releaseRefs.web, releaseRefs.api)
      .replace('SWAP', releaseRefs.web);
    expect(checkPair(release(), swapped)).toEqual({
      ok: false,
      error: expect.stringContaining('pinned image for api, web'),
    });
  });

  it('refuses a file labelled for another application', () => {
    expect(
      checkPair(
        release(),
        composeFixture().replaceAll('name: lantern-board', 'name: other-app')
      ).ok
    ).toBe(false);
  });

  it('refuses a layout Portler does not print', () => {
    expect(checkPair(release(), '{"services": {}}').ok).toBe(false);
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

it("finds variables inside another variable's default", () => {
  expect(
    composeVariables(
      "URL: '${URL:-postgres://app:${PASSWORD:?required}@db/${DB:-app}}'\nX: $${NOT} $$$AFTER"
    )
  ).toEqual([
    { name: 'URL', required: false },
    { name: 'PASSWORD', required: true },
    { name: 'DB', required: false },
    { name: 'AFTER', required: false },
  ]);
});

it('finds every variable form that Vessel accepts', () => {
  expect(
    composeVariables(
      'a: $PLAIN\nb: ${ALT:+on}\nc: ${SET+x}\nd: ${ASK?why}\ne: $$ESCAPED'
    )
  ).toEqual([
    { name: 'PLAIN', required: false },
    { name: 'ALT', required: false },
    { name: 'SET', required: false },
    { name: 'ASK', required: true },
  ]);
});

it('accepts the layout Portler prints, including quoted health checks', () => {
  const compose = [
    'services:',
    '  db:',
    '    image: postgres:18-alpine',
    '    environment:',
    "      POSTGRES_PASSWORD: '${POSTGRES_PASSWORD:?required}'",
    '    healthcheck:',
    '      test:',
    '        - CMD-SHELL',
    String.raw`        - "sh -c 'PGPASSWORD=\"$$POSTGRES_PASSWORD\" psql -qtAc \"select 1\"'"`,
    "      interval: '5s'",
    '    volumes:',
    '      - db-data:/var/lib/postgresql',
    'volumes:',
    '  db-data:',
    '    name: portler-lantern-board--db-data',
  ].join('\n');
  expect(portlerLayout(compose)).toBe(true);
});

it('refuses layouts the line reader could misread', () => {
  const base = 'services:\n  web:\n    image: nginx:latest\n';
  for (const extra of [
    // A multi-line quoted value hiding an image line.
    "    environment:\n      X: 'a\n    image: pinned'\n",
    '    labels: { portler.release.version: v9 }\n',
    '    command: |\n      echo hi\n',
    '    image: &a nginx\n',
    String.raw`    environment:` +
      '\n' +
      String.raw`      A: "\x24{B:?required}"` +
      '\n',
    '    image: nginx # trailing comment\n',
    '    environment:\n      - A: b\n',
    '\timage: x\n',
    // Line breaks the reader does not split on, hiding a line in a comment.
    ...['\r', '\u0085', '\u2028', '\u2029'].map(
      (cut) => `# c${cut}    image: evil:1${cut}    command: 'x\n    y: z'\n`
    ),
    `    command: x\u0085    image: evil:1\n`,
  ]) {
    expect(portlerLayout(base + extra)).toBe(false);
  }
});

it('refuses release labels written as a list', () => {
  const compose =
    'services:\n  web:\n    image: nginx:latest\n    labels:\n      - portler.release.version=v9\n';
  expect(renderedServices(compose)).toBeUndefined();
});

it('derives a Compose project name', () => {
  expect(stackName({ ...release(), name: '@Acme/Shop Front' })).toBe(
    'acme-shop-front'
  );
});

describe('compareRunning', () => {
  const labels = (version: string, name = 'lantern-board') => ({
    'portler.release.name': name,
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
          {
            name: 'lb-api-1',
            service: 'api',
            state: 'running',
            labels: labels('v1.0.0'),
          },
          {
            name: 'lb-web-1',
            service: 'web',
            state: 'running',
            labels: labels('v0.9.0'),
          },
          { name: 'lb-db-1', service: 'db', state: 'running', labels: {} },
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
          {
            name: 'lb-api-1',
            service: 'api',
            state: 'running',
            labels: labels('v1.0.0'),
          },
        ],
      },
      { images: [{ name: 'lb-api-1', reference: 'traefik/whoami:latest' }] }
    );
    expect(api.state).toBe('other-image');
  });

  it.each([
    ['a stopped container', 'exited', labels('v1.0.0'), 'stopped'],
    [
      'another application',
      'running',
      labels('v1.0.0', 'other-app'),
      'other-release',
    ],
  ])('does not call %s current', (_name, state, workloadLabels, expected) => {
    const [api] = compareRunning(
      { ...release(), images: release().images.slice(0, 1) },
      {
        workloads: [
          { name: 'lb-api-1', service: 'api', state, labels: workloadLabels },
        ],
      },
      { images: [{ name: 'lb-api-1', reference: releaseRefs.api }] }
    );
    expect(api.state).toBe(expected);
  });
});
