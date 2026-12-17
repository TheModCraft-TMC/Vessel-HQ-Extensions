import { useCallback, useEffect, useId, useMemo, useState } from 'react';

import type {
  NativeExtensionPageProps,
  OwnedStacks,
} from '@/core/native-extensions/sdk';

import {
  checkPair,
  compareRunning,
  parseRelease,
  releaseLabels,
  stackName,
  type ReleaseVariable,
  type ServiceState,
  type ServiceStatus,
} from './release';
import styles from './index.module.css';

const stateText: Record<ServiceState, string> = {
  current: 'Runs this release',
  stopped: 'Stopped',
  'other-image': 'Runs another image',
  'other-release': 'Runs another release',
  missing: 'Not running',
  extra: 'Not in this release',
};

function message(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function short(ref: string) {
  const at = ref.indexOf('@sha256:');
  return at < 0 ? ref : `${ref.slice(0, at)}@${ref.slice(at + 1, at + 20)}…`;
}

function FileField({
  label,
  accept,
  value,
  onChange,
}: {
  label: string;
  accept: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className={styles.field}>
      <label htmlFor={id}>{label}</label>
      <input
        type="file"
        accept={accept}
        aria-label={`Load ${label} from a file`}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void file.text().then(onChange);
          // Lets the same file be loaded again after an edit.
          event.target.value = '';
        }}
      />
      <textarea
        id={id}
        spellCheck={false}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

/** Lists required variables first; the others can stay empty in Vessel. */
function askText(variables: ReleaseVariable[]) {
  const required = variables.filter((variable) => variable.required);
  const optional = variables.filter((variable) => !variable.required);
  const names = (list: ReleaseVariable[]) =>
    list.map((variable) => variable.name).join(', ');
  if (!optional.length) return names(required);
  if (!required.length) return `${names(optional)} (optional)`;
  return `${names(required)}, and optionally ${names(optional)}`;
}

/**
 * Deploys a Portler release to Vessel. Rendering stays with Portler:
 * `portler compose render --prod --release deploy.json` prints the Compose
 * file; this page checks it against `deploy.json`, lets Vessel review and
 * deploy it, then compares what runs with the release.
 */
export default function PortlerRelease({ compose }: NativeExtensionPageProps) {
  const [manifestText, setManifestText] = useState('');
  const [composeText, setComposeText] = useState('');
  const [owned, setOwned] = useState<OwnedStacks>();
  const [environmentId, setEnvironmentId] = useState(0);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [running, setRunning] = useState<ServiceStatus[]>();

  const refresh = useCallback(async () => {
    if (!compose) return;
    try {
      const next = await compose.ownedStacks();
      setOwned(next);
      setEnvironmentId((value) =>
        next.environmentIds.includes(value)
          ? value
          : (next.environmentIds[0] ?? 0)
      );
    } catch (error) {
      setStatus(
        message(error, 'Unable to list the stacks this extension created.')
      );
    }
  }, [compose]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const release = useMemo(
    () => (manifestText.trim() ? parseRelease(manifestText) : undefined),
    [manifestText]
  );
  const pair = useMemo(
    () =>
      release?.ok && composeText.trim()
        ? checkPair(release.value, composeText)
        : undefined,
    [release, composeText]
  );
  const name = release?.ok ? stackName(release.value) : '';
  const target = owned?.stacks.find(
    (stack) => stack.name === name && stack.environmentId === environmentId
  );

  useEffect(() => setRunning(undefined), [manifestText, environmentId]);

  if (!compose)
    return (
      <section className={styles.root} aria-label="Portler release">
        <h2>Portler release</h2>
        <p role="alert">
          Vessel did not grant Compose deployment to this extension. Approve
          stacks.compose.deploy for an environment in Extensions.
        </p>
      </section>
    );
  const host = compose;

  async function deploy() {
    if (!release?.ok || !pair?.ok || !environmentId) return;
    setBusy(true);
    setStatus('Waiting for your review in Vessel…');
    try {
      const result = await host.deploy({
        environmentId,
        stackId: target?.id,
        name,
        stackFileContent: composeText,
        env: pair.value.map((variable) => ({
          name: variable.name,
          secret: true,
          description: variable.required ? 'required' : 'optional',
        })),
      });
      if (!result) {
        setStatus('Deployment cancelled. Nothing changed.');
        return;
      }
      setStatus(
        `Vessel accepted the ${result.mode === 'create' ? 'new stack' : 'update'} for ${name} (${release.value.version}). Containers start in the background; check what runs in a few seconds.`
      );
      await refresh();
    } catch (error) {
      setStatus(message(error, 'Vessel refused the deployment.'));
    } finally {
      setBusy(false);
    }
  }

  async function check() {
    if (!release?.ok || !target) return;
    setBusy(true);
    try {
      const scope = { environmentId, stackId: target.id };
      const [labels, images] = await Promise.all([
        host.readLabels(scope),
        host.readImages(scope),
      ]);
      const rows = compareRunning(release.value, labels, images);
      setRunning(rows);
      setStatus(
        // Services that are not part of the release, such as a database
        // preset, are listed but do not decide the result.
        rows.every((row) => row.state === 'current' || row.state === 'extra')
          ? `${name} runs ${release.value.version}.`
          : `${name} does not fully run ${release.value.version} yet.`
      );
    } catch (error) {
      setStatus(message(error, 'Unable to read what runs.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.root} aria-label="Portler release">
      <div>
        <h2>Portler release</h2>
        <p className={styles.help}>
          Render the Compose file with{' '}
          <code>portler compose render --prod --release deploy.json</code>, then
          paste or load both files here. Vessel checks the file, shows you what
          it runs and asks for secret values itself.
        </p>
      </div>

      <div className={styles.card}>
        <h3>Release files</h3>
        <div className={styles.files}>
          <FileField
            label="deploy.json"
            accept=".json,application/json"
            value={manifestText}
            onChange={setManifestText}
          />
          <FileField
            label="compose.yaml"
            accept=".yaml,.yml"
            value={composeText}
            onChange={setComposeText}
          />
        </div>
        {release && !release.ok && (
          <p role="alert" className={styles.error}>
            {release.error}
          </p>
        )}
        {pair && !pair.ok && (
          <p role="alert" className={styles.error}>
            {pair.error}
          </p>
        )}
      </div>

      {release?.ok && (
        <div className={styles.card} aria-label="Release">
          <h3>
            {release.value.name} {release.value.version}
          </h3>
          {release.value.commit && (
            <p className={styles.help}>Commit {release.value.commit}</p>
          )}
          <div className={styles.table}>
            <table>
              <thead>
                <tr>
                  <th>Service</th>
                  <th>Pinned image</th>
                </tr>
              </thead>
              <tbody>
                {release.value.images.map((image) => (
                  <tr key={image.service}>
                    <td>{image.service}</td>
                    <td>
                      <code title={image.ref}>{short(image.ref)}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pair?.ok && (
            <p>
              {pair.value.length
                ? `Vessel will ask you for: ${askText(pair.value)}. This extension never sees these values.`
                : 'This release needs no variables.'}
            </p>
          )}
          <div className={styles.row}>
            <label>
              Environment{' '}
              <select
                value={environmentId}
                disabled={busy || !owned?.environmentIds.length}
                onChange={(event) =>
                  setEnvironmentId(Number(event.target.value))
                }
              >
                {owned?.environmentIds.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            </label>
            <span>
              {target
                ? `Updates stack ${name}, which this extension created.`
                : `Creates stack ${name}.`}
            </span>
            <button
              type="button"
              className={styles.button}
              disabled={busy || !pair?.ok || !environmentId}
              onClick={() => void deploy()}
            >
              {target ? 'Review and update' : 'Review and deploy'}
            </button>
            {target && (
              <button
                type="button"
                className={styles.button}
                disabled={busy}
                onClick={() => void check()}
              >
                Check what runs
              </button>
            )}
          </div>
        </div>
      )}

      {running && (
        <div className={styles.card} aria-label="Running release">
          <h3>What runs in {name}</h3>
          <div className={styles.table}>
            <table>
              <thead>
                <tr>
                  <th>Service</th>
                  <th>State</th>
                  <th>Image</th>
                  <th>{releaseLabels.version}</th>
                  <th>{releaseLabels.commit}</th>
                </tr>
              </thead>
              <tbody>
                {running.map((row) => (
                  <tr key={row.service}>
                    <td>{row.service}</td>
                    <td>
                      <span className={styles.badge}>
                        {stateText[row.state]}
                      </span>
                    </td>
                    <td>
                      {[...new Set(row.running)].map((ref) => (
                        <code key={ref} title={ref}>
                          {short(ref)}
                        </code>
                      ))}
                    </td>
                    <td>{row.version ?? '—'}</td>
                    <td>{row.commit?.slice(0, 12) ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {!!owned?.stacks.length && (
        <div className={styles.card} aria-label="Stacks this extension created">
          <h3>Stacks this extension created</h3>
          <ul>
            {owned.stacks.map((stack) => (
              <li key={stack.id}>
                {stack.name} — environment {stack.environmentId}
              </li>
            ))}
          </ul>
        </div>
      )}

      <p role="status">{status}</p>
    </section>
  );
}
