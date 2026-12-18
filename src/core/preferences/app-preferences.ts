export type ColorMode = 'day' | 'night';
export type LibraryViewPreferences = { viewMode: 'list' | 'grid'; sortDirection: 'asc' | 'desc' };

const COLOR_MODE_KEY = 'biblioteca-de-monstros-color-mode';
const LIBRARY_VIEW_KEY_PREFIX = 'bmd.library-view.';

function storage(): Storage | undefined {
  try { return globalThis.localStorage; } catch { return undefined; }
}

export function readColorMode(): ColorMode {
  try { return storage()?.getItem(COLOR_MODE_KEY) === 'night' ? 'night' : 'day'; }
  catch { return 'day'; }
}

export function writeColorMode(mode: ColorMode): void {
  try { storage()?.setItem(COLOR_MODE_KEY, mode); } catch { /* preference remains active for this session */ }
}

export function readLibraryViewPreferences(libraryId: string): LibraryViewPreferences {
  try {
    const stored = storage()?.getItem(`${LIBRARY_VIEW_KEY_PREFIX}${libraryId}`);
    if (!stored) return { viewMode: 'list', sortDirection: 'asc' };
    const parsed = JSON.parse(stored) as Partial<LibraryViewPreferences>;
    return { viewMode: parsed.viewMode === 'grid' ? 'grid' : 'list', sortDirection: parsed.sortDirection === 'desc' ? 'desc' : 'asc' };
  } catch {
    return { viewMode: 'list', sortDirection: 'asc' };
  }
}

export function writeLibraryViewPreferences(libraryId: string, preferences: LibraryViewPreferences): void {
  try { storage()?.setItem(`${LIBRARY_VIEW_KEY_PREFIX}${libraryId}`, JSON.stringify(preferences)); }
  catch { /* preference remains active for this session */ }
}
