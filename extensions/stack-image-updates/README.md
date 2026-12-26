# Stack image updates

Arcane/Watchtower-inspired Docker stack updates. Explicit refresh checks running
container/Swarm service image digests through Vessel's registry adapter. A
confirmed manual action repulls the stack's current image references and
redeploys through the existing stack handler, retaining Compose inputs,
environment values and secret resolution.

## Requirements

Version 0.2.0 needs a Vessel HQ build that includes
[#360](https://github.com/TheModCraft-TMC/Vessel-HQ/pull/360) (webhook alerts),
[#361](https://github.com/TheModCraft-TMC/Vessel-HQ/pull/361) (rollback and
pins) and [#364](https://github.com/TheModCraft-TMC/Vessel-HQ/pull/364) (a
pinned-only repull answers "nothing to update" instead of a 409). On a build
with #360 and #361 but without #364, the extension re-reads the stack once
after such a 409 and treats it as nothing to update only when every unpinned
service is unlabelled (manual) and current. Older builds do not report pins or
webhooks.

## Image updates

The host can run opt-in background checks while the browser is closed. Configure
monitor-only or automatic mode with a 5–1440 minute interval. The scheduler wakes
once per minute; a due job checks at most 100 workloads with four concurrent
registry checks and a 30-second read budget. Automatic mode deploys only when an
image is outdated and all workload policies/statuses allow it. It never selects
new semantic-version tags or removes images/volumes.

The following labels are respected:

- `com.centurylinklabs.watchtower.enable=false`: exclude.
- `com.centurylinklabs.watchtower.monitor-only=true`: monitor without deployment.
- `com.getarcaneapp.arcane.update-check=false`: exclude.
- `io.vesselhq.updates.enabled=false`: exclude.

Because deployment is stack-wide, an excluded or monitor-only workload blocks
the entire stack's repull. No partially updated Compose project is attempted.
Unknown, skipped, preparing or failed registry checks block automatic updates.

## Rollback and pins

For managed Compose and Swarm stacks, Vessel's stack page can roll a service
back to the image digest it ran before its last update. The service stays
pinned to that digest until it is unpinned on the stack page. This extension
shows pinned services as "Pinned (rolled back) — unpin on the stack page" and
leaves them out of updates: a repull redeploys the other services and keeps
pinned ones on their digest. When a pin exists and no other service has a newer
digest, the repull is disabled. If the host still answers `nothing-to-update`
(the stack changed after it was loaded), the extension reports that nothing was
deployed. After any repull request the button stays disabled until **Refresh
status**, so refused requests are not repeated.

A rollback switches an automatic schedule to monitor-only. A save from a page
loaded before that switch is refused with a 409; the extension reloads the
current schedule and then says that the policy or approval changed, instead of
overwriting it.

## Webhook notifications

The schedule can send a webhook when a scheduled check (monitor-only or
automatic) finds a new registry digest: one `POST` per repository and digest.
The URL is write-only. The extension checks that a typed value is an `http` or
`https` URL, sends it only then, sends an empty value only when you choose
**Remove webhook**, and clears the field after every save attempt (enter it
again after an error). Vessel stores it host-side and returns only whether one is configured.
Only `http` and `https` URLs with a public host are accepted; loopback, private
and link-local addresses are refused. Payload, retries and delivery limits are
described in
[Vessel's native extension docs](https://github.com/TheModCraft-TMC/Vessel-HQ/blob/develop/docs/native-extensions.md#image-update-notifications).

Backups leave webhook URLs out. After a restore, a schedule that had one shows
**Alerts need configuration** and sends nothing until you enter the URL again
or choose **Remove webhook**.

The development manifest targets environment 1 / stack 1. Adjust and review its
explicit `stacks.images.read`, `stacks.images.update`,
`stacks.images.configure` and `stacks.images.auto-update` grants before use.
Background checks are disabled until explicitly configured; automatic mode also
requires the update grant. The configuring user must remain an administrator.
Each run rechecks package approval, scopes and current stack access. Disable and
package replacement turn the policy off. Last-check/outcome state persists in
the registration; errors and audit records contain no configuration secrets.
There is one policy/target per registration. This single-server scheduler has no
HA leader election or cross-instance lease.

There is no image-age delay, version-tag selection or per-workload rolling
policy in this version. Rollback is manual, on the stack page, for managed
stacks; nothing rolls back automatically after a failed update. Notifications
are webhooks only. Deployment acceptance is distinct from successful
completion. Start with monitor-only mode and verify your environment's
deployment behavior before enabling automation.

From the repository root, pack with
`node scripts/builder.mjs pack extensions/stack-image-updates <output>.vesselhq` and
isolated-build through
[the builder](https://github.com/TheModCraft-TMC/Vessel-HQ/blob/develop/scripts/native-extensions/README.md).
No third-party Watchtower/Arcane daemon, Docker socket mount or backend binary is
added by this extension.
