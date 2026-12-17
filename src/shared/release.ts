// Where sprig is published: its source (the About panel names it, as the AGPL asks of every copy)
// and the releases the app updates from. install.sh names the same repository and asset.

export const REPOSITORY = 'miha53cevic/sprig';
export const SOURCE_URL = `https://github.com/${REPOSITORY}`;
/** The macOS app, zipped, as .github/workflows/macos-app.yml attaches it to each release */
export const APP_ASSET = 'Sprig-darwin-arm64.zip';
export const INSTALL_COMMAND = `curl -fsSL https://raw.githubusercontent.com/${REPOSITORY}/main/install.sh | sh`;

/** A release's page on GitHub; null for anything but x.y.z, so no other address is ever built. */
export function releaseUrl(version: string): string | null {
  return /^\d+\.\d+\.\d+$/.test(version) ? `${SOURCE_URL}/releases/tag/v${version}` : null;
}

const MAX_NOTES = 20_000;

/** Release notes as release-please writes them, without the version heading and the commit links. */
export function cleanNotes(markdown: string): string {
  return markdown
    .slice(0, MAX_NOTES)
    .split(/\r?\n/)
    .filter((line) => !/^##? \[?v?\d+\.\d+\.\d+/.test(line))
    .join('\n')
    .replace(/\s*\(\[[0-9a-f]{7,40}\]\([^)\s]*\)\)/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
