export type ThemeMode = 'midnight' | 'light' | 'minimal' | 'executive';

export const THEME_STORAGE_KEY = 'ktx-theme';
export const THEME_CHANGED_EVENT = 'ktx:theme-changed';

export interface ThemeOption {
  id: ThemeMode;
  label: string;
  shortLabel: string;
  description: string;
  canvasHex: string;
  /** Optional left-half hex for split/two-tone preview swatch */
  splitHex?: string;
  surfaceHex: string;
  accentHex: string;
  themeColor: string;
  isLightSurface: boolean;
}

export const THEME_OPTIONS: readonly ThemeOption[] = [
  {
    id: 'midnight',
    label: 'Midnight',
    shortLabel: 'Tối',
    description: 'Trực ca đêm, xanh navy sâu',
    canvasHex: '#090E1B',
    surfaceHex: '#121B30',
    accentHex: '#3B66F0',
    themeColor: '#090E1B',
    isLightSurface: false,
  },
  {
    id: 'light',
    label: 'Corporate Blue',
    shortLabel: 'Sáng',
    description: 'Trắng sáng toàn màn hình',
    canvasHex: '#F5F7FB',
    surfaceHex: '#FFFFFF',
    accentHex: '#2F5BEA',
    themeColor: '#F5F7FB',
    isLightSurface: true,
  },
  {
    id: 'executive',
    label: 'Emerald Pro',
    shortLabel: 'Hai tông',
    description: 'Sidebar xanh thông tối + nền sáng',
    canvasHex: '#EAEFED',
    splitHex: '#0E1F1C',
    surfaceHex: '#FFFFFF',
    accentHex: '#0D6E5C',
    themeColor: '#0E1F1C',
    isLightSurface: true,
  },
  {
    id: 'minimal', label: 'Minimal', shortLabel: 'Tối giản',
    description: 'Trắng và ghi, ưu tiên dữ liệu',
    canvasHex: '#f8f9fa', surfaceHex: '#ffffff', accentHex: '#374151',
    themeColor: '#f8f9fa', isLightSurface: true,
  },
] as const;

export function normalizeThemeValue(value: string | null | undefined): ThemeMode | null {
  if (value === 'midnight' || value === 'light' || value === 'minimal' || value === 'executive') return value;
  // Auto-migrate deprecated 'paper' selection to 'executive'
  if (value === 'paper') return 'executive';
  return null;
}

export function isValidTheme(value: string | null | undefined): value is ThemeMode {
  return value === 'midnight' || value === 'light' || value === 'minimal' || value === 'executive';
}

export function getThemeMeta(theme: ThemeMode): ThemeOption {
  return THEME_OPTIONS.find((item) => item.id === theme) ?? THEME_OPTIONS[0];
}

export function isLightSurfaceTheme(theme: ThemeMode): boolean {
  return theme === 'light' || theme === 'minimal' || theme === 'executive';
}

export function getCurrentTheme(): ThemeMode {
  if (typeof document === 'undefined') return 'midnight';
  const attr = normalizeThemeValue(document.documentElement.getAttribute('data-theme'));
  if (attr) return attr;
  try {
    const stored = normalizeThemeValue(window.localStorage.getItem(THEME_STORAGE_KEY));
    if (stored) return stored;
  } catch {
    // ignore storage errors
  }
  return 'midnight';
}

function updateMetaThemeColor(color: string) {
  if (typeof document === 'undefined') return;
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    document.head.appendChild(meta);
  }
  meta.content = color;
}

export function applyTheme(next: ThemeMode, followDevice = false): void {
  if (typeof document === 'undefined') return;
  const safeTheme: ThemeMode = normalizeThemeValue(next) ?? 'midnight';
  document.documentElement.setAttribute('data-theme', safeTheme);
  document.documentElement.dataset.follow = String(followDevice);
  updateMetaThemeColor(getThemeMeta(safeTheme).themeColor);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, followDevice ? 'auto' : safeTheme);
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent(THEME_CHANGED_EVENT, { detail: { theme: safeTheme } }));
}

export function subscribeThemeChange(callback: (theme: ThemeMode) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const handleLocal = () => {
    callback(getCurrentTheme());
  };

  const handleStorage = (event: StorageEvent) => {
    if (event.key !== THEME_STORAGE_KEY) return;
    const auto = event.newValue === 'auto';
    document.documentElement.dataset.follow = String(auto);
    const normalized = auto ? deviceTheme() : normalizeThemeValue(event.newValue);
    if (normalized) {
      document.documentElement.setAttribute('data-theme', normalized);
      updateMetaThemeColor(getThemeMeta(normalized).themeColor);
      callback(normalized);
    }
  };

  window.addEventListener(THEME_CHANGED_EVENT, handleLocal);
  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener(THEME_CHANGED_EVENT, handleLocal);
    window.removeEventListener('storage', handleStorage);
  };
}

export function deviceTheme(): ThemeMode {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'midnight' : 'executive';
}
