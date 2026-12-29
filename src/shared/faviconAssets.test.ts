import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');

test('browser favicon and PWA icons use the OrderPilot AI navy/blue brand and are referenced with cache busting', () => {
  const indexHtml = readFileSync(resolve(root, 'index.html'), 'utf8');
  const favicon = readFileSync(resolve(root, 'public/favicon.svg'), 'utf8');
  const logoComponent = readFileSync(resolve(root, 'src/components/Logo.tsx'), 'utf8');

  assert.match(
    indexHtml,
    /<link[^>]+rel="icon"[^>]+type="image\/svg\+xml"[^>]+href="\/favicon\.svg\?v=3"/,
    'index.html must link the SVG favicon with a cache-busting version'
  );
  assert.match(indexHtml, /<link[^>]+rel="shortcut icon"[^>]+href="\/favicon\.svg\?v=3"/);
  assert.match(indexHtml, /<link[^>]+rel="manifest"[^>]+href="\/manifest\.webmanifest"/);
  assert.match(indexHtml, /<link[^>]+rel="apple-touch-icon"[^>]+sizes="180x180"[^>]+href="\/apple-touch-icon\.png\?v=3"/);

  // Brand: navy #121A2D, accent blue #214FD8, no violet/purple.
  assert.match(logoComponent, /#121A2D/i);
  assert.match(logoComponent, /#214FD8/i);
  assert.doesNotMatch(logoComponent, /#7C3AED/i);
  assert.match(favicon, /#121A2D/i, 'favicon must use the navy brand background');
  assert.doesNotMatch(favicon, /#7C3AED/i, 'favicon must not keep the old violet color');
  assert.match(favicon, /<svg[\s\S]*viewBox="0 0 64 64"/);
  for (const icon of [
    'public/icons/icon-192.png',
    'public/icons/icon-512.png',
    'public/icons/maskable-512.png',
    'public/apple-touch-icon.png',
    'public/logo-email.png',
    'public/logo.svg',
    'public/logo-white.svg',
  ]) {
    assert.ok(existsSync(resolve(root, icon)), `${icon} must exist`);
  }
  const manifest = JSON.parse(readFileSync(resolve(root, 'public/manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.theme_color, '#121A2D');
  assert.ok(manifest.icons.some((i: { sizes: string }) => i.sizes === '512x512'));

  // If a production build exists, it must carry the same asset and link.
  const distIndex = resolve(root, 'dist/index.html');
  if (existsSync(distIndex)) {
    const builtHtml = readFileSync(distIndex, 'utf8');
    assert.match(builtHtml, /favicon\.svg\?v=3/, 'built index.html must reference the new favicon');
    const builtFavicon = readFileSync(resolve(root, 'dist/favicon.svg'), 'utf8');
    assert.equal(builtFavicon, favicon, 'built favicon must match the source asset');
  }
});
