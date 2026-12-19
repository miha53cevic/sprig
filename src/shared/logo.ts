// The logo's drawing, as src/icons/icon.svg (the app icon) has it: the app draws it from these, and
// test/logo.test.ts checks the icon files still say the same.

export const LOGO = {
  stem: 'M22 58V6',
  leaf: 'M22 38C22 24 32 16 48 16C48 30 38 38 22 38Z',
  /** The icon's rounded square */
  paper: '#fbf6ef',
  ink: '#23262e',
  accent: '#e6c63a',
  /** Places the 64-unit drawing in the icon's 1024 square */
  transform: 'translate(512 512) scale(9.6) translate(-35 -32)',
} as const;
