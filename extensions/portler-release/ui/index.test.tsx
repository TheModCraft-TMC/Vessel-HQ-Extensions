import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import type {
  NativeExtensionCompose,
  OwnedStacks,
} from '@/core/native-extensions/sdk';

import {
  composeFixture,
  manifestFixture,
  releaseRefs,
} from './__tests__/fixtures';
import PortlerRelease from './index';

const storage = { read: vi.fn(), write: vi.fn() };

function host(owned: OwnedStacks['stacks'] = []) {
  return {
    plan: vi.fn(),
    deploy: vi.fn().mockResolvedValue({
      accepted: true,
      mode: owned.length ? 'update' : 'create',
      environmentId: 1,
      stackId: 9,
    }),
    ownedStacks: vi
      .fn()
      .mockResolvedValue({ environmentIds: [1], stacks: owned }),
    readLabels: vi.fn().mockResolvedValue({
      environmentId: 1,
      stackId: 9,
      workloads: ['api', 'web'].map((service) => ({
        name: `lantern-board-${service}-1`,
        service,
        kind: 'container',
        state: 'running',
        labels: {
          'portler.release.name': 'lantern-board',
          'portler.release.version': 'v1.0.0',
          'portler.release.commit': '1f2e3d4c5b6a79881f2e3d4c5b6a79881f2e3d4c',
        },
      })),
    }),
    readImages: vi.fn().mockResolvedValue({
      images: ['api', 'web'].map((service) => ({
        name: `lantern-board-${service}-1`,
        reference: releaseRefs[service as 'api' | 'web'],
      })),
    }),
  } satisfies Record<keyof NativeExtensionCompose, unknown>;
}

function fill(manifest: string, compose: string) {
  fireEvent.change(screen.getByLabelText('deploy.json'), {
    target: { value: manifest },
  });
  fireEvent.change(screen.getByLabelText('compose.yaml'), {
    target: { value: compose },
  });
}

it('explains a missing Compose grant instead of offering deployment', () => {
  render(<PortlerRelease storage={storage} />);
  expect(screen.getByRole('alert')).toHaveTextContent(
    'did not grant Compose deployment'
  );
});

it('creates a stack and lets Vessel ask for the secret, never sending a value', async () => {
  const compose = host();
  const user = userEvent.setup();
  render(
    <PortlerRelease
      storage={storage}
      compose={compose as NativeExtensionCompose}
    />
  );
  await waitFor(() => expect(compose.ownedStacks).toHaveBeenCalled());
  fill(manifestFixture(), composeFixture());

  expect(screen.getByText('Creates stack lantern-board.')).toBeVisible();
  expect(screen.getByText(/Vessel will ask you for: API_TOKEN/)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Review and deploy' }));

  expect(compose.deploy).toHaveBeenCalledWith({
    environmentId: 1,
    stackId: undefined,
    name: 'lantern-board',
    stackFileContent: composeFixture(),
    env: [{ name: 'API_TOKEN', secret: true, description: 'required' }],
  });
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Vessel accepted the new stack for lantern-board (v1.0.0)'
  );
});

it('updates the stack it created and confirms which release runs', async () => {
  const compose = host([
    { id: 9, name: 'lantern-board', environmentId: 1, status: 1, updatedAt: 1 },
  ]);
  const user = userEvent.setup();
  render(
    <PortlerRelease
      storage={storage}
      compose={compose as NativeExtensionCompose}
    />
  );
  await waitFor(() => expect(compose.ownedStacks).toHaveBeenCalled());
  fill(manifestFixture(), composeFixture());

  await user.click(screen.getByRole('button', { name: 'Review and update' }));
  expect(compose.deploy).toHaveBeenCalledWith(
    expect.objectContaining({ stackId: 9 })
  );
  await user.click(screen.getByRole('button', { name: 'Check what runs' }));

  expect(compose.readLabels).toHaveBeenCalledWith({
    environmentId: 1,
    stackId: 9,
  });
  expect(await screen.findAllByText('Runs this release')).toHaveLength(2);
  expect(screen.getByRole('status')).toHaveTextContent(
    'lantern-board runs v1.0.0.'
  );
});

it('does not count a service outside the release, such as a database', async () => {
  const compose = host([
    { id: 9, name: 'lantern-board', environmentId: 1, status: 1, updatedAt: 1 },
  ]);
  const labels = await compose.readLabels();
  compose.readLabels.mockResolvedValue({
    ...labels,
    workloads: [
      ...labels.workloads,
      {
        name: 'lantern-board-db-1',
        service: 'db',
        kind: 'container',
        state: 'running',
        labels: {},
      },
    ],
  });
  const images = await compose.readImages();
  compose.readImages.mockResolvedValue({
    images: [
      ...images.images,
      { name: 'lantern-board-db-1', reference: 'postgres:18-alpine' },
    ],
  });
  const user = userEvent.setup();
  render(
    <PortlerRelease
      storage={storage}
      compose={compose as NativeExtensionCompose}
    />
  );
  await waitFor(() => expect(compose.ownedStacks).toHaveBeenCalled());
  fill(manifestFixture(), composeFixture());
  await user.click(screen.getByRole('button', { name: 'Check what runs' }));

  expect(await screen.findByText('db')).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent(
    'lantern-board runs v1.0.0.'
  );
});

it('blocks a Compose file rendered for another release', async () => {
  const compose = host();
  render(
    <PortlerRelease
      storage={storage}
      compose={compose as NativeExtensionCompose}
    />
  );
  await waitFor(() => expect(compose.ownedStacks).toHaveBeenCalled());
  fill(manifestFixture('v1.1.0'), composeFixture('v1.0.0'));

  expect(screen.getByRole('alert')).toHaveTextContent('another release');
  expect(
    screen.getByRole('button', { name: 'Review and deploy' })
  ).toBeDisabled();
});

it('reports a cancelled review without changes', async () => {
  const compose = host();
  compose.deploy.mockResolvedValue(undefined);
  const user = userEvent.setup();
  render(
    <PortlerRelease
      storage={storage}
      compose={compose as NativeExtensionCompose}
    />
  );
  await waitFor(() => expect(compose.ownedStacks).toHaveBeenCalled());
  fill(manifestFixture(), composeFixture());
  await user.click(screen.getByRole('button', { name: 'Review and deploy' }));
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Deployment cancelled. Nothing changed.'
  );
});
