// A made-up release, as Portler renders it. Used by tests and stories.
const api =
  'docker.io/traefik/whoami@sha256:200689790a0a0ea48ca45992e0450bc26ccab5307375b41c84dfc4f2475937ab';
const web =
  'docker.io/library/nginx@sha256:5616878291a2eed594aee8db4dade5878cf7edcb475e59193904b198d9b830de';

export const releaseRefs = { api, web };

export function manifestFixture(version = 'v1.0.0') {
  return JSON.stringify({
    schemaVersion: 1,
    kind: 'release',
    name: 'lantern-board',
    version,
    source: { commit: '1F2E3D4C5B6A79881F2E3D4C5B6A79881F2E3D4C' },
    images: {
      web: { digest: web.split('@')[1], ref: web },
      api: { digest: api.split('@')[1], ref: api },
    },
  });
}

export function composeFixture(version = 'v1.0.0') {
  const labels = `    labels:
      portler.release.name: lantern-board
      portler.release.version: ${version}
      portler.release.commit: '1f2e3d4c5b6a79881f2e3d4c5b6a79881f2e3d4c'
`;
  return `services:
  api:
    image: ${api}
    expose:
      - '80'
    environment:
      API_TOKEN: '\${API_TOKEN:?required}'
      LOG_LEVEL: info
${labels}  web:
    image: ${web}
    expose:
      - '80'
    volumes:
      - website:/usr/share/nginx/html
${labels}volumes:
  website:
    name: portler-lantern-board--website
    labels:
      portler.project: lantern-board
      portler.volume: website
`;
}
