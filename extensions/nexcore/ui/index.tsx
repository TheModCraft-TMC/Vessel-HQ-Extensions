import { useCallback, useEffect, useId, useState } from 'react';

import type {
  NativeExtensionPageProps,
  OwnedStacks,
  StackLabels,
} from '@/core/native-extensions/sdk';

import {
  BUILDER_KINDS,
  DEFAULT_CHANNEL,
  LABEL_PREFIX,
  PLATFORMS,
  ROLES,
  buildStack,
  defaultConfig,
  parseBuildTargets,
  parseConfigLabel,
  validStackName,
  validate,
  type BuilderKind,
  type Platform,
  type Role,
  type StackConfig,
} from './compose';
import styles from './index.module.css';

const ROLE_TITLES: Record<Role, string> = {
  master: 'Master',
  builders: 'Builders',
  replica: 'Replica',
};

const ROLE_HELP: Record<Role, string> = {
  master:
    'Receives GitHub webhooks, signs releases and hands out build jobs. Holds the GitHub token and the signing key. Builders added here run on the same host.',
  builders:
    'Builds jobs for a master on another host. Holds only the builder token. Runs repository code, so keep it away from hosts with secrets.',
  replica:
    'Serves one repository and branch. Downloads signed packages from the master and swaps them in without downtime. Holds only the master token.',
};

type OwnedStack = OwnedStacks['stacks'][number];

interface StackRow {
  stack: OwnedStack;
  workloads?: StackLabels['workloads'];
  config?: StackConfig;
  error?: string;
}

interface Editing {
  stackId: number;
  environmentId: number;
  name: string;
}

interface Fields {
  role: Role;
  name: string;
  environmentId: string;
  channel: string;
  targets: string;
  platforms: Platform[];
  masterPort: string;
  builders: BuilderKind[];
  instances: string;
  masterUrl: string;
  repository: string;
  branch: string;
  publicKey: string;
  sitePort: string;
}

function emptyFields(role: Role, environmentId = ''): Fields {
  return fieldsFrom(defaultConfig(role), '', environmentId);
}

function fieldsFrom(
  config: StackConfig,
  name: string,
  environmentId: string
): Fields {
  const fields: Fields = {
    role: config.role,
    name,
    environmentId,
    channel: config.channel,
    targets: '',
    platforms: ['linux-x64'],
    masterPort: '',
    builders: ['node'],
    instances: '1',
    masterUrl: '',
    repository: '',
    branch: 'main',
    publicKey: '',
    sitePort: '',
  };
  switch (config.role) {
    case 'master':
      return {
        ...fields,
        targets: config.buildTargets.join('\n'),
        platforms: config.platforms,
        masterPort: config.port === undefined ? '' : String(config.port),
        builders: config.builders,
      };
    case 'builders':
      return {
        ...fields,
        masterUrl: config.masterUrl,
        builders: config.builders,
        instances: String(config.instances),
      };
    case 'replica':
    default:
      return {
        ...fields,
        masterUrl: config.masterUrl,
        repository: config.repository,
        branch: config.branch,
        publicKey: config.publicKey,
        sitePort: config.port === undefined ? '' : String(config.port),
      };
  }
}

function port(text: string) {
  return text.trim() === '' ? undefined : Number(text.trim());
}

function toConfig(fields: Fields): StackConfig {
  const channel = fields.channel.trim();
  switch (fields.role) {
    case 'master':
      return {
        role: 'master',
        channel,
        buildTargets: parseBuildTargets(fields.targets).targets,
        platforms: PLATFORMS.filter((p) => fields.platforms.includes(p)),
        port: port(fields.masterPort),
        builders: BUILDER_KINDS.filter((k) => fields.builders.includes(k)),
      };
    case 'builders':
      return {
        role: 'builders',
        channel,
        masterUrl: fields.masterUrl.trim(),
        builders: BUILDER_KINDS.filter((k) => fields.builders.includes(k)),
        instances: Number(fields.instances),
      };
    case 'replica':
    default:
      return {
        role: 'replica',
        channel,
        masterUrl: fields.masterUrl.trim(),
        repository: fields.repository.trim(),
        branch: fields.branch.trim(),
        publicKey: fields.publicKey.trim(),
        port: port(fields.sitePort),
      };
  }
}

/** Host operation errors carry only the HTTP status, never request or response data. */
function errorStatus(error: unknown) {
  return typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    typeof error.status === 'number'
    ? error.status
    : undefined;
}

