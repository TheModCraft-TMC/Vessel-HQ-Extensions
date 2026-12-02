import path from 'node:path';
import { pathToFileURL } from 'node:url';

import type { StorybookConfig } from '@storybook/nextjs-vite';

// Reuses the pinned Vessel checkout's Storybook setup (framework, Next config,
// aliases, CSS, MSW worker). Start it with node scripts/storybook.mjs.
const vesselRoot = process.env.VESSEL_ROOT;
if (!vesselRoot)
  throw new Error(
    'VESSEL_ROOT must point to a Vessel-HQ checkout; use node scripts/storybook.mjs'
  );
const vessel: StorybookConfig = (
  await import(pathToFileURL(path.join(vesselRoot, '.storybook/main.ts')).href)
).default;

const config: StorybookConfig = {
  ...vessel,
  stories: ['../stories/*.stories.@(ts|tsx)'],
  staticDirs: [
    path.join(vesselRoot, '.storybook/public'),
    path.join(vesselRoot, 'web-src/public'),
  ],
  async viteFinal(viteConfig, options) {
    const base = vessel.viteFinal
      ? await vessel.viteFinal(viteConfig, options)
      : viteConfig;
    const { mergeConfig } = await import('vite');
    return mergeConfig(base, {
      resolve: {
        alias: { '@vessel-storybook': path.join(vesselRoot, '.storybook') },
      },
      server: {
        fs: { allow: [path.resolve(import.meta.dirname, '..'), vesselRoot] },
      },
    });
  },
};

export default config;
