import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { it, vi } from 'vitest';

import {
  networkGraph,
  stackContext,
  stackDeliverySnapshot,
  stackDeliveryCases,
} from '@/core/native-extensions/test-support/stack-delivery-suite';

import Extension from './index';

const snapshot = stackDeliverySnapshot(0);

it.each(
  stackDeliveryCases(
    Extension,
    'Repull and redeploy stack',
    'stacks.images.update',
    0
  )
)('$name', ({ assertCase }) => assertCase());

it('blocks whole-stack updates when a workload is monitor-only', async () => {
  const invoke = vi.fn().mockImplementation(async (operation: string) =>
    operation === 'stacks.network.read'
      ? networkGraph
      : {
          ...snapshot,
          images: [{ ...snapshot.images[0], policy: 'monitor-only' }],
        }
  );
  render(<Extension context={stackContext} invoke={invoke} />);
  expect(
    await screen.findByRole('button', { name: 'Repull and redeploy stack' })
  ).toBeDisabled();
  expect(screen.getByText(/This stack includes excluded/)).toBeVisible();
});

it('requires explicit confirmation before enabling server-side automatic updates', async () => {
  const invoke = vi
    .fn()
    .mockImplementation(async (operation: string) =>
      operation === 'stacks.network.read' ? networkGraph : snapshot
    );
  render(<Extension context={stackContext} invoke={invoke} />);
  await screen.findByRole('button', { name: 'Save background policy' });
  await userEvent.click(screen.getByLabelText('Enable background checks'));
  await userEvent.selectOptions(screen.getByLabelText('Mode'), 'automatic');
  await userEvent.click(
    screen.getByRole('button', { name: 'Save background policy' })
  );
  expect(invoke).not.toHaveBeenCalledWith(
    'stacks.images.configure',
    expect.anything()
  );
  await userEvent.click(screen.getByRole('button', { name: 'Confirm policy' }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('stacks.images.configure', {
      ...stackContext,
      automation: {
        version: 0,
        enabled: true,
        mode: 'automatic',
        intervalMinutes: 60,
      },
    })
  );
});

function hostError(status: number) {
  return Object.assign(new Error('Extension operation failed.'), { status });
}
const pinnedImage = {
  ...snapshot.images[0],
  workloadId: 'db',
  name: 'Db',
  reference: 'postgres:16',
  policy: 'pinned',
  status: 'skipped',
};
const automation = {
  version: 3,
  enabled: true,
  mode: 'monitor-only',
  intervalMinutes: 60,
  environmentId: 1,
  stackId: 2,
  lastCheck: 0,
  lastOutcome: 'no-updates',
};

function mockHost(
  read: () => unknown,
  handlers: Record<string, () => Promise<unknown>> = {}
) {
  return vi.fn().mockImplementation(async (operation: string) => {
    if (operation === 'stacks.network.read') return networkGraph;
    if (operation === 'stacks.images.read') return read();
    return handlers[operation]?.() ?? { accepted: true };
  });
}

async function saveSchedule() {
  await userEvent.click(
    screen.getByRole('button', { name: 'Save background policy' })
  );
  await userEvent.click(screen.getByRole('button', { name: 'Confirm policy' }));
}

it('shows pinned services and leaves them out of the stack-wide update', async () => {
  const invoke = mockHost(() => ({
    ...snapshot,
    images: [snapshot.images[0], pinnedImage],
  }));
  render(<Extension context={stackContext} invoke={invoke} />);
  expect(
    await screen.findByText('Pinned (rolled back) — unpin on the stack page')
  ).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'Repull and redeploy stack' })
  ).toBeEnabled();
  expect(screen.queryByText(/This stack includes excluded/)).toBeNull();
  await userEvent.click(
    screen.getByRole('button', { name: 'Repull and redeploy stack' })
  );
  expect(
    screen.getByText(/Pinned services keep their rolled-back digest/)
  ).toBeVisible();
});

it('has nothing to update when every service is pinned', async () => {
  const invoke = mockHost(() => ({ ...snapshot, images: [pinnedImage] }));
  render(<Extension context={stackContext} invoke={invoke} />);
  expect(
    await screen.findByRole('button', { name: 'Repull and redeploy stack' })
  ).toBeDisabled();
});

