import { useMemo } from 'react';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';

import PortlerRelease from '../extensions/portler-release/ui';
import {
  composeFixture,
  manifestFixture,
  releaseRefs,
} from '../extensions/portler-release/ui/__tests__/fixtures';

import type {
  NativeExtensionCompose,
  OwnedStacks,
} from '@/core/native-extensions/sdk';

const storage = {
  read: async () => ({ text: '', version: 0, updatedAt: 0 }),
  write: async () => ({ text: '', version: 0, updatedAt: 0 }),
};

/**
 * A stand-in for Vessel's Compose host. The real host opens its own review
 * dialog inside `deploy`; here the deployment is accepted at once.
 */
function useFixtureHost(created: boolean, runningVersion: string) {
  return useMemo<NativeExtensionCompose>(() => {
    const owned: OwnedStacks = {
      environmentIds: [1, 2],
      stacks: created
        ? [
            {
              id: 9,
              name: 'lantern-board',
              environmentId: 1,
              status: 1,
              updatedAt: 1,
            },
          ]
        : [],
    };
    return {
      plan: async () => {
        throw new Error('Not used by this extension');
      },
      deploy: async (input) => ({
        accepted: true,
        mode: input.stackId ? 'update' : 'create',
        environmentId: input.environmentId,
        stackId: input.stackId ?? 9,
      }),
      ownedStacks: async () => structuredClone(owned),
      readLabels: async (target) => ({
        ...target,
        workloads: (['api', 'web'] as const).map((service) => ({
          name: `lantern-board-${service}-1`,
          service,
          kind: 'container',
          state: 'running',
          labels: {
            'portler.release.name': 'lantern-board',
            'portler.release.version': runningVersion,
            'portler.release.commit':
              '1f2e3d4c5b6a79881f2e3d4c5b6a79881f2e3d4c',
          },
        })),
      }),
      readImages: async (target) =>
        ({
          ...target,
          images: (['api', 'web'] as const).map((service) => ({
            workloadId: service,
            name: `lantern-board-${service}-1`,
            kind: 'container',
            reference: releaseRefs[service],
            policy: 'manual',
            status: 'skipped',
          })),
        }) as unknown as Awaited<
          ReturnType<NativeExtensionCompose['readImages']>
        >,
    };
  }, [created, runningVersion]);
}

function Fixture({
  created,
  runningVersion,
  width,
}: {
  created: boolean;
  runningVersion: string;
  width: number;
}) {
  const compose = useFixtureHost(created, runningVersion);
  return (
    <div style={{ width, maxWidth: '100%', padding: 16 }}>
      <PortlerRelease storage={storage} compose={compose} />
      <p className="text-muted">
        Paste the fixtures below into the two fields to try the flow.
      </p>
      <details>
        <summary>deploy.json</summary>
        <pre>{manifestFixture()}</pre>
      </details>
      <details>
        <summary>compose.yaml</summary>
        <pre>{composeFixture()}</pre>
      </details>
    </div>
  );
}

const meta = {
  title: 'Extensions/Portler release',
  component: Fixture,
  args: { created: false, runningVersion: 'v1.0.0', width: 1100 },
} satisfies Meta<typeof Fixture>;
export default meta;
type Story = StoryObj<typeof meta>;
export const NewStack: Story = {};
export const UpdateOwnedStack: Story = { args: { created: true } };
export const OlderReleaseRunning: Story = {
  args: { created: true, runningVersion: 'v0.9.0' },
};
export const Narrow: Story = { args: { width: 390 } };
