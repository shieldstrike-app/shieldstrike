import type { BackButtonListenerEvent } from '@capacitor/app';
import type { PluginListenerHandle } from '@capacitor/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearBackOverlays,
  getOpenBackOverlayCount,
  handleAndroidBackButton,
  pushBackOverlay,
  registerAndroidBackHandler,
  type AndroidBackAppAdapter,
} from './android-back';

function createMockAppAdapter() {
  let listener: ((event: BackButtonListenerEvent) => void) | null = null;
  const remove = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const minimizeApp = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);

  const adapter: AndroidBackAppAdapter = {
    addListener: vi.fn(async (_eventName, cb) => {
      listener = cb;
      const handle: PluginListenerHandle = { remove };
      return handle;
    }),
    minimizeApp,
  };

  return {
    adapter,
    remove,
    minimizeApp,
    triggerBack: (canGoBack: boolean) => listener?.({ canGoBack }),
  };
}

describe('android hardware Back handler', () => {
  afterEach(() => {
    clearBackOverlays();
  });

  it('dismisses open overlays in LIFO order before navigating history or minimizing', async () => {
    const events: string[] = [];
    const popFirst = pushBackOverlay(() => {
      events.push('first');
    });
    pushBackOverlay(() => {
      events.push('second');
    });

    const onNavigateBack = vi.fn();
    const { adapter, minimizeApp } = createMockAppAdapter();

    expect(getOpenBackOverlayCount()).toBe(2);

    const action1 = await handleAndroidBackButton(
      { canGoBack: true },
      { onNavigateBack, appPlugin: adapter },
    );
    expect(action1).toBe('overlay-closed');
    expect(events).toEqual(['second']);
    expect(onNavigateBack).not.toHaveBeenCalled();
    expect(minimizeApp).not.toHaveBeenCalled();

    popFirst();
    expect(getOpenBackOverlayCount()).toBe(0);
  });

  it('navigates route history second when no overlays are open', async () => {
    const onNavigateBack = vi.fn();
    const { adapter, minimizeApp } = createMockAppAdapter();

    const action = await handleAndroidBackButton(
      { canGoBack: true },
      { onNavigateBack, appPlugin: adapter },
    );

    expect(action).toBe('navigated-back');
    expect(onNavigateBack).toHaveBeenCalledTimes(1);
    expect(minimizeApp).not.toHaveBeenCalled();
  });

  it('minimizes the app cleanly when at root with no open overlays', async () => {
    const onNavigateBack = vi.fn();
    const { adapter, minimizeApp } = createMockAppAdapter();

    const action = await handleAndroidBackButton(
      { canGoBack: false },
      { canGoBack: () => false, onNavigateBack, appPlugin: adapter },
    );

    expect(action).toBe('minimized');
    expect(onNavigateBack).not.toHaveBeenCalled();
    expect(minimizeApp).toHaveBeenCalledTimes(1);
  });

  it('removes native listener even when disposed before addListener resolves', async () => {
    let resolveHandle: ((handle: PluginListenerHandle) => void) | undefined;
    const remove = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const adapter: AndroidBackAppAdapter = {
      addListener: vi.fn(
        () =>
          new Promise<PluginListenerHandle>((resolve) => {
            resolveHandle = resolve;
          }),
      ),
      minimizeApp: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    };

    const cleanup = registerAndroidBackHandler({ enabled: true, appPlugin: adapter });
    cleanup();
    resolveHandle?.({ remove });

    await Promise.resolve();
    expect(remove).toHaveBeenCalledTimes(1);
  });
});
