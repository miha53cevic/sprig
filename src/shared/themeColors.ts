// A theme's workbench colors, as VS Code takes them, and the CSS properties the page reads them from
// (tokens.css). Shared by the server's first paint, the viewer and the app's pages, so no Shiki here.

/**
 * The chrome's tokens a theme paints, and the VS Code key each is read from. tokens.css reads each as
 * `--<token>-src`, its own mix where that's unset.
 */
const CHROME_KEYS = {
  bg: 'sideBar.background',
  raised: 'editorWidget.background',
  'selected-bg': 'list.activeSelectionBackground',
  'hover-bg': 'list.hoverBackground',
  shadow: 'widget.shadow',
  line: 'panel.border',
  muted: 'descriptionForeground',
  focus: 'focusBorder',
  danger: 'editorError.foreground',
  risk: 'editorWarning.foreground',
  mod: 'gitDecoration.modifiedResourceForeground',
} as const;

export type ChromeToken = keyof typeof CHROME_KEYS;

/** The theme's colors for the chrome as `#rrggbbaa`; null where it sets none, or one lens can't use (`themeChromeColors`). */
export type ChromeColors = Record<ChromeToken, string | null>;

/** Each CSS property and its value; null: the property is unset and tokens.css's mix rules. */
export function chromeColorProperties(chrome: ChromeColors | null): [string, string | null][] {
  return (Object.keys(CHROME_KEYS) as ChromeToken[]).map((token) => [`--${token}-src`, chrome?.[token] ?? null]);
}
