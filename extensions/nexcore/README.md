# NexCore

A native page for deploying and watching [NexCore](https://github.com/TheModCraft-TMC/NexCore)
stacks: a master that receives GitHub webhooks and signs releases, builders that
turn source into packages, and replicas that serve them. Each push is built once
and served from every replica.

The page builds the Compose file for one role at a time, and Vessel's own review
dialog deploys it. Secrets (`MASTER_TOKEN`, `BUILDER_TOKEN`, `WEBHOOK_SECRET`,
`GITHUB_TOKEN`, `RELEASE_SIGNING_KEY`) are typed in that dialog and never reach
extension code. Each role's stack only gets the secrets that role needs.

| Role | Services | Secrets in the stack | Published port |
| --- | --- | --- | --- |
| Master | `master`, plus one always-on builder per chosen kind | all five | webhook port → 8080 |
| Builders | `builder-<kind>-<n>`, for a master on another host | `BUILDER_TOKEN` | none |
| Replica | `site`, one repository and branch | `MASTER_TOKEN` | site port → 80 |

The stack list shows every stack this extension created, its role, and the state
of each container (read from `nexcore.` labels). **Edit** reloads a stack's
settings from its `nexcore.config` label and updates it in place. Leave a secret
empty in the review dialog to keep the stored value.

## Differences from NexCore's `compose.example.yml`

Extension stacks have to fit Vessel's
[Compose profile](https://github.com/TheModCraft-TMC/Vessel-HQ/blob/develop/docs/planning/plugin-system.md#compose-stack-deployment-first-controlled-mutation):

- **No scaler.** The scaler needs the Docker socket, and the profile refuses bind
  mounts. Builders run as always-on containers instead, which is NexCore's own
  `static-builders` alternative. To use the scaler, deploy it as a normal Vessel
  stack on a builder host.
- **Image tags.** Images are `themodcrafttmc/nexcore:<role>-<channel>`. The
  default channel is `edge`, because the `-latest` tags in the example are not
  published on Docker Hub yet. Set the channel to a release tag once one exists.
- **Hardening.** The master and the builders drop all Linux capabilities, as the
  scaler does for its builders. The replica keeps the defaults: OpenResty binds
  port 80 inside the container.
- **Names.** Volumes and the network are project-scoped (`<stack>_master-data`,
  `<stack>_nexcore`), so several NexCore stacks can share one environment.

Generate the release key pair before deploying the master:

```sh
docker run --rm themodcrafttmc/nexcore:master-edge keygen
```

Put `RELEASE_SIGNING_KEY` into the master's review dialog and paste
`RELEASE_PUBLIC_KEY` into every replica's form. Point the GitHub webhook at
`https://<master host>/webhooks/github` with `WEBHOOK_SECRET`, behind HTTPS.

## Grants

The development manifest targets environment 1. Adapt `environmentIds` before
uploading.

- `stacks.compose.deploy` with `labelPrefixes: ["nexcore."]` and
  `publishPorts: true`. Without `publishPorts`, leave both port fields empty and
  publish the master through your own ingress.
- `stacks.labels.read` with `ownedStacks: true` and the same prefix.

Approving `stacks.compose.deploy` is equivalent to admin deploy rights on those
environments: the stacks run images of NexCore's choosing, and builders run code
from the repositories in `BUILD_TARGETS`. Run builders on hosts without other
secrets.

## Limitations

- The page shows container state, not NexCore's own `/health` (connected
  builders, queued jobs, releases). Reading that needs a host capability that can
  call the master, which Vessel does not offer yet.
- Environments appear by ID: the extension API does not return their names.
- Only Docker Compose environments. Swarm and Kubernetes targets are not
  supported by `stacks.compose.deploy` yet.

```sh
node scripts/builder.mjs pack extensions/nexcore /tmp/nexcore.vesselhq
```

Upload, grants and compiled selection are separate steps, as for the other
packages.
