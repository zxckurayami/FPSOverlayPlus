/** HUD font choices. Bundled faces are loaded only when selected. */
export const fontFamilies = [
  'Segoe UI', 'Consolas', 'Arial', 'Cascadia Mono',
  'JetBrains Mono', 'Roboto Mono', 'Roboto Condensed', 'Tektur',
] as const;

export type FontFamily = typeof fontFamilies[number];

export interface FontChoice {
  readonly value: FontFamily;
  readonly label: string;
  readonly bundled?: true;
  readonly asset?: string;
  /** Real variable font axis bounds for FontFaceDescriptors.weight. */
  readonly weightRange?: string;
}

export const fontChoices: readonly FontChoice[] = [
  { value: 'Segoe UI', label: 'Segoe UI' },
  { value: 'Consolas', label: 'Consolas' },
  { value: 'Arial', label: 'Arial' },
  { value: 'Cascadia Mono', label: 'Cascadia Mono' },
  { value: 'JetBrains Mono', label: 'JetBrains Mono', bundled: true, asset: 'assets/fonts/jetbrains-mono.woff2', weightRange: '400 800' },
  { value: 'Roboto Mono', label: 'Roboto Mono', bundled: true, asset: 'assets/fonts/roboto-mono.woff2', weightRange: '400 700' },
  { value: 'Roboto Condensed', label: 'Roboto Condensed', bundled: true, asset: 'assets/fonts/roboto-condensed.woff2', weightRange: '400 800' },
  { value: 'Tektur', label: 'Tektur', bundled: true, asset: 'assets/fonts/tektur.woff2', weightRange: '400 800' },
];

export function isFontFamily(value: unknown): value is FontFamily {
  return typeof value === 'string' && fontFamilies.includes(value as FontFamily);
}