function deployError(error: unknown, publishesPorts: boolean) {
  switch (errorStatus(error)) {
    case 400:
      return 'Vessel refused the file or a variable. Check the values (no quotes, $, # or backslashes) and try again.';
    case 403:
      return publishesPorts
        ? 'Not allowed. The approval may not cover this environment or publishing ports. Clear the port fields or ask for an approval with publishPorts.'
        : 'Not allowed. The approval may not cover this environment, or the stack was not created by this extension.';
    case 409:
      return 'Conflict: the name, a volume or a network is already in use, the stack changed, or a deployment is running. Reload and try again.';
    case 429:
      return 'Too many deployments in the last minute. Wait a moment and try again.';
    default:
      return error instanceof Error ? error.message : 'Deployment failed.';
  }
}

function roleOf(row: StackRow) {
  if (row.config) return row.config.role;
  const roles = new Set(
    row.workloads?.map((w) => w.labels[`${LABEL_PREFIX}role`]).filter(Boolean)
  );
  if (roles.has('master')) return 'master';
  if (roles.has('replica')) return 'replica';
  if (roles.has('builder')) return 'builders';
  return undefined;
}

function toggle<T>(list: T[], value: T, on: boolean) {
  return on
    ? list.includes(value)
      ? list
      : [...list, value]
    : list.filter((item) => item !== value);
}

