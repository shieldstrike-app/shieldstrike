import { App, type BackButtonListenerEvent } from '@capacitor/app';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';

export type BackOverlayDismissHandler = () => boolean | void | Promise<boolean | void>;

export type AndroidBackAction =
  | 'overlay-closed'
  | 'navigated-back'
  | 'root-handled'
  | 'minimized';

export interface AndroidBackAppAdapter {
  addListener(
    eventName: 'backButton',
    listenerFunc: (event: BackButtonListenerEvent) => void,
  ): Promise<PluginListenerHandle>;
  minimizeApp(): Promise<void>;
}

export interface AndroidBackHandlerOptions {
  /**
   * Optional custom overlay dismissal hook checked before the shared LIFO overlay stack.
   * Return `true` if a modal, drawer, or bottom sheet was closed.
   */
  closeTopOverlay?: () => boolean | Promise<boolean>;
  /**
   * Determines whether route history can step back when no overlays are open.
   * Defaults to Capacitor's `event.canGoBack` flag (or `window.history.length > 1`).
   */
  canGoBack?: (event: BackButtonListenerEvent) => boolean;
  /**
   * Navigates one step back in route history. Defaults to `window.history.back()`.
   */
  onNavigateBack?: () => void | Promise<void>;
  /**
   * Optional root-level interceptor (e.g., unsaved draft confirmation).
   * Return `true` to consume the back press without minimizing the app.
   */
  onAtRoot?: () => boolean | Promise<boolean>;
  /**
   * Override whether native listener registration should run.
   * Defaults to true only on native Android builds (`Capacitor.getPlatform() === 'android'`).
   */
  enabled?: boolean;
  /**
   * Injectable adapter for `@capacitor/app` (primarily for unit tests).
   */
  appPlugin?: AndroidBackAppAdapter;
}

interface OverlayEntry {
  readonly id: number;
  readonly dismiss: BackOverlayDismissHandler;
}

let nextOverlayId = 1;
const overlayStack: OverlayEntry[] = [];

/**
 * Registers an open modal, dialog, or bottom sheet on the LIFO Android Back stack.
 * Returns a cleanup callback that MUST be called when the overlay closes or unmounts.
 */
export function pushBackOverlay(dismiss: BackOverlayDismissHandler): () => void {
  const entry: OverlayEntry = {
    id: nextOverlayId++,
    dismiss,
  };
  overlayStack.push(entry);

  let removed = false;
  return () => {
    if (removed) {
      return;
    }
    removed = true;
    const index = overlayStack.findIndex((item) => item.id === entry.id);
    if (index !== -1) {
      overlayStack.splice(index, 1);
    }
  };
}

export function getOpenBackOverlayCount(): number {
  return overlayStack.length;
}

export function clearBackOverlays(): void {
  overlayStack.length = 0;
}

function defaultCanGoBack(event: BackButtonListenerEvent): boolean {
  if (event.canGoBack) {
    return true;
  }
  return typeof window !== 'undefined' && window.history.length > 1;
}

function defaultNavigateBack(): void {
  if (typeof window !== 'undefined') {
    window.history.back();
  }
}

/**
 * Deterministic Android hardware Back button dispatcher (WIE `capacitor-mobile` INVARIANT):
 * 1. Dismiss the top-most open modal/sheet/drawer (LIFO).
 * 2. Step back through route history if available.
 * 3. At root, allow an optional root handler or cleanly minimize the app to background.
 */
export async function handleAndroidBackButton(
  event: BackButtonListenerEvent,
  options: AndroidBackHandlerOptions = {},
): Promise<AndroidBackAction> {
  if (options.closeTopOverlay) {
    const handledByCustomOverlay = await options.closeTopOverlay();
    if (handledByCustomOverlay) {
      return 'overlay-closed';
    }
  }

  while (overlayStack.length > 0) {
    const topOverlay = overlayStack.pop();
    if (!topOverlay) {
      break;
    }
    const result = await topOverlay.dismiss();
    if (result !== false) {
      return 'overlay-closed';
    }
  }

  const canGoBack = options.canGoBack ? options.canGoBack(event) : defaultCanGoBack(event);
  if (canGoBack) {
    const navigateBack = options.onNavigateBack ?? defaultNavigateBack;
    await navigateBack();
    return 'navigated-back';
  }

  if (options.onAtRoot) {
    const handledAtRoot = await options.onAtRoot();
    if (handledAtRoot) {
      return 'root-handled';
    }
  }

  const appPlugin = options.appPlugin ?? App;
  await appPlugin.minimizeApp();
  return 'minimized';
}

/**
 * Subscribes to `@capacitor/app` hardware `backButton` events on Android and returns a
 * leak-safe cleanup function (handles unmount before async listener resolution).
 */
export function registerAndroidBackHandler(options: AndroidBackHandlerOptions = {}): () => void {
  const shouldEnable =
    options.enabled ??
    (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android');

  if (!shouldEnable) {
    return () => {};
  }

  const appPlugin = options.appPlugin ?? App;
  let disposed = false;
  let listenerHandle: PluginListenerHandle | null = null;

  void appPlugin
    .addListener('backButton', (event) => {
      void handleAndroidBackButton(event, options);
    })
    .then((handle) => {
      if (disposed) {
        void handle.remove();
        return;
      }
      listenerHandle = handle;
    })
    .catch(() => {
      // No-op when native App plugin bridge is unavailable.
    });

  return () => {
    disposed = true;
    if (listenerHandle) {
      const handleToRemove = listenerHandle;
      listenerHandle = null;
      void handleToRemove.remove();
    }
  };
}
