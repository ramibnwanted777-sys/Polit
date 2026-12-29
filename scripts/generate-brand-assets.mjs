import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';

const root = resolve(import.meta.dirname, '..');
const pub = resolve(root, 'public');
const icons = resolve(pub, 'icons');
mkdirSync(icons, { recursive: true });

const MARK_BODY = (color) => `<g fill="none" stroke="${color}" stroke-width="13" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="34" cy="40" r="22"/>
    <circle cx="78" cy="40" r="22"/>
    <path d="M78 62 V 86"/>
  </g>
  <g fill="${color}">
    <path d="M95 29 L66 40.5 L77 45 Z"/>
    <path d="M95 29 L78 47 L82 57.5 Z"/>
  </g>`;

const markSvg = (color) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 132 96" width="132" height="96" fill="none">\n  ${MARK_BODY(color)}\n</svg>\n`;

const fullSvg = (mark, word, ai) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 104" width="500" height="104" fill="none">
  <g transform="translate(2 10) scale(0.86)">${MARK_BODY(mark)}</g>
  <text x="140" y="66" fill="${word}" font-family="'Plus Jakarta Sans','Segoe UI',Arial,sans-serif" font-weight="800" font-size="46" letter-spacing="-1.2">Orderpilot<tspan fill="${ai}" dx="8">AI</tspan></text>
</svg>
`;

const stackedSvg = (mark, word, ai) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 208" width="320" height="208" fill="none">
  <g transform="translate(61 8) scale(1.5)">${MARK_BODY(mark)}</g>
  <text x="160" y="192" text-anchor="middle" fill="${word}" font-family="'Plus Jakarta Sans','Segoe UI',Arial,sans-serif" font-weight="800" font-size="38" letter-spacing="-1">Orderpilot<tspan fill="${ai}" dx="6">AI</tspan></text>
</svg>
`;

const faviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" fill="none">
  <rect width="64" height="64" rx="14" fill="#121A2D"/>
  <g transform="translate(8 15) scale(0.365)">${MARK_BODY('#FFFFFF')}</g>
</svg>
`;

const iconTileSvg = (size, padding) => {
  const markW = size - padding * 2;
  const scale = markW / 132;
  const h = 96 * scale;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" fill="none">
  <rect width="${size}" height="${size}" rx="${Math.round(size * 0.22)}" fill="#121A2D"/>
  <g transform="translate(${(size - markW) / 2} ${(size - h) / 2}) scale(${scale})">${MARK_BODY('#FFFFFF')}</g>
</svg>`;
};

writeFileSync(resolve(pub, 'logo-mark.svg'), markSvg('#121A2D'));
writeFileSync(resolve(pub, 'logo-mark-white.svg'), markSvg('#FFFFFF'));
writeFileSync(resolve(pub, 'logo.svg'), fullSvg('#121A2D', '#121A2D', '#214FD8'));
writeFileSync(resolve(pub, 'logo-white.svg'), fullSvg('#FFFFFF', '#FFFFFF', '#8FB0FF'));
writeFileSync(resolve(pub, 'logo-stacked.svg'), stackedSvg('#121A2D', '#121A2D', '#214FD8'));
writeFileSync(resolve(pub, 'logo-stacked-white.svg'), stackedSvg('#FFFFFF', '#FFFFFF', '#8FB0FF'));
writeFileSync(resolve(pub, 'favicon.svg'), faviconSvg);

const png = async (svg, size, out) => {
  await sharp(Buffer.from(svg)).resize(size, size).png().toFile(out);
};

await png(iconTileSvg(192, 36), 192, resolve(icons, 'icon-192.png'));
await png(iconTileSvg(512, 96), 512, resolve(icons, 'icon-512.png'));
await png(iconTileSvg(512, 128), 512, resolve(icons, 'maskable-512.png'));
await png(iconTileSvg(180, 36), 180, resolve(pub, 'apple-touch-icon.png'));
await png(faviconSvg, 32, resolve(pub, 'favicon-32.png'));
await png(faviconSvg, 48, resolve(pub, 'favicon-48.png'));

// Raster email logos (PNG renders in every email client, including Outlook).
const emailLogo = fullSvg('#121A2D', '#121A2D', '#214FD8').replace('width="500" height="104"', 'width="600" height="125"');
await sharp(Buffer.from(emailLogo), { density: 144 })
  .resize(600, 125)
  .png()
  .flatten({ background: '#FFFFFF' })
  .toFile(resolve(pub, 'logo-email.png'));
const emailLogoWhite = fullSvg('#FFFFFF', '#FFFFFF', '#8FB0FF').replace('width="500" height="104"', 'width="600" height="125"');
await sharp(Buffer.from(emailLogoWhite), { density: 144 })
  .resize(600, 125)
  .png()
  .flatten({ background: '#121A2D' })
  .toFile(resolve(pub, 'logo-email-white.png'));

writeFileSync(
  resolve(pub, 'manifest.webmanifest'),
  JSON.stringify(
    {
      name: 'OrderPilot AI',
      short_name: 'OrderPilot',
      description: 'OrderPilot AI — AI employee for customer chats, orders and stock.',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      background_color: '#FFFFFF',
      theme_color: '#121A2D',
      lang: 'ar',
      dir: 'rtl',
      icons: [
        { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    },
    null,
    2
  ) + '\n'
);

console.log('Brand assets generated.');
