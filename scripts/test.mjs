// Runs the extension UI tests with Vessel's pinned Vitest setup.
// Usage: node scripts/test.mjs [--vessel-root <path>] [vitest args...]
import { spawnSync } from 'node:child_process';
import path from 'node:path';

import { linkVesselModules, parseArgs, repoRoot, resolveVesselRoot } from './lib/vessel.mjs';

const { vesselRoot: flag, rest } = parseArgs();
const vesselRoot = resolveVesselRoot(flag);
linkVesselModules(vesselRoot);
const vitest = path.join(vesselRoot, 'node_modules/vitest/vitest.mjs');
const result = spawnSync(process.execPath, [vitest, 'run', '--config', path.join(repoRoot, 'vitest.config.mts'), ...rest], {
  cwd: repoRoot,
  env: { ...process.env, VESSEL_ROOT: vesselRoot },
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
