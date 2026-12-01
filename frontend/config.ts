import type { FontFamily } from './fonts';
import type { Language } from './i18n';
export type { FontFamily } from './fonts';
export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type PingLayout = 'below' | 'above' | 'inline';
export const refreshIntervals = [100, 250, 500] as const;
export type RefreshMs = typeof refreshIntervals[number];
export interface Settings {
  language: Language;
  enabled: boolean;
  showFps: boolean;
  hidden: boolean;
  updateMs: RefreshMs;
  color: string;
  fontSize: number;
  fontFamily: FontFamily;
  fontWeight: number;
  opacity: number;
  letterSpacing: number;
  backgroundEnabled: boolean;
  backgroundColor: string;
  backgroundOpacity: number;
  radius: number;
  paddingX: number;
  paddingY: number;
  shadow: boolean;
  highContrast: boolean;
  corner: Corner;
  offsetX: number;
  offsetY: number;
  showUnit: boolean;
  pingEnabled: boolean;
  pingLayout: PingLayout;
  pingColor: string;
  pingFontSize: number;
  pingFontFamily: FontFamily;
  pingFontWeight: number;
  pingOpacity: number;
  pingShowUnit: boolean;
  pingShowLabel: boolean;
  pingGap: number;
}

export const defaults: Readonly<Settings> = {
  language: 'en', enabled: false, showFps: true, hidden: false, updateMs: 100,
  color: '#ffffff', fontSize: 22, fontFamily: 'Consolas', fontWeight: 600,
  opacity: 1, letterSpacing: 0, backgroundEnabled: false,
  backgroundColor: '#000000', backgroundOpacity: 0.55, radius: 5,
  paddingX: 8, paddingY: 5, shadow: true, highContrast: false,
  corner: 'top-left', offsetX: 24, offsetY: 24, showUnit: true,
  pingEnabled: false, pingLayout: 'below', pingColor: '#a9d8ff', pingFontSize: 18,
  pingFontFamily: 'Consolas', pingFontWeight: 600, pingOpacity: 1,
  pingShowUnit: true, pingShowLabel: false, pingGap: 4,
};

const numeric: Partial<Record<keyof Settings, [number, number]>> = {
  fontSize: [12, 64], fontWeight: [400, 800], opacity: [0.15, 1],
  letterSpacing: [-1, 5], backgroundOpacity: [0, 1], radius: [0, 24],
  paddingX: [0, 24], paddingY: [0, 20], offsetX: [0, 300], offsetY: [0, 300],
  pingFontSize: [12, 64], pingFontWeight: [400, 800], pingOpacity: [0.15, 1], pingGap: [0, 32],
};
const fontFamilies: readonly FontFamily[] = ['Segoe UI', 'Consolas', 'Arial', 'Cascadia Mono', 'JetBrains Mono', 'Roboto Mono', 'Roboto Condensed', 'Tektur'];
export function normalize(value: unknown): Settings {
  const s = { ...defaults };
  if (!value || typeof value !== 'object') return s;
  const input = value as Record<string, unknown>;
  for (const key of Object.keys(defaults) as (keyof Settings)[]) {
    const current = input[key];
    if (typeof defaults[key] === 'boolean' && typeof current === 'boolean') Object.assign(s, { [key]: current });
    const limits = numeric[key];
    if (limits && typeof current === 'number' && Number.isFinite(current)) Object.assign(s, { [key]: Math.max(limits[0], Math.min(limits[1], current)) });
  }
  for (const key of ['color', 'backgroundColor', 'pingColor'] as const) {
    if (typeof input[key] === 'string' && /^#[0-9a-f]{6}$/i.test(input[key])) s[key] = input[key];
  }
  for (const key of ['fontFamily', 'pingFontFamily'] as const) {
    if (fontFamilies.includes(input[key] as FontFamily)) s[key] = input[key] as FontFamily;
  }
  if (input.language === 'en' || input.language === 'ru') s.language = input.language;
  if (['below', 'above', 'inline'].includes(String(input.pingLayout))) s.pingLayout = input.pingLayout as PingLayout;
  if (['top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(String(input.corner))) s.corner = input.corner as Corner;
  // Older versions only offered one- and two-second updates. Move these saved
  // values to the responsive default without changing any appearance settings.
  if (refreshIntervals.includes(input.updateMs as RefreshMs)) s.updateMs = input.updateMs as RefreshMs;
  return s;
}

const presetBase: Partial<Settings> = {
  color: defaults.color, fontSize: defaults.fontSize, fontFamily: defaults.fontFamily,
  fontWeight: defaults.fontWeight, opacity: defaults.opacity, letterSpacing: defaults.letterSpacing,
  backgroundEnabled: false, backgroundColor: defaults.backgroundColor, backgroundOpacity: defaults.backgroundOpacity,
  radius: defaults.radius, paddingX: defaults.paddingX, paddingY: defaults.paddingY, shadow: true, highContrast: false, showUnit: true,
};
export const presets: { name: 'Minimal' | 'Classic' | 'Compact' | 'Readable'; description: string; settings: Partial<Settings> }[] = [
  { name: 'Minimal', description: 'Only numbers, no background', settings: { ...presetBase, showUnit: false, fontSize: 22 } },
  { name: 'Classic', description: 'Steam green', settings: { ...presetBase, color: '#7fff79', fontFamily: 'Arial', fontSize: 18 } },
  { name: 'Compact', description: 'Small text with a background', settings: { ...presetBase, fontSize: 16, backgroundEnabled: true, backgroundOpacity: 0.7, paddingX: 8, paddingY: 5 } },
  { name: 'Readable', description: 'Large text with a contrasting background', settings: { ...presetBase, fontSize: 32, backgroundEnabled: true, backgroundOpacity: 0.85, paddingX: 14, paddingY: 8 } },
];

export function appearance(s: Settings): Record<string, string> {
  const hex = s.backgroundColor;
  const rgb = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16)).join(',');
  return {
    color: s.highContrast ? '#ffffff' : s.color,
    fontSize: `${s.fontSize}px`, fontFamily: `"${s.fontFamily}", monospace`,
    fontWeight: String(s.fontWeight), opacity: String(s.opacity), letterSpacing: `${s.letterSpacing}px`,
    background: s.highContrast ? '#000000' : s.backgroundEnabled ? `rgba(${rgb},${s.backgroundOpacity})` : 'transparent',
    borderRadius: `${s.radius}px`, padding: `${s.paddingY}px ${s.paddingX}px`,
    textShadow: s.shadow ? '0 1px 2px #000' : 'none',
    fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', lineHeight: '1.2',
  };
}

export function pingAppearance(s: Settings): Record<string, string> {
  return appearance({ ...s, color: s.pingColor, fontFamily: s.pingFontFamily, fontSize: s.pingFontSize,
    fontWeight: s.pingFontWeight, opacity: s.pingOpacity });
}
