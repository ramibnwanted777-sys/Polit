import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractSvgBlockFromText,
  moveSvgLayer,
  parseSvgLayers,
  restyleSvgLayerColors,
  serializeSvgLayers,
  STARTER_SVG_TEMPLATES,
  toggleSvgLayerVisibility,
  updateSvgLayerText,
} from './svgLayers';
import {
  formatGeminiClientError,
  isAllowedFreeChatModel,
  normalizeChatHistory,
} from './geminiChat';

test('parseSvgLayers parses all starter template <g> layers and <text> elements', () => {
  const template = STARTER_SVG_TEMPLATES[0];
  const parsed = parseSvgLayers(template.svg);
  assert.equal(parsed.layers.length, 4);
  assert.equal(parsed.layers[0].id, 'layer_background');
  assert.equal(parsed.layers[3].texts.length, 3);
  assert.equal(parsed.layers[3].texts[0].content, 'تشكيلة الموسم الجديد');
});

test('toggleSvgLayerVisibility toggles display="none" cleanly', () => {
  const parsed = parseSvgLayers(STARTER_SVG_TEMPLATES[0].svg);
  const hidden = toggleSvgLayerVisibility(parsed.layers, 'layer_badge');
  assert.equal(hidden[2].visible, false);
  assert.match(hidden[2].rawOuterXml, /display="none"/);

  const restored = toggleSvgLayerVisibility(hidden, 'layer_badge');
  assert.equal(restored[2].visible, true);
  assert.doesNotMatch(restored[2].rawOuterXml, /display="none"/);
});

test('moveSvgLayer reorders layers without losing nodes', () => {
  const parsed = parseSvgLayers(STARTER_SVG_TEMPLATES[1].svg);
  const movedUp = moveSvgLayer(parsed.layers, 'layer_offer_text', 'up');
  assert.deepEqual(
    movedUp.map((l) => l.id),
    ['layer_base', 'layer_offer_text', 'layer_ring']
  );
  const movedDown = moveSvgLayer(movedUp, 'layer_base', 'down');
  assert.deepEqual(
    movedDown.map((l) => l.id),
    ['layer_offer_text', 'layer_base', 'layer_ring']
  );
});

test('updateSvgLayerText escapes XML characters and updates serialized SVG', () => {
  const parsed = parseSvgLayers(STARTER_SVG_TEMPLATES[1].svg);
  const updated = updateSvgLayerText(parsed.layers, 'layer_offer_text', 1, '-50% & Free <Gift>');
  assert.equal(updated[2].texts[1].content, '-50% & Free <Gift>');
  const out = serializeSvgLayers({ ...parsed, layers: updated });
  assert.match(out, /-50% &amp; Free &lt;Gift&gt;/);
});

test('restyleSvgLayerColors updates primary fill and stroke cleanly', () => {
  const parsed = parseSvgLayers(STARTER_SVG_TEMPLATES[1].svg);
  const restyled = restyleSvgLayerColors(parsed.layers, 'layer_base', { fill: '#16A36A' });
  assert.equal(restyled[0].primaryFill, '#16A36A');
  assert.match(restyled[0].rawOuterXml, /fill="#16A36A"/);
});

test('extractSvgBlockFromText strips script tags and event handlers', () => {
  const raw = '```svg\n<svg viewBox="0 0 100 100" onload="alert(1)"><script>alert(2)</script><g id="g1"><rect width="50" height="50" fill="#000"/></g></svg>\n```';
  const extracted = extractSvgBlockFromText(raw);
  assert.ok(extracted);
  assert.doesNotMatch(extracted, /<script/i);
  assert.doesNotMatch(extracted, /onload=/i);
  assert.match(extracted, /<g id="g1">/);
});

test('Gemini chat helpers enforce free-only models and normalize history', () => {
  assert.equal(isAllowedFreeChatModel('gemini-4-hydrogen'), true);
  assert.equal(isAllowedFreeChatModel('gemini-3.5-flash-lite'), true);
  assert.equal(isAllowedFreeChatModel('gemini-4-carbon'), false);
  assert.equal(isAllowedFreeChatModel('gemini-4-neon'), false);
  assert.equal(isAllowedFreeChatModel('gemini-1.5-flash'), false);

  const hist = normalizeChatHistory([
    { role: 'user', text: '  مرحبا ' },
    { role: 'model', text: 'أهلاً بك' },
    { role: 'user', text: '   ' },
  ]);
  assert.equal(hist.length, 2);
  assert.equal(hist[0].text, 'مرحبا');

  const arErr = formatGeminiClientError(429, 'RESOURCE_EXHAUSTED', 'ar');
  assert.match(arErr, /429/);
});
