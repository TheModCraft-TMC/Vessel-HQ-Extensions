import path from 'node:path';

import { loadConfigFromFile } from 'vite';
import { defineConfig } from 'vitest/config';

// Run through scripts/test.mjs, which sets VESSEL_ROOT and links Vessel's node_modules.
const vesselRoot = process.env.VESSEL_ROOT;
if (!vesselRoot) throw new Error('VESSEL_ROOT must point to a Vessel-HQ checkout; use node scripts/test.mjs');

const loaded = await loadConfigFromFile({ command: 'serve', mode: 'test' }, path.join(vesselRoot, 'vitest.config.mts'));
if (!loaded) throw new Error(`Could not load ${vesselRoot}/vitest.config.mts`);
const base = loaded.config as ReturnType<typeof defineConfig>;
const setupFiles = [base.test?.setupFiles ?? []].flat().map((file) => path.resolve(vesselRoot, file));

export default defineConfig({
  ...base,
  root: import.meta.dirname,
  // Setup files, test support and the SDK live in the Vessel checkout.
  server: { ...base.server, fs: { ...base.server?.fs, allow: [import.meta.dirname, vesselRoot] } },
  test: {
    ...base.test,
    setupFiles,
    include: ['extensions/*/ui/**/*.test.ts', 'extensions/*/ui/**/*.test.tsx'],
  },
});
