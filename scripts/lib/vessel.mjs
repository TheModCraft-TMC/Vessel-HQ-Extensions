import { existsSync, lstatSync, readdirSync, readlinkSync, realpathSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = realpathSync(fileURLToPath(new URL('../..', import.meta.url)));
export const extensionsDir = path.join(repoRoot, 'extensions');

// Splits `--vessel-root <path>` (or `--vessel-root=<path>`) from the remaining arguments.
export function parseArgs(argv = process.argv.slice(2)) {
  const rest = [];
  let vesselRoot;
  for (let index = 0; index < argv.length; index++) {
    const value = argv[index];
    if (value === '--vessel-root') vesselRoot = argv[++index];
    else if (value.startsWith('--vessel-root=')) vesselRoot = value.slice('--vessel-root='.length);
    else rest.push(value);
  }
  return { vesselRoot, rest };
}

// Order: --vessel-root flag, VESSEL_ROOT, then ./vessel (the CI checkout location).
export function resolveVesselRoot(flag) {
  try {
    return findVesselRoot(flag);
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
}

// Vessel moves from pnpm to Bun; follow the lockfile of the checkout.
export function installCommand(vesselRoot) {
  return existsSync(path.join(vesselRoot, 'bun.lock')) ? 'bun install --frozen-lockfile' : 'pnpm install --frozen-lockfile';
}

function findVesselRoot(flag) {
  const candidate = flag || process.env.VESSEL_ROOT || (existsSync(path.join(repoRoot, 'vessel')) ? path.join(repoRoot, 'vessel') : '');
  if (!candidate) {
    throw new Error('Set VESSEL_ROOT or pass --vessel-root to a Vessel-HQ checkout (see vessel-ref for the pinned commit).');
  }
  const root = realpathSync(path.resolve(candidate));
  for (const required of ['scripts/native-extensions/builder.mjs', 'vitest.config.mts', 'web-src/tsconfig.json']) {
    if (!existsSync(path.join(root, required))) throw new Error(`${root} is not a Vessel-HQ checkout (missing ${required})`);
  }
  if (!existsSync(path.join(root, 'node_modules'))) {
    throw new Error(`Run "${installCommand(root)}" in ${root} first.`);
  }
  return root;
}

// Extension sources import react, @xyflow/react, vitest, ... from Vessel's dependency tree.
// A git-ignored node_modules link lets Node, Vite and TypeScript resolve them from here.
export function linkVesselModules(vesselRoot) {
  const link = path.join(repoRoot, 'node_modules');
  const target = path.join(vesselRoot, 'node_modules');
  let stat;
  try {
    stat = lstatSync(link);
  } catch {
    symlinkSync(target, link, 'dir');
    return;
  }
  if (!stat.isSymbolicLink()) throw new Error(`${link} exists and is not a link to a Vessel checkout; remove it first.`);
  if (path.resolve(repoRoot, readlinkSync(link)) !== target) {
    throw new Error(`${link} points to ${readlinkSync(link)}, not ${target}; remove the link and retry.`);
  }
}

export function listExtensions() {
  return readdirSync(extensionsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}
