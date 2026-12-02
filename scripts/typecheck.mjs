// Type-checks extensions and stories against the pinned Vessel SDK and tsconfig.
// Usage: node scripts/typecheck.mjs [--vessel-root <path>]
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { linkVesselModules, parseArgs, repoRoot, resolveVesselRoot } from './lib/vessel.mjs';

const { vesselRoot: flag, rest } = parseArgs();
const vesselRoot = resolveVesselRoot(flag);
linkVesselModules(vesselRoot);
const directory = path.join(repoRoot, '.vessel');
mkdirSync(directory, { recursive: true });
const config = path.join(directory, 'tsconfig.json');
writeFileSync(
  config,
  `${JSON.stringify(
    {
      extends: path.join(vesselRoot, 'web-src/tsconfig.json'),
      // rootDir only affects emit; the program spans both checkouts.
      compilerOptions: { noEmit: true, incremental: false, plugins: [], rootDir: path.parse(repoRoot).root },
      include: [
        path.join(vesselRoot, 'web-src/global.d.ts'),
        path.join(repoRoot, 'extensions'),
        path.join(repoRoot, 'stories'),
        path.join(repoRoot, '.storybook/main.ts'),
        path.join(repoRoot, '.storybook/preview.tsx'),
        path.join(repoRoot, '.storybook/vessel-storybook.d.ts'),
      ],
    },
    null,
    2
  )}\n`
);
const tsc = path.join(vesselRoot, 'node_modules/typescript/bin/tsc');
const result = spawnSync(process.execPath, [tsc, '-p', config, ...rest], { cwd: repoRoot, stdio: 'inherit' });
process.exit(result.status ?? 1);