/** Deploys and lists NexCore master, builder and replica stacks. */
export default function NexCorePage({ compose }: NativeExtensionPageProps) {
  const id = useId();
  const [owned, setOwned] = useState<OwnedStacks>();
  const [rows, setRows] = useState<StackRow[]>([]);
  const [loadMessage, setLoadMessage] = useState('Loading NexCore stacks…');
  const [fields, setFields] = useState<Fields>(() => emptyFields('master'));
  const [editing, setEditing] = useState<Editing>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [attempt, setAttempt] = useState(0);

  const load = useCallback(async () => {
    if (!compose) return;
    setLoadMessage('Loading NexCore stacks…');
    const result = await compose.ownedStacks();
    const loaded = await Promise.all(
      result.stacks.map(async (stack): Promise<StackRow> => {
        try {
          const labels = await compose.readLabels({
            environmentId: stack.environmentId,
            stackId: stack.id,
          });
          const config = labels.workloads
            .map((w) => parseConfigLabel(w.labels[`${LABEL_PREFIX}config`]))
            .find(Boolean);
          return { stack, workloads: labels.workloads, config };
        } catch (error) {
          return {
            stack,
            error:
              error instanceof Error ? error.message : 'Unable to read labels.',
          };
        }
      })
    );
    setOwned(result);
    setRows(loaded);
    setLoadMessage(
      loaded.length
        ? `${loaded.length} NexCore stack${loaded.length === 1 ? '' : 's'}.`
        : 'No NexCore stacks yet. Deploy a master first.'
    );
    setFields((current) =>
      current.environmentId === '' && result.environmentIds.length
        ? { ...current, environmentId: String(result.environmentIds[0]) }
        : current
    );
  }, [compose]);

  useEffect(() => {
    let disposed = false;
    load().catch((error: unknown) => {
      if (!disposed)
        setLoadMessage(
          error instanceof Error ? error.message : 'Unable to load stacks.'
        );
    });
    return () => {
      disposed = true;
    };
  }, [load, attempt]);

  if (!compose)
    return (
      <section className={styles.root} aria-label="NexCore">
        <h2>NexCore</h2>
        <p role="status">
          This extension needs the Compose deployment and label read grants.
          Approve them in Settings → Extensions.
        </p>
      </section>
    );

  const config = toConfig(fields);
  const invalidTargets =
    fields.role === 'master' ? parseBuildTargets(fields.targets).invalid : [];
  const problems = [
    ...(editing || validStackName(fields.name)
      ? []
      : [
          'Stack name must use lowercase letters, digits, - or _ (up to 63 characters).',
        ]),
    ...(fields.environmentId === '' ? ['Choose an environment.'] : []),
    ...invalidTargets.map((target) => `Build target ${target} is invalid.`),
    ...validate(config),
  ];

  function update(patch: Partial<Fields>) {
    setFields((current) => ({ ...current, ...patch }));
  }

  function startNew(role: Role) {
    setEditing(undefined);
    setFields((current) => emptyFields(role, current.environmentId));
    setStatus('');
  }

  function startEdit(row: StackRow) {
    if (!row.config) return;
    setEditing({
      stackId: row.stack.id,
      environmentId: row.stack.environmentId,
      name: row.stack.name,
    });
    setFields(
      fieldsFrom(row.config, row.stack.name, String(row.stack.environmentId))
    );
    setStatus(`Editing ${row.stack.name}. Leave secrets empty to keep them.`);
  }

  async function deploy() {
    if (!compose || busy || problems.length) return;
    const file = buildStack(config);
    setBusy(true);
    setStatus('Waiting for your review in Vessel…');
    try {
      const result = await compose.deploy({
        environmentId: editing ? editing.environmentId : Number(fields.environmentId),
        stackId: editing?.stackId,
        name: editing ? editing.name : fields.name,
        stackFileContent: file.stackFileContent,
        env: file.env,
      });
      if (!result) {
        setStatus('Cancelled. Nothing was deployed.');
        return;
      }
      setStatus(
        `${result.mode === 'create' ? 'Creating' : 'Updating'} stack ${editing ? editing.name : fields.name}. Vessel deploys it in the background.`
      );
      setEditing(undefined);
      setFields((current) => emptyFields(current.role, current.environmentId));
      setAttempt((value) => value + 1);
    } catch (error) {
      setStatus(deployError(error, file.publishesPorts));
    } finally {
      setBusy(false);
    }
  }

  const environments = owned?.environmentIds ?? [];

  return (
    <section className={styles.root} aria-label="NexCore">
      <header className={styles.header}>
        <div>
          <h2>NexCore</h2>
          <p className={styles.help}>
            Build each push once and serve it from every replica. GitHub webhooks
            reach the master, builders turn source into signed packages, and
            replicas swap them in.
          </p>
        </div>
        <button
          type="button"
          className={styles.button}
          disabled={busy}
          onClick={() => setAttempt((value) => value + 1)}
        >
          Refresh
        </button>
      </header>

      <div className={styles.card}>
        <h3>Stacks</h3>
        <p role="status" aria-live="polite">
          {loadMessage}
        </p>
        {rows.length > 0 && (
          <div className={styles.table}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Stack</th>
                  <th scope="col">Environment</th>
                  <th scope="col">Role</th>
                  <th scope="col">Containers</th>
                  <th scope="col">
                    <span className={styles.visuallyHidden}>Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const role = roleOf(row);
                  return (
                    <tr key={`${row.stack.environmentId}-${row.stack.id}`}>
                      <td>{row.stack.name}</td>
                      <td>{row.stack.environmentId}</td>
                      <td>
                        {role ? ROLE_TITLES[role] : 'Unknown'}
                        {row.config?.role === 'replica' && (
                          <div className={styles.help}>
                            {row.config.repository}@{row.config.branch}
                          </div>
                        )}
                      </td>
                      <td>
                        {row.error ? (
                          <span>{row.error}</span>
                        ) : (
                          <ul className={styles.workloads}>
                            {row.workloads?.map((w) => (
                              <li key={w.name}>
                                <span className={styles.badge}>
                                  {w.service || w.name}: {w.state || 'unknown'}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className={styles.button}
                          disabled={busy || !row.config}
                          title={
                            row.config
                              ? undefined
                              : 'No NexCore settings found on this stack'
                          }
                          onClick={() => startEdit(row)}
                        >
                          Edit {row.stack.name}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <form
        className={styles.card}
        aria-labelledby={`${id}-form-title`}
        onSubmit={(event) => {
          event.preventDefault();
          void deploy();
        }}
      >
        <h3 id={`${id}-form-title`}>
          {editing ? `Edit ${editing.name}` : 'Deploy a NexCore stack'}
        </h3>

        {!editing && (
          <fieldset className={styles.group}>
            <legend>Role</legend>
            <div className={styles.row}>
              {ROLES.map((role) => (
                <label key={role}>
                  <input
                    type="radio"
                    name={`${id}-role`}
                    value={role}
                    checked={fields.role === role}
                    disabled={busy}
                    onChange={() => startNew(role)}
                  />{' '}
                  {ROLE_TITLES[role]}
                </label>
              ))}
            </div>
            <p className={styles.help}>{ROLE_HELP[fields.role]}</p>
          </fieldset>
        )}

        {!editing && (
          <div className={styles.row}>
            <label className={styles.field}>
              Stack name
              <input
                value={fields.name}
                disabled={busy}
                placeholder={`nexcore-${fields.role}`}
                onChange={(event) => update({ name: event.target.value })}
              />
            </label>
            <label className={styles.field}>
              Environment
              <select
                value={fields.environmentId}
                disabled={busy || environments.length === 0}
                onChange={(event) =>
                  update({ environmentId: event.target.value })
                }
              >
                {environments.length === 0 && (
                  <option value="">No approved environment</option>
                )}
                {environments.map((environmentId) => (
                  <option key={environmentId} value={String(environmentId)}>
                    Environment {environmentId}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {fields.role === 'master' && (
          <>
            <label className={styles.field}>
              Build targets
              <textarea
                rows={4}
                value={fields.targets}
                disabled={busy}
                placeholder={'owner/site@main\nowner/api@main'}
                onChange={(event) => update({ targets: event.target.value })}
              />
              <span className={styles.help}>
                One owner/repo@branch per line. Only these repositories are ever
                built.
              </span>
            </label>
            <fieldset className={styles.group}>
              <legend>Replica platforms</legend>
              <div className={styles.row}>
                {PLATFORMS.map((platform) => (
                  <label key={platform}>
                    <input
                      type="checkbox"
                      checked={fields.platforms.includes(platform)}
                      disabled={busy}
                      onChange={(event) =>
                        update({
                          platforms: toggle(
                            fields.platforms,
                            platform,
                            event.target.checked
                          ),
                        })
                      }
                    />{' '}
                    {platform}
                  </label>
                ))}
              </div>
              <p className={styles.help}>
                Node SSR and Rust need a builder on each platform.
              </p>
            </fieldset>
            <label className={styles.field}>
              Webhook port on the host
              <input
                inputMode="numeric"
                value={fields.masterPort}
                disabled={busy}
                onChange={(event) => update({ masterPort: event.target.value })}
              />
              <span className={styles.help}>
                Put HTTPS in front of it. Leave empty to publish nothing.
              </span>
            </label>
          </>
        )}

        {(fields.role === 'master' || fields.role === 'builders') && (
          <fieldset className={styles.group}>
            <legend>
              {fields.role === 'master'
                ? 'Builders on this host'
                : 'Builder kinds'}
            </legend>
            <div className={styles.row}>
              {BUILDER_KINDS.map((kind) => (
                <label key={kind}>
                  <input
                    type="checkbox"
                    checked={fields.builders.includes(kind)}
                    disabled={busy}
                    onChange={(event) =>
                      update({
                        builders: toggle(
                          fields.builders,
                          kind,
                          event.target.checked
                        ),
                      })
                    }
                  />{' '}
                  {kind}
                </label>
              ))}
            </div>
            <p className={styles.help}>
              Always-on builders, one container per kind. NexCore&apos;s scaler
              needs the Docker socket, which extension stacks cannot mount.
            </p>
          </fieldset>
        )}

        {fields.role === 'builders' && (
          <label className={styles.field}>
            Builders per kind
            <input
              type="number"
              min={1}
              max={4}
              value={fields.instances}
              disabled={busy}
              onChange={(event) => update({ instances: event.target.value })}
            />
          </label>
        )}

        {(fields.role === 'builders' || fields.role === 'replica') && (
          <label className={styles.field}>
            Master URL
            <input
              value={fields.masterUrl}
              disabled={busy}
              placeholder="https://nexcore.example.com"
              onChange={(event) => update({ masterUrl: event.target.value })}
            />
          </label>
        )}

        {fields.role === 'replica' && (
          <>
            <div className={styles.row}>
              <label className={styles.field}>
                Repository
                <input
                  value={fields.repository}
                  disabled={busy}
                  placeholder="owner/site"
                  onChange={(event) =>
                    update({ repository: event.target.value })
                  }
                />
              </label>
              <label className={styles.field}>
                Branch
                <input
                  value={fields.branch}
                  disabled={busy}
                  onChange={(event) => update({ branch: event.target.value })}
                />
              </label>
            </div>
            <label className={styles.field}>
              Release public key
              <input
                value={fields.publicKey}
                disabled={busy}
                spellCheck={false}
                onChange={(event) => update({ publicKey: event.target.value })}
              />
              <span className={styles.help}>
                RELEASE_PUBLIC_KEY from nexcore keygen. It is public; the
                private key belongs on the master only.
              </span>
            </label>
            <label className={styles.field}>
              Site port on the host
              <input
                inputMode="numeric"
                value={fields.sitePort}
                disabled={busy}
                onChange={(event) => update({ sitePort: event.target.value })}
              />
              <span className={styles.help}>Leave empty to publish nothing.</span>
            </label>
          </>
        )}

        <label className={styles.field}>
          Image channel
          <input
            value={fields.channel}
            disabled={busy}
            placeholder={DEFAULT_CHANNEL}
            onChange={(event) => update({ channel: event.target.value })}
          />
          <span className={styles.help}>
            Tag suffix of themodcrafttmc/nexcore images, such as master-edge.
          </span>
        </label>

        {problems.length > 0 && (
          <ul className={styles.problems} aria-label="Fix before deploying">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        )}

        <p className={styles.help}>
          Vessel shows the file and asks for the secrets in its own dialog. This
          page never sees them.
        </p>
        <div className={styles.actions}>
          <button
            type="submit"
            className={styles.button}
            disabled={busy || problems.length > 0}
          >
            {editing ? 'Review and update' : 'Review and deploy'}
          </button>
          {editing && (
            <button
              type="button"
              className={styles.button}
              disabled={busy}
              onClick={() => startNew(fields.role)}
            >
              Cancel editing
            </button>
          )}
        </div>
        <p role="status" aria-live="polite">
          {status}
        </p>
      </form>
    </section>
  );
}
