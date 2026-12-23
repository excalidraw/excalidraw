import { STORAGE_KEYS } from "../app_constants";

// in-memory state (this tab's current state) versions. Currently just
// timestamps of the last time the state was saved to browser storage.
const LOCAL_STATE_VERSIONS = {
  [STORAGE_KEYS.VERSION_DATA_STATE]: -1,
  [STORAGE_KEYS.VERSION_FILES]: -1,
};

type BrowserStateTypes = keyof typeof LOCAL_STATE_VERSIONS;

export const isBrowserStorageStateNewer = (type: BrowserStateTypes) => {
  const storageTimestamp = JSON.parse(localStorage.getItem(type) || "-1");
  return storageTimestamp > LOCAL_STATE_VERSIONS[type];
};

/** Call once the stored state is loaded into this tab. */
export const markBrowserStateAsLoaded = (type: BrowserStateTypes) => {
  try {
    LOCAL_STATE_VERSIONS[type] = JSON.parse(localStorage.getItem(type) || "-1");
  } catch (error) {
    console.error("error while reading browser state version", error);
  }
};

// whether this tab checked for changes from other tabs since it was last left
let isTabSynced = true;

export const setIsTabSynced = (isSynced: boolean) => {
  isTabSynced = isSynced;
};

/**
 * Whether another tab saved a newer scene that this one has yet to load, so
 * that saving would replace it with an older one.
 *
 * The tab in use is never stale: a window that isn't can still save (e.g. when
 * scrolled), and mustn't keep the one the user draws in from saving.
 */
export const isTabStale = () =>
  isBrowserStorageStateNewer(STORAGE_KEYS.VERSION_DATA_STATE) &&
  !(isTabSynced && document.hasFocus());

export const updateBrowserStateVersion = (type: BrowserStateTypes) => {
  const timestamp = Date.now();
  try {
    localStorage.setItem(type, JSON.stringify(timestamp));
    LOCAL_STATE_VERSIONS[type] = timestamp;
  } catch (error) {
    console.error("error while updating browser state verison", error);
  }
};

export const resetBrowserStateVersions = () => {
  try {
    for (const key of Object.keys(
      LOCAL_STATE_VERSIONS,
    ) as BrowserStateTypes[]) {
      const timestamp = -1;
      localStorage.setItem(key, JSON.stringify(timestamp));
      LOCAL_STATE_VERSIONS[key] = timestamp;
    }
  } catch (error) {
    console.error("error while resetting browser state verison", error);
  }
};
