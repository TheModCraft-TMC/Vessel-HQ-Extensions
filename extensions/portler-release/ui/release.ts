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
// `$NAME` or `${NAME` followed by `}`, `:-`, `-`, `:?`, `?`, `:+` or `+`.
// The name is optional so that `$$` always consumes both dollar signs.
const variableStart = /\$(\$|\{?)([A-Za-z_][A-Za-z0-9_]*)?(:?[?+-])?/g;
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

/**
 * Lists every variable a `$` can reach, in the order they first appear, also
 * those inside another variable's default, the same way Vessel reads them.
 * A variable is required when a `?` form uses it; the others may stay unset.
 */
export function composeVariables(compose: string): ReleaseVariable[] {
  const found = new Map<string, ReleaseVariable>();
  // Comment lines are not read by Compose.
  const text = compose
    .split(/\r?\n/)
    .filter((line) => !/^ *#/.test(line))
    .join('\n');
  for (const match of text.matchAll(variableStart)) {
    // A doubled dollar sign is an escaped literal, not a variable.
    const name = match[2];
    if (match[1] === '$' || !name) continue;
    const braced = match[1] === '{';
    const required = braced && (match[3] === ':?' || match[3] === '?');
    const known = found.get(name);
    found.set(name, {
      name,
      required: required || !!known?.required,
    });
  }
  return [...found.values()];
}

export interface RenderedService {
  image?: string;
  labels: Record<string, string>;
}

function unquote(value: string) {
  const text = value.trim();
  if (/^'.*'$/.test(text)) return text.slice(1, -1).replaceAll("''", "'");
  if (/^".*"$/.test(text)) return text.slice(1, -1).replace(/\\(["\\])/g, '$1');
  return text;
}

// One scalar as Portler prints it, on one line: single-quoted, double-quoted
// with only `\"` and `\\` escapes, or plain without YAML indicators, a ': ', a
// ' #' or a trailing ':'. The text read here is then the text Compose reads.
const singleQuoted = String.raw`'(?:[^']|'')*'`;
const doubleQuoted = String.raw`"(?:[^"\\]|\\["\\])*"`;
const plain =
  String.raw`(?!- )[^\s'"{}\[\]|>&*!#%@?:,` +
  '`' +
  String.raw`](?:(?!: | #).)*?(?<!:)`;
const scalar = `(?:${singleQuoted}|${doubleQuoted}|${plain})`;
const layoutLine = new RegExp(
  String.raw`^(?:  )*(?:[A-Za-z0-9_][\w./-]*:(?: ${scalar})?|- ${scalar})$`
);

/**
 * True when every line uses only what Portler prints: two-space indents,
 * `key:`, `key: value` and `- value`, one line each. Flow mappings, block
 * scalars, anchors, tags and multi-line strings are refused, so the line reader
 * below and Compose cannot read the file differently.
 */
export function portlerLayout(compose: string) {
  // YAML also breaks lines on a lone CR, NEL, LS and PS. Splitting on those
  // too would still let a comment hide a line, so such files are refused.
  if (/\r(?!\n)|[\u0085\u2028\u2029]/.test(compose)) return false;
  return compose
    .split(/\r?\n/)
    .every(
      (line) =>
        !line.trim() ||
        /^ *#/.test(line) ||
        (!line.includes('\t') && layoutLine.test(line.trimEnd()))
    );
}

/**
 * Reads each service's image and labels from the layout Portler prints
 * (two-space indents, labels as a mapping). Returns undefined for any other
 * layout, so a hand-edited file is not half understood.
 */
export function renderedServices(
  compose: string
): Map<string, RenderedService> | undefined {
  if (!portlerLayout(compose)) return undefined;
  const services = new Map<string, RenderedService>();
  let inServices = false;
  let current: RenderedService | undefined;
  let inLabels = false;
  for (const line of compose.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (!line.startsWith(' ')) {
      inServices = line === 'services:';
      current = undefined;
      continue;
    }
    if (!inServices) continue;
    const header = /^ {2}([A-Za-z0-9][\w.-]*):\s*$/.exec(line);
    if (header) {
      if (services.has(header[1])) return undefined;
      current = { labels: {} };
      services.set(header[1], current);
      inLabels = false;
      continue;
    }
    if (!current || !line.startsWith('    ')) return undefined;
    const field = /^ {4}([A-Za-z_]+):(.*)$/.exec(line);
    if (field) {
      inLabels = field[1] === 'labels' && !field[2].trim();
      if (field[1] === 'image') current.image = unquote(field[2]);
      continue;
    }
    const label = /^ {6}([^\s:]+):(.*)$/.exec(line);
    if (inLabels) {
      // Labels as a list, or anything else, would be read past.
      if (!label) return undefined;
      current.labels[label[1]] = unquote(label[2]);
    }
  }
  return services.size ? services : undefined;
}

/** Checks that the Compose file was rendered from this release. */
export function checkPair(
  release: Release,
  compose: string
): Checked<ReleaseVariable[]> {
  if (tooLarge(compose))
    return { ok: false, error: 'compose.yaml is larger than 96 KiB.' };
  const services = renderedServices(compose);
  if (!services)
    return {
      ok: false,
      error:
        'compose.yaml is not laid out as Portler renders it. Use the file from portler compose render.',
    };
  const wrong = release.images.filter(
    (image) => services.get(image.service)?.image !== image.ref
  );
  if (wrong.length)
    return {
      ok: false,
      error: `compose.yaml does not run the pinned image for ${wrong
        .map((image) => image.service)
        .join(', ')}. Render it again from this deploy.json.`,
    };
  const expected: Record<string, string | undefined> = {
    [releaseLabels.name]: release.name,
    [releaseLabels.version]: release.version,
    [releaseLabels.commit]: release.commit,
  };
  for (const [name, service] of services) {
    for (const [label, value] of Object.entries(expected)) {
      const found = service.labels[label];
      if (found !== undefined && found !== value)
        return {
          ok: false,
          error: `compose.yaml labels service ${name} with another release (${label}).`,
        };
    }
  }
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
  | 'stopped'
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
    /** `running`, `exited`, …; `service` for Swarm services. */
    state: string;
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
  return [...services]
    .sort((a, b) => a.localeCompare(b))
    .map((service): ServiceStatus => {
      const expected = release.images.find(
        (image) => image.service === service
      );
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
      if (
        workloads.some(
          (workload) =>
            workload.state !== 'running' && workload.state !== 'service'
        )
      )
        return { ...base, state: 'stopped' };
      const otherRelease = workloads.some(
        (workload) =>
          workload.labels[releaseLabels.name] !== release.name ||
          workload.labels[releaseLabels.version] !== release.version ||
          (release.commit !== undefined &&
            workload.labels[releaseLabels.commit] !== release.commit)
      );
      return { ...base, state: otherRelease ? 'other-release' : 'current' };
    });
}
