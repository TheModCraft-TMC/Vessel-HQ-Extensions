// Runs Storybook for stories/ with the pinned Vessel checkout's Storybook setup.
// Usage: node scripts/storybook.mjs [--vessel-root <path>] [dev|build] [storybook args...]
import { spawnSync } from 'node:child_process';
import path from 'node:path';

import { linkVesselModules, parseArgs, repoRoot, resolveVesselRoot } from './lib/vessel.mjs';

const { vesselRoot: flag, rest } = parseArgs();
const vesselRoot = resolveVesselRoot(flag);
linkVesselModules(vesselRoot);
const [command = 'dev', ...args] = rest;
if (!['dev', 'build'].includes(command)) {
  console.error('Usage: node scripts/storybook.mjs [--vessel-root <path>] [dev|build] [storybook args...]');
  process.exit(2);
}
const defaults = command === 'dev' ? ['-p', '6006'] : ['-o', path.join(repoRoot, 'dist/storybook')];
const storybook = path.join(vesselRoot, 'node_modules/storybook/dist/bin/dispatcher.js');
const result = spawnSync(process.execPath, [storybook, command, '-c', path.join(repoRoot, '.storybook'), ...defaults, ...args], {
  cwd: repoRoot,
  env: { ...process.env, VESSEL_ROOT: vesselRoot, STORYBOOK_DISABLE_TELEMETRY: '1' },
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
