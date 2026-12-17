# Portler release

Deploys a [Portler](https://github.com/YJJosh/Portler) release to Vessel as a
Docker Compose stack, and shows which release runs.

Portler does the rendering. This extension never runs Portler and Portler
does not know about Vessel:

```text
deploy.json ──► portler compose render --prod --release deploy.json ──► compose.yaml
                                   (your machine or CI)
deploy.json + compose.yaml ──► this page ──► Vessel review dialog ──► stack
                                                  │
                                   secrets typed here, never seen by the extension
```

## Requirements

A Vessel HQ build with the extension Compose capabilities
(`stacks.compose.deploy`, `stacks.labels.read` and owned-stack scopes). Until
that change is merged, `vessel-ref` points at its branch.

Portler after 0.7.0 adds the `portler.release.*` labels this page reads. With
Portler 0.7.0 or older, the deployment works, but **Check what runs** reports every
service as "Runs another release".

## Use

1. Render the Compose file next to `deploy.json`:
   `portler compose render --prod --release deploy.json > compose.yaml`.
2. Open **Portler release** in Vessel and paste or load both files.
3. The page checks that each service runs the image `deploy.json` pins for
   it and that its release labels name the same release, version and commit.
   It reads the layout Portler prints and refuses other layouts.
4. Pick the environment and click **Review and deploy**. Vessel checks the file
   against its extension Compose profile and shows the services, images,
   volumes and file digest. Type the values for the listed variables there.
5. Load the next release and click **Review and update**. The stack keeps a
   stored value when its field is left empty.
6. **Check what runs** compares the running images and `portler.release.*`
   labels with the loaded `deploy.json`. Stopped containers are shown as
   stopped, never as current.

The stack name comes from the release `name`. The extension can only update
stacks it created; a stack with the same name made any other way is refused.

## Permissions

| Capability              | Scope                            | Why                               |
| ----------------------- | -------------------------------- | --------------------------------- |
| `ui.native`             | global                           | The page itself                   |
| `stacks.compose.deploy` | environment 1, labels `portler.` | Create the stack and update it    |
| `stacks.labels.read`    | owned stacks, labels `portler.`  | Read the release labels           |
| `stacks.images.read`    | owned stacks                     | Read the running image references |

Compose deploy is close to root on the host: the images run whatever code they
contain. Vessel blocks host mounts, privileged settings, host networking and
published ports (this package does not ask for `publishPorts`), but it cannot
check images.

## Limits

- Variables with a default (`${NAME:-value}`) may be left empty in Vessel's
  dialog; the default then applies. Variables marked `:?required` need a value.
- Vessel refuses Compose files that use `container_name`, external volumes or
  networks, a fixed Docker network `name:`, or a volume name over 63
  characters. Change the Portler config if a render uses one of them.
- Services are reached through `expose:` only. Route them with a proxy on the
  stack's network; Portler's `portler.proxy.*` labels are kept as written.
- Portler `setup:` steps do not run (Portler leaves them out of the render).
- Docker Compose only; Swarm and Kubernetes are not supported.
- The page does not watch the deployment. Check again after the containers start.

## Development

See the [repository README](../../README.md). Tests use the made-up release in
`ui/__tests__/fixtures.ts`; Storybook shows it under
**Extensions/Portler release**.
