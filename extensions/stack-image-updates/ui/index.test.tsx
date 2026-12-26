import { act, render, screen, waitFor } from '@testing-library/react';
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

async function confirmRepull() {
  await userEvent.click(
    await screen.findByRole('button', { name: 'Repull and redeploy stack' })
  );
  await userEvent.click(
    screen.getByRole('button', { name: 'Confirm deployment' })
  );
}
const nothingToUpdate =
  'No update available for the services that are not pinned. Nothing was deployed.';
function imageReads(invoke: ReturnType<typeof vi.fn>) {
  return invoke.mock.calls.filter(
    ([operation]) => operation === 'stacks.images.read'
  ).length;
}

it('disables the repull when only pinned services could change', async () => {
  const invoke = mockHost(() => ({
    ...snapshot,
    images: [{ ...snapshot.images[0], status: 'updated' }, pinnedImage],
  }));
  render(<Extension context={stackContext} invoke={invoke} />);
  expect(
    await screen.findByRole('button', { name: 'Repull and redeploy stack' })
  ).toBeDisabled();
  expect(screen.getByText(/nothing to repull/)).toBeVisible();
});

it('reports the host no-op outcome without re-reading and blocks repeats until refresh', async () => {
  const invoke = mockHost(
    () => ({ ...snapshot, images: [snapshot.images[0], pinnedImage] }),
    {
      'stacks.images.update': async () => ({
        outcome: 'nothing-to-update',
        reason: 'pinned',
        ...stackContext,
      }),
    }
  );
  render(<Extension context={stackContext} invoke={invoke} />);
  await confirmRepull();
  expect(await screen.findByText(nothingToUpdate)).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(imageReads(invoke)).toBe(1);
  const repull = screen.getByRole('button', {
    name: 'Repull and redeploy stack',
  });
  expect(repull).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Repull and redeploy stack' })
    ).toBeEnabled()
  );
});

it('treats a 409 as an error on current hosts when an unpinned service has an update', async () => {
  const invoke = mockHost(
    () => ({ ...snapshot, images: [snapshot.images[0], pinnedImage] }),
    { 'stacks.images.update': () => Promise.reject(hostError(409)) }
  );
  render(<Extension context={stackContext} invoke={invoke} />);
  await confirmRepull();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Deployment was not confirmed'
  );
  expect(screen.queryByText(nothingToUpdate)).toBeNull();
  expect(
    screen.getByRole('button', { name: 'Repull and redeploy stack' })
  ).toBeDisabled();
});

it('accepts an old host 409 as a no-op only after one fresh read shows nothing but pins', async () => {
  let images = [snapshot.images[0], pinnedImage];
  const invoke = mockHost(() => ({ ...snapshot, images }), {
    'stacks.images.update': () => {
      // Meanwhile the unpinned service was updated elsewhere.
      images = [{ ...snapshot.images[0], status: 'updated' }, pinnedImage];
      return Promise.reject(hostError(409));
    },
  });
  render(<Extension context={stackContext} invoke={invoke} />);
  await confirmRepull();
  expect(await screen.findByText(nothingToUpdate)).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(imageReads(invoke)).toBe(2);
  expect(
    screen.getByRole('button', { name: 'Repull and redeploy stack' })
  ).toBeDisabled();
});

it('keeps an old host 409 an error when another policy blocks the stack', async () => {
  let images = [snapshot.images[0], pinnedImage];
  const invoke = mockHost(() => ({ ...snapshot, images }), {
    'stacks.images.update': () => {
      images = [
        { ...snapshot.images[0], status: 'updated', policy: 'monitor-only' },
        pinnedImage,
      ];
      return Promise.reject(hostError(409));
    },
  });
  render(<Extension context={stackContext} invoke={invoke} />);
  await confirmRepull();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Deployment was not confirmed'
  );
  expect(screen.queryByText(nothingToUpdate)).toBeNull();
});

