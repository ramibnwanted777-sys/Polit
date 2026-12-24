import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');

test('browser favicon asset uses the current MOZAIK brand logo and is referenced with cache busting', () => {
  const indexHtml = readFileSync(resolve(root, 'index.html'), 'utf8');
  const favicon = readFileSync(resolve(root, 'public/favicon.svg'), 'utf8');
  const logoComponent = readFileSync(resolve(root, 'src/components/Logo.tsx'), 'utf8');

  assert.match(
    indexHtml,
    /<link[^>]+rel="icon"[^>]+type="image\/svg\+xml"[^>]+href="\/favicon\.svg\?v=2"/,
    'index.html must link the SVG favicon with a cache-busting version'
  );
  assert.match(indexHtml, /<link[^>]+rel="shortcut icon"[^>]+href="\/favicon\.svg\?v=2"/);

  // Current brand icon from Logo.tsx: dark square, violet bubble (#7C3AED), white arrow.
  assert.match(logoComponent, /#7C3AED/i);
  assert.match(favicon, /#101828/i, 'favicon must keep the brand dark background');
  assert.match(favicon, /#7C3AED/i, 'favicon must use the current violet brand color');
  assert.doesNotMatch(favicon, /#2563EB/i, 'favicon must not keep the old blue color');
  assert.match(favicon, /<svg[\s\S]*viewBox="0 0 40 40"/);

  // If a production build exists, it must carry the same asset and link.
  const distIndex = resolve(root, 'dist/index.html');
  if (existsSync(distIndex)) {
    const builtHtml = readFileSync(distIndex, 'utf8');
    assert.match(builtHtml, /favicon\.svg\?v=2/, 'built index.html must reference the new favicon');
    const builtFavicon = readFileSync(resolve(root, 'dist/favicon.svg'), 'utf8');
    assert.equal(builtFavicon, favicon, 'built favicon must match the source asset');
  }
});
