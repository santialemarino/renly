// Renly brand colors used by metadata / asset code (the web manifest, the theme-color meta, and the
// Open Graph image). These mirror the --brand* tokens in packages/ui/src/styles/index.css — the same
// values baked into the static app/icon.svg and the generated app-icon PNGs (favicon.ico, apple-icon,
// icons/*). They live here as literals because none of those consumers can read a CSS variable (a JSON
// manifest, a meta string, a static SVG file, a server-rendered image). If the brand colour ever changes,
// update the tokens, this file AND regenerate the image assets so they stay in sync.

export const BRAND_BLUE = '#1e40af'; // --brand: the wordmark + primary brand color.
export const BRAND_BLUE_GRADIENT_FROM = '#1d4ed8'; // --brand-interactive: icon/OG tile gradient start.
export const BRAND_BLUE_GRADIENT_TO = '#1e3a8a'; // --brand-hover: icon/OG tile gradient end.
export const BRAND_SURFACE = '#ffffff'; // App surface — manifest background + OG canvas.
