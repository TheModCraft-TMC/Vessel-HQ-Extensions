# NexCore

A native page for deploying and watching [NexCore](https://github.com/TheModCraft-TMC/NexCore)
stacks: a master that receives GitHub webhooks and signs releases, builders that
turn source into packages, and replicas that serve them. Each push is built once
and served from every replica.

The extension adds two pages under **App Delivery** in Vessel's sidebar:

- **NexCore** builds the Compose file for one role at a time, and Vessel's own
  review dialog deploys it.
- **NexCore repositories** lists the repositories a master builds, each with the
  replica stacks that serve it (linked to their Vessel stack pages). **Review and
  add** or **Remove** updates the master's `BUILD_TARGETS` through the same
  review, keeping its stored secrets. **Deploy a replica** opens the NexCore page
  with a replica for that repository filled in; replicas stay stacks you deploy.

Pick the stack to deploy from the **Role** dropdown: Master, Builders or Replica.
When you deploy a new master, choose in **Where builders run**: **With the master**
(same stack and environment), **In their own stack** on an environment you pick from **Builders environment**,
with the URL the builders use to reach the master (Vessel then reviews both
stacks), or **None for now**. Secrets (`MASTER_TOKEN`, `BUILDER_TOKEN`, `WEBHOOK_SECRET`,
`GITHUB_TOKEN`, `RELEASE_SIGNING_KEY`) are typed in that dialog and never reach
extension code. Each role's stack only gets the secrets that role needs.

| Role | Services | Secrets in the stack | Published port |
| --- | --- | --- | --- |
| Master | `master`, plus one always-on builder per chosen kind | all five | webhook port → 8080 |
| Builders | `builder-<kind>-<n>`, for a master on another host | `BUILDER_TOKEN` | none |
| Replica | `site`, one repository and branch | `MASTER_TOKEN` | site port → 80 |

The stack list shows every stack this extension created, its environment, its
role, and the state of each container (read from `nexcore.` labels). **Edit** reloads a stack's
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

Both grants request `anyEnvironment`: when approving, the administrator ticks the
environments NexCore may deploy to. The environment lists on both pages show only
those. This needs a Vessel build with App Delivery pages and environments chosen
at approval.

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
- Only Docker Compose environments. Swarm and Kubernetes targets are not
  supported by `stacks.compose.deploy` yet.

```sh
node scripts/builder.mjs pack extensions/nexcore /tmp/nexcore.vesselhq
```

Upload, grants and compiled selection are separate steps, as for the other
packages.