it('ignores a re-read that finishes after the user moved to another stack', async () => {
  const otherContext = { ...stackContext, stackId: 3, stackName: 'other' };
  let finishReRead: ((value: unknown) => void) | undefined;
  let reads = 0;
  const invoke = vi
    .fn()
    .mockImplementation(
      async (operation: string, input: { stackId: number }) => {
        if (operation === 'stacks.network.read')
          return { ...networkGraph, stackId: input.stackId };
        if (operation === 'stacks.images.update') throw hostError(409);
        if (input.stackId === 3)
          return {
            ...snapshot,
            stackId: 3,
            name: 'other',
            images: [{ ...snapshot.images[0], name: 'Other web' }],
          };
        reads += 1;
        const stale = {
          ...snapshot,
          images: [{ ...snapshot.images[0], status: 'updated' }, pinnedImage],
        };
        return reads === 1
          ? { ...snapshot, images: [snapshot.images[0], pinnedImage] }
          : new Promise((resolve) => {
              finishReRead = () => resolve(stale);
            });
      }
    );
  const { rerender } = render(
    <Extension context={stackContext} invoke={invoke} />
  );
  await confirmRepull();
  await waitFor(() => expect(reads).toBe(2));
  rerender(<Extension context={otherContext} invoke={invoke} />);
  expect(await screen.findByText('Other web')).toBeVisible();
  await act(async () => finishReRead?.(undefined));
  expect(screen.getByText('Other web')).toBeVisible();
  expect(screen.queryByText('Db')).toBeNull();
  expect(screen.queryByText(nothingToUpdate)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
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

it('asks for the webhook URL again after a restore and can turn alerts off', async () => {
  const invoke = mockHost(() => ({
    ...snapshot,
    automation: { ...automation, notifyNeedsConfiguration: true },
  }));
  render(<Extension context={stackContext} invoke={invoke} />);
  expect(await screen.findByText(/Alerts need configuration/)).toBeVisible();
  expect(screen.getByText(/needs its URL again after a restore/)).toBeVisible();
  expect(screen.getByLabelText('Notification webhook')).toHaveAttribute(
    'placeholder',
    'Enter the webhook URL again'
  );
  await userEvent.click(screen.getByLabelText('Remove webhook'));
  await saveSchedule();
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith(
      'stacks.images.configure',
      expect.objectContaining({
        automation: expect.objectContaining({ notifyWebhookUrl: '' }),
      })
    )
  );
});

it('does not ask for the URL when a webhook is stored', async () => {
  const invoke = mockHost(() => ({
    ...snapshot,
    automation: {
      ...automation,
      notifyConfigured: true,
      notifyNeedsConfiguration: true,
    },
  }));
  render(<Extension context={stackContext} invoke={invoke} />);
  expect(await screen.findByText(/Webhook: configured/)).toBeVisible();
  expect(screen.queryByText(/Alerts need configuration/)).toBeNull();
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
    'local, private and link-local addresses are refused. Enter a corrected URL.'
  );
  expect(screen.getByLabelText('Notification webhook')).toHaveDisplayValue('');
  expect(document.body).not.toHaveTextContent('192.168.1.10');
});

const conflictNotice =
  'The policy or the extension approval changed on the server; the current state was reloaded.';
function configureCalls(invoke: ReturnType<typeof vi.fn>) {
  return invoke.mock.calls.filter(
    ([operation]) => operation === 'stacks.images.configure'
  );
}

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
  await userEvent.type(
    screen.getByLabelText('Notification webhook'),
    'https://hooks.example.com/abc'
  );
  await saveSchedule();
  expect(await screen.findByText(new RegExp(conflictNotice))).toHaveTextContent(
    'The webhook URL was not saved; enter it again.'
  );
  expect(await screen.findByLabelText('Mode')).toHaveDisplayValue(
    'Monitor only'
  );
  expect(configureCalls(invoke)).toHaveLength(1);
});

it('shows the load error, not the conflict notice, when the reload fails', async () => {
  let failReads = false;
  const invoke = mockHost(
    () => {
      if (failReads) throw hostError(500);
      return { ...snapshot, automation };
    },
    {
      'stacks.images.configure': () => {
        failReads = true;
        return Promise.reject(hostError(409));
      },
    }
  );
  render(<Extension context={stackContext} invoke={invoke} />);
  await screen.findByRole('button', { name: 'Save background policy' });
  await saveSchedule();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Unable to load this stack'
  );
  expect(screen.queryByText(conflictNotice)).toBeNull();
});