it('reports a 409 for pinned-only updates as nothing to do, not an error', async () => {
  const images = [{ ...snapshot.images[0], status: 'updated' }, pinnedImage];
  const invoke = mockHost(() => ({ ...snapshot, images }), {
    'stacks.images.update': () => Promise.reject(hostError(409)),
  });
  render(<Extension context={stackContext} invoke={invoke} />);
  await userEvent.click(
    await screen.findByRole('button', { name: 'Repull and redeploy stack' })
  );
  await userEvent.click(
    screen.getByRole('button', { name: 'Confirm deployment' })
  );
  expect(
    await screen.findByText(
      'No update available for the services that are not pinned. Nothing was deployed.'
    )
  ).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(
    screen.getByRole('button', { name: 'Repull and redeploy stack' })
  ).toBeEnabled();
});

it('keeps other 409s as errors when an unpinned service has an update', async () => {
  const invoke = mockHost(
    () => ({ ...snapshot, images: [snapshot.images[0], pinnedImage] }),
    { 'stacks.images.update': () => Promise.reject(hostError(409)) }
  );
  render(<Extension context={stackContext} invoke={invoke} />);
  await userEvent.click(
    await screen.findByRole('button', { name: 'Repull and redeploy stack' })
  );
  await userEvent.click(
    screen.getByRole('button', { name: 'Confirm deployment' })
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Deployment was not confirmed'
  );
});

it('sends a typed webhook URL once and does not keep it after submit', async () => {
  const invoke = mockHost(() => snapshot);
  render(<Extension context={stackContext} invoke={invoke} />);
  const field = await screen.findByLabelText('Notification webhook');
  expect(screen.getByText(/Webhook: not configured/)).toBeVisible();
  expect(screen.queryByLabelText('Remove webhook')).toBeNull();
  await userEvent.type(field, ' https://hooks.example.com/abc ');
  await saveSchedule();
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('stacks.images.configure', {
      ...stackContext,
      automation: {
        version: 0,
        enabled: false,
        mode: 'monitor-only',
        intervalMinutes: 60,
        notifyWebhookUrl: 'https://hooks.example.com/abc',
      },
    })
  );
  expect(
    await screen.findByLabelText('Notification webhook')
  ).toHaveDisplayValue('');
});

it('keeps the stored webhook when no URL is typed and can remove it', async () => {
  const invoke = mockHost(() => ({
    ...snapshot,
    automation: { ...automation, notifyConfigured: true },
  }));
  render(<Extension context={stackContext} invoke={invoke} />);
  expect(await screen.findByText(/Webhook: configured/)).toBeVisible();
  await saveSchedule();
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith(
      'stacks.images.configure',
      expect.objectContaining({
        automation: expect.not.objectContaining({
          notifyWebhookUrl: expect.anything(),
        }),
      })
    )
  );
  await userEvent.click(await screen.findByLabelText('Remove webhook'));
  expect(screen.getByLabelText('Notification webhook')).toBeDisabled();
  await saveSchedule();
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('stacks.images.configure', {
      ...stackContext,
      automation: {
        version: 3,
        enabled: true,
        mode: 'monitor-only',
        intervalMinutes: 60,
        notifyWebhookUrl: '',
      },
    })
  );
});

it('explains a refused webhook URL without showing it', async () => {
  const invoke = mockHost(() => snapshot, {
    'stacks.images.configure': () => Promise.reject(hostError(400)),
  });
  render(<Extension context={stackContext} invoke={invoke} />);
  await userEvent.type(
    await screen.findByLabelText('Notification webhook'),
    'http://192.168.1.10/hook'
  );
  await saveSchedule();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'local, private and link-local addresses are refused'
  );
  expect(screen.getByLabelText('Notification webhook')).toHaveDisplayValue('');
  expect(document.body).not.toHaveTextContent('192.168.1.10');
});

it('reloads instead of overwriting a schedule the host changed', async () => {
  let current = { ...automation, mode: 'automatic' };
  const invoke = mockHost(() => ({ ...snapshot, automation: current }), {
    'stacks.images.configure': () => {
      // A rollback switched the schedule to monitor-only meanwhile.
      current = { ...automation, version: 4, mode: 'monitor-only' };
      return Promise.reject(hostError(409));
    },
  });
  render(<Extension context={stackContext} invoke={invoke} />);
  expect(await screen.findByLabelText('Mode')).toHaveDisplayValue(
    'Automatically repull outdated stacks'
  );
  await saveSchedule();
  expect(
    await screen.findByText(/The background policy changed on the server/)
  ).toBeVisible();
  expect(await screen.findByLabelText('Mode')).toHaveDisplayValue(
    'Monitor only'
  );
  expect(
    invoke.mock.calls.filter(
      ([operation]) => operation === 'stacks.images.configure'
    )
  ).toHaveLength(1);
});
