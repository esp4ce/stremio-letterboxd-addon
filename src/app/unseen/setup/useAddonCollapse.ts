"use client";

import { useState } from "react";
import { isAddonCollapsed, readCollapsedAddons, saveCollapsedAddons, toggleCollapsedAddon, type CollapsePlatform } from "../../../lib/unseen-collapse";

/**
 * The addons the member folded down to one line in a platform's Addons tab, kept in the browser.
 * Read once when the tab mounts: the tab only shows addons once they are read, in the browser.
 */
export function useAddonCollapse(platform: CollapsePlatform) {
  const [collapsed, setCollapsed] = useState(() => readCollapsedAddons(platform));
  return {
    isCollapsed: (addon: { key: string; catalogCount: number }) => isAddonCollapsed(collapsed, addon),
    /** Folds or opens an addon; `inView` is every addon key of the list, to forget the others. */
    toggle: (key: string, inView: string[]) => {
      const next = toggleCollapsedAddon(collapsed, key, inView);
      setCollapsed(next);
      saveCollapsedAddons(platform, next);
    },
  };
}
