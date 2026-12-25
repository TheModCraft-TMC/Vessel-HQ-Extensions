import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

import type {
  ComposeDeployInput,
  NativeExtensionCompose,
  NativeExtensionPageProps,
} from '@/core/native-extensions/sdk';

import NexCorePage from './index';

const replicaConfig = {
  role: 'replica',
  channel: 'edge',
  masterUrl: 'https://nexcore.example.com',
  repository: 'owner/site',
  branch: 'main',
  publicKey: 'MCowBQYDK2VwAyEAabcdefghijklmnopqrstuvwxyz0=',
  port: 8081,
};

function fixture() {
  const compose = {
    plan: vi.fn(),
    deploy: vi.fn().mockResolvedValue({
      accepted: true,
      mode: 'create',
      environmentId: 3,
      stackId: 9,
    }),
    ownedStacks: vi.fn().mockResolvedValue({
      environmentIds: [3],
      stacks: [
        {
          id: 7,
          name: 'shop-site',
          environmentId: 3,
          status: 1,
          updatedAt: 0,
        },
      ],
    }),
    readLabels: vi.fn().mockResolvedValue({
      environmentId: 3,
      stackId: 7,
      workloads: [
        {
          name: 'shop-site-site-1',
          service: 'site',
          kind: 'container',
          state: 'running',
          labels: {
            'nexcore.role': 'replica',
            'nexcore.config': JSON.stringify(replicaConfig),
          },
        },
      ],
    }),
    readImages: vi.fn(),
  } satisfies NativeExtensionCompose;
  const props: NativeExtensionPageProps = {
    compose,
    storage: { read: vi.fn(), write: vi.fn() },
  };
  return { compose, props };
}

it('lists owned stacks with their role and container states', async () => {
  const { compose, props } = fixture();
  render(<NexCorePage {...props} />);
  expect(await screen.findByText('1 NexCore stack.')).toBeVisible();
  const row = screen.getByRole('row', { name: /shop-site/ });
  expect(within(row).getByText('Replica')).toBeVisible();
  expect(within(row).getByText('owner/site@main')).toBeVisible();
  expect(within(row).getByText('site: running')).toBeVisible();
  expect(compose.readLabels).toHaveBeenCalledWith({
    environmentId: 3,
    stackId: 7,
  });
});

it('deploys a master through the host review with secrets left to Vessel', async () => {
  const user = userEvent.setup();
  const { compose, props } = fixture();
  render(<NexCorePage {...props} />);
  await screen.findByText('1 NexCore stack.');

  const submit = screen.getByRole('button', { name: 'Review and deploy' });
  expect(submit).toBeDisabled();
  await user.type(screen.getByLabelText('Stack name'), 'nexcore-master');
  await user.type(screen.getByLabelText(/Build targets/), 'Owner/Site@main');
  await user.click(submit);

  await waitFor(() => expect(compose.deploy).toHaveBeenCalledTimes(1));
  const input = compose.deploy.mock.calls[0][0] as ComposeDeployInput;
  expect(input).toMatchObject({
    environmentId: 3,
    stackId: undefined,
    name: 'nexcore-master',
  });
  expect(input.stackFileContent).toContain('builder-node:');
  expect(input.env).toContainEqual({
    name: 'BUILD_TARGETS',
    value: 'owner/site@main',
  });
  for (const entry of input.env.filter((e) => e.secret))
    expect(entry.value).toBeUndefined();
  expect(
    await screen.findByText(/Creating stack nexcore-master/)
  ).toBeVisible();
  expect(compose.ownedStacks).toHaveBeenCalledTimes(2);
});

it('edits a stack from its stored settings and updates it in place', async () => {
  const user = userEvent.setup();
  const { compose, props } = fixture();
  compose.deploy.mockResolvedValue({
    accepted: true,
    mode: 'update',
    environmentId: 3,
    stackId: 7,
  });
  render(<NexCorePage {...props} />);
  await user.click(
    await screen.findByRole('button', { name: 'Edit shop-site' })
  );
  expect(screen.getByLabelText('Repository')).toHaveValue('owner/site');
  const branch = screen.getByLabelText('Branch');
  await user.clear(branch);
  await user.type(branch, 'release');
  await user.click(screen.getByRole('button', { name: 'Review and update' }));

  await waitFor(() => expect(compose.deploy).toHaveBeenCalledTimes(1));
  const input = compose.deploy.mock.calls[0][0] as ComposeDeployInput;
  expect(input).toMatchObject({
    environmentId: 3,
    stackId: 7,
    name: 'shop-site',
  });
  expect(input.env).toContainEqual({ name: 'GITHUB_BRANCH', value: 'release' });
  expect(await screen.findByText(/Updating stack shop-site/)).toBeVisible();
});

it('explains a refused port grant without losing the form', async () => {
  const user = userEvent.setup();
  const { compose, props } = fixture();
  compose.deploy.mockRejectedValue(
    Object.assign(new Error('Forbidden'), { status: 403 })
  );
  render(<NexCorePage {...props} />);
  await screen.findByText('1 NexCore stack.');
  await user.type(screen.getByLabelText('Stack name'), 'nexcore-master');
  await user.type(screen.getByLabelText(/Build targets/), 'owner/site');
  await user.click(screen.getByRole('button', { name: 'Review and deploy' }));
  expect(await screen.findByText(/publishing ports/)).toBeVisible();
  expect(screen.getByLabelText('Stack name')).toHaveValue('nexcore-master');
});

it('reports a cancelled review and invalid build targets', async () => {
  const user = userEvent.setup();
  const { compose, props } = fixture();
  compose.deploy.mockResolvedValue(undefined);
  render(<NexCorePage {...props} />);
  await screen.findByText('1 NexCore stack.');
  await user.type(screen.getByLabelText('Stack name'), 'nexcore-master');
  await user.type(screen.getByLabelText(/Build targets/), 'not a target');
  expect(
    screen.getByRole('button', { name: 'Review and deploy' })
  ).toBeDisabled();
  expect(screen.getByText('Build target not is invalid.')).toBeVisible();
  await user.clear(screen.getByLabelText(/Build targets/));
  await user.type(screen.getByLabelText(/Build targets/), 'owner/site');
  await user.click(screen.getByRole('button', { name: 'Review and deploy' }));
  expect(
    await screen.findByText('Cancelled. Nothing was deployed.')
  ).toBeVisible();
});

it('asks for the grants when the host provides no Compose API', () => {
  render(
    <NexCorePage storage={{ read: vi.fn(), write: vi.fn() }} />
  );
  expect(screen.getByRole('status')).toHaveTextContent(
    'needs the Compose deployment and label read grants'
  );
});
