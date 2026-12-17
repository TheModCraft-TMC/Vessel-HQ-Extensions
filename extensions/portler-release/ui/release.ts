/**
 * Pure checks for a Portler release: the `deploy.json` manifest and the
 * Compose file that `portler compose render --prod --release deploy.json`
 * printed for it. Vessel checks the Compose file again; these checks only
 * catch a mismatched pair before anything is sent.
 */

export const releaseLabels = {
  name: 'portler.release.name',
  version: 'portler.release.version',
  commit: 'portler.release.commit',
} as const;

const digestPattern = /^sha256:[a-f0-9]{64}$/;
const variablePattern = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?:(:?[?-])[^}]*)?\}/g;
const maxFileBytes = 96 * 1024;

export interface ReleaseImage {
  service: string;
  ref: string;
  digest: string;
}

export interface Release {
  name: string;
  version: string;
  commit?: string;
  images: ReleaseImage[];
}

export interface ReleaseVariable {
  name: string;
  /** `${NAME:?…}` or `${NAME?…}`: Compose refuses to start without it. */
  required: boolean;
}

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function tooLarge(text: string) {
  return new TextEncoder().encode(text).length > maxFileBytes;
}

/** Reads the fields this extension needs from an untrusted `deploy.json`. */
export function parseRelease(text: string): Checked<Release> {
  if (tooLarge(text))
    return { ok: false, error: 'deploy.json is larger than 96 KiB.' };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'deploy.json is not valid JSON.' };
  }
  if (!isRecord(data) || data.schemaVersion !== 1)
    return { ok: false, error: 'deploy.json needs schemaVersion 1.' };
  if (data.kind !== undefined && data.kind !== 'release')
    return { ok: false, error: 'deploy.json is not a release manifest.' };
  if (typeof data.name !== 'string' || !data.name.trim())
    return { ok: false, error: 'deploy.json has no release name.' };
  if (typeof data.version !== 'string' || !data.version.trim())
    return { ok: false, error: 'deploy.json has no release version.' };
  if (!isRecord(data.images) || !Object.keys(data.images).length)
    return { ok: false, error: 'deploy.json lists no images.' };
  const images: ReleaseImage[] = [];
  for (const [service, image] of Object.entries(data.images)) {
    if (
      !isRecord(image) ||
      typeof image.ref !== 'string' ||
      typeof image.digest !== 'string' ||
      !digestPattern.test(image.digest) ||
      !image.ref.endsWith(`@${image.digest}`)
    )
      return {
        ok: false,
        error: `Image ${service} needs a digest and a ref pinned to it.`,
      };
    images.push({ service, ref: image.ref, digest: image.digest });
  }
  const source = isRecord(data.source) ? data.source : {};
  return {
    ok: true,
    value: {
      name: data.name.trim(),
      version: data.version.trim(),
      commit:
        typeof source.commit === 'string'
          ? source.commit.toLowerCase()
          : undefined,
      images: images.sort((a, b) => a.service.localeCompare(b.service)),
    },
  };
}

/** Lists `${NAME}` references in the order they first appear. */
export function composeVariables(compose: string): ReleaseVariable[] {
  const found = new Map<string, ReleaseVariable>();
  // A doubled dollar sign is an escaped literal, not a variable.
  const text = compose.split('$$').join('');
  for (const match of text.matchAll(variablePattern)) {
    const required = match[2] === ':?' || match[2] === '?';
    const known = found.get(match[1]);
    found.set(match[1], {
      name: match[1],
      required: required || !!known?.required,
    });
  }
  return [...found.values()];
}

/** Checks that the Compose file was rendered from this release. */
export function checkPair(
  release: Release,
  compose: string
): Checked<ReleaseVariable[]> {
  if (tooLarge(compose))
    return { ok: false, error: 'compose.yaml is larger than 96 KiB.' };
  if (!/^services:/m.test(compose))
    return { ok: false, error: 'compose.yaml has no services.' };
  const images = new Set(
    [...compose.matchAll(/^\s+image:\s*['"]?([^'"\s]+)['"]?\s*$/gm)].map(
      (match) => match[1]
    )
  );
  const missing = release.images.filter((image) => !images.has(image.ref));
  if (missing.length)
    return {
      ok: false,
      error: `compose.yaml does not run the pinned image for ${missing
        .map((image) => image.service)
        .join(', ')}. Render it again from this deploy.json.`,
    };
  const versions = [
    ...compose.matchAll(/portler\.release\.version:\s*['"]?([^'"\s]+)/g),
  ].map((match) => match[1]);
  if (versions.some((version) => version !== release.version))
    return {
      ok: false,
      error: 'compose.yaml carries release labels of another version.',
    };
  return { ok: true, value: composeVariables(compose) };
}

/** Stack names follow Docker Compose project names. */
export function stackName(release: Release) {
  return (
    release.name
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^[^a-z0-9]+/, '')
      .slice(0, 63) || 'release'
  );
}

export type ServiceState =
  | 'current'
  | 'other-image'
  | 'other-release'
  | 'missing'
  | 'extra';

export interface ServiceStatus {
  service: string;
  expected?: string;
  running: string[];
  version?: string;
  commit?: string;
  state: ServiceState;
}

interface LabelRead {
  workloads: {
    name: string;
    service: string;
    labels: Record<string, string>;
  }[];
}

interface ImageRead {
  images: { name: string; reference: string }[];
}

/**
 * Compares what runs with a release. Workloads are matched by name between
 * the label read (which names the Compose service) and the image read.
 */
export function compareRunning(
  release: Release,
  labels: LabelRead,
  images: ImageRead
): ServiceStatus[] {
  const references = new Map(
    images.images.map((image) => [image.name, image.reference])
  );
  const byService = new Map<string, LabelRead['workloads']>();
  labels.workloads.forEach((workload) => {
    const list = byService.get(workload.service) ?? [];
    list.push(workload);
    byService.set(workload.service, list);
  });
  const services = new Set([
    ...release.images.map((image) => image.service),
    ...byService.keys(),
  ]);
  return [...services].sort().map((service): ServiceStatus => {
    const expected = release.images.find((image) => image.service === service);
    const workloads = byService.get(service) ?? [];
    const running = workloads.map(
      (workload) => references.get(workload.name) ?? 'unknown'
    );
    const first = workloads[0]?.labels ?? {};
    const base = {
      service,
      expected: expected?.ref,
      running,
      version: first[releaseLabels.version],
      commit: first[releaseLabels.commit],
    };
    if (!expected) return { ...base, state: 'extra' };
    if (!workloads.length) return { ...base, state: 'missing' };
    if (running.some((ref) => ref !== expected.ref))
      return { ...base, state: 'other-image' };
    const otherRelease = workloads.some(
      (workload) =>
        workload.labels[releaseLabels.version] !== release.version ||
        (release.commit !== undefined &&
          workload.labels[releaseLabels.commit] !== release.commit)
    );
    return { ...base, state: otherRelease ? 'other-release' : 'current' };
  });
}