it('clears the conflict notice after the next successful save', async () => {
  let refuse = true;
  let current = automation;
  const invoke = mockHost(() => ({ ...snapshot, automation: current }), {
    'stacks.images.configure': async () => {
      current = { ...current, version: current.version + 1 };
      if (refuse) {
        refuse = false;
        throw hostError(409);
      }
      return current;
    },
  });
  render(<Extension context={stackContext} invoke={invoke} />);
  await screen.findByRole('button', { name: 'Save background policy' });
  await saveSchedule();
  expect(await screen.findByText(conflictNotice)).toBeVisible();
  await saveSchedule();
  await waitFor(() => expect(configureCalls(invoke)).toHaveLength(2));
  await screen.findByRole('button', { name: 'Save background policy' });
  expect(screen.queryByText(conflictNotice)).toBeNull();
});

it('never saves an invalid interval, even from an open confirmation', async () => {
  const invoke = mockHost(() => snapshot);
  render(<Extension context={stackContext} invoke={invoke} />);
  await userEvent.click(
    await screen.findByRole('button', { name: 'Save background policy' })
  );
  const interval = screen.getByLabelText('Interval in minutes');
  await userEvent.clear(interval);
  await userEvent.type(interval, '2');
  expect(
    screen.getByRole('button', { name: 'Save background policy' })
  ).toBeDisabled();
  const confirm = screen.getByRole('button', { name: 'Confirm policy' });
  expect(confirm).toBeDisabled();
  await userEvent.click(confirm);
  expect(configureCalls(invoke)).toHaveLength(0);
});

it.each([
  ['a Unicode space Go would trim to nothing', '\u0085'],
  ['an ideographic space', '\u3000'],
  ['a non-http scheme', 'ftp://hooks.example.com/abc'],
  ['text that is not a URL', 'hooks.example.com'],
])(
  'refuses %s before sending, so it never becomes a removal',
  async (_, input) => {
    const invoke = mockHost(() => ({
      ...snapshot,
      automation: { ...automation, notifyConfigured: true },
    }));
    render(<Extension context={stackContext} invoke={invoke} />);
    await userEvent.type(
      await screen.findByLabelText('Notification webhook'),
      input
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Enter an http or https URL'
    );
    expect(
      screen.getByRole('button', { name: 'Save background policy' })
    ).toBeDisabled();
    expect(configureCalls(invoke)).toHaveLength(0);
  }
);

it('sends a URL without surrounding Unicode spaces', async () => {
  const invoke = mockHost(() => snapshot);
  render(<Extension context={stackContext} invoke={invoke} />);
  await userEvent.type(
    await screen.findByLabelText('Notification webhook'),
    '\u0085https://hooks.example.com/abc\u00a0'
  );
  await saveSchedule();
  await waitFor(() =>
    expect(configureCalls(invoke)[0][1].automation.notifyWebhookUrl).toBe(
      'https://hooks.example.com/abc'
    )
  );
});

it('asks for the URL again when a save with a URL fails', async () => {
  const invoke = mockHost(() => snapshot, {
    'stacks.images.configure': () => Promise.reject(hostError(403)),
  });
  render(<Extension context={stackContext} invoke={invoke} />);
  await userEvent.type(
    await screen.findByLabelText('Notification webhook'),
    'https://hooks.example.com/abc'
  );
  await saveSchedule();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The webhook URL was not saved; enter it again.'
  );
  expect(screen.getByLabelText('Notification webhook')).toHaveDisplayValue('');
});

it('describes the webhook field with its help text and validation error', async () => {
  const invoke = mockHost(() => snapshot);
  render(<Extension context={stackContext} invoke={invoke} />);
  const field = await screen.findByLabelText('Notification webhook');
  expect(field).toHaveAccessibleDescription(/Webhook: not configured/);
  await userEvent.type(field, 'ftp://hooks.example.com');
  expect(field).toBeInvalid();
  expect(field).toHaveAccessibleDescription(/^Enter an http or https URL/);
});
