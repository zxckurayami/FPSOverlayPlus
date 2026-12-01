import { afterPatch, beforePatch, findModuleExport } from 'millennium';

type MenuArguments = [
  children: unknown,
  element?: EventTarget,
  clientX?: number,
  clientY?: number,
  options?: unknown,
];

interface ContextMenuManager {
  CreateContextMenuInstance(...args: MenuArguments): unknown;
}

interface ContextMenuLookup {
  GetContextMenuManagerFromWindow(element: unknown): unknown;
  GetContextMenuManager(window: unknown): unknown;
}

interface InstalledPatch {
  hasUnpatched: boolean;
  unpatch(): void;
}

const ownRow = '.MillenniumPlugins_PluginField[data-plugin-name="com.fps-overlay-plus"]';
const menuButton = 'button[data-icon-name="KaratDown"], [role="button"][data-icon-name="KaratDown"]';

function isManager(value: unknown): value is ContextMenuManager {
  return value !== null && typeof value === 'object'
    && typeof (value as ContextMenuManager).CreateContextMenuInstance === 'function';
}

function isLookup(value: unknown): value is ContextMenuLookup {
  return value !== null && typeof value === 'object'
    && typeof (value as ContextMenuLookup).GetContextMenuManagerFromWindow === 'function'
    && typeof (value as ContextMenuLookup).GetContextMenuManager === 'function';
}

function keepOwnMenuAnchor(args: MenuArguments): void {
  // A supplied position belongs to the caller and must remain unchanged.
  if (args[2] !== undefined || args[3] !== undefined) return;

  // Steam's popup can live in another window, so avoid instanceof Element.
  const element = args[1] as Element | undefined;
  if (typeof element?.matches !== 'function' || typeof element.closest !== 'function'
    || typeof element.getBoundingClientRect !== 'function') return;
  if (!element.matches(menuButton) || !element.closest(ownRow) || !element.isConnected) return;

  const valid = (rect: DOMRect): boolean => Number.isFinite(rect.left) && Number.isFinite(rect.top)
    && Number.isFinite(rect.right) && Number.isFinite(rect.bottom) && rect.width > 0 && rect.height > 0;
  const snapshot = element.getBoundingClientRect();
  if (!valid(snapshot)) return;

  // Keep the full rectangle: Steam uses its bottom edge to open below the
  // button, and its top/left edges when it flips the menu at a window boundary.
  // A point position changes that native placement and can cover the button.
  // Millennium can replace the original button when it refreshes row metrics.
  const document = element.ownerDocument;
  const anchor = document.createElement('span');
  anchor.dir = element.matches(':dir(rtl)') ? 'rtl' : 'ltr';
  anchor.getBoundingClientRect = () => {
    const current = document.querySelector(ownRow)?.querySelector(menuButton);
    const rect = current?.isConnected ? current.getBoundingClientRect() : snapshot;
    return valid(rect) ? rect : snapshot;
  };
  // Use a real element because Steam also calls getComputedStyle on the anchor.
  // It stays outside the DOM and lives only as long as the menu instance.
  args[1] = anchor;
}

/** Keep Millennium's own menu beside this plugin's three-dot button. */
export function installContextMenuAnchorFix(): () => void {
  const patches: InstalledPatch[] = [];
  const managers = new WeakSet<ContextMenuManager>();
  let disposed = false;

  const patchManager = (candidate: unknown): void => {
    if (disposed || !isManager(candidate) || managers.has(candidate)) return;
    try {
      const patch = beforePatch(candidate, 'CreateContextMenuInstance', keepOwnMenuAnchor);
      managers.add(candidate);
      patches.push(patch);
    } catch {
      // A future Steam version can expose a read-only manager; leave it intact.
    }
  };

  try {
    const lookup: unknown = findModuleExport(isLookup);
    if (isLookup(lookup)) {
      patches.push(afterPatch(lookup, 'GetContextMenuManagerFromWindow', (_args, manager) => {
        // showContextMenu calls CreateContextMenuInstance on this return value
        // immediately, so this also covers managers created after plugin load.
        patchManager(manager);
        return manager;
      }));
    }
  } catch {
    // Only this compatibility fix is optional; the normal menu remains usable.
  }

  return () => {
    if (disposed) return;
    disposed = true;
    for (let index = patches.length - 1; index >= 0; index--) {
      const patch = patches[index];
      if (!patch.hasUnpatched) {
        try { patch.unpatch(); } catch { /* Another plugin may have removed it. */ }
      }
    }
    patches.length = 0;
  };
}
