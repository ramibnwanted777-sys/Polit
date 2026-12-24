import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getChannelAvailability,
  isChannelConnectEnabled,
  isChannelUnderDevelopment,
  UNDER_DEVELOPMENT_LABEL,
} from './channelAvailability';

test('Messenger is active and connectable', () => {
  assert.equal(getChannelAvailability('messenger').status, 'active');
  assert.equal(isChannelConnectEnabled('messenger'), true);
  assert.equal(isChannelUnderDevelopment('messenger'), false);
});

test('Instagram and WhatsApp are under development and cannot be connected', () => {
  for (const channel of ['instagram', 'whatsapp'] as const) {
    assert.equal(getChannelAvailability(channel).status, 'under_development');
    assert.equal(isChannelConnectEnabled(channel), false);
    assert.equal(isChannelUnderDevelopment(channel), true);
  }
});

test('under development label is translated in Arabic, French and English', () => {
  assert.equal(UNDER_DEVELOPMENT_LABEL.ar, 'قيد التطوير');
  assert.equal(UNDER_DEVELOPMENT_LABEL.fr, 'En cours de développement');
  assert.equal(UNDER_DEVELOPMENT_LABEL.en, 'Under Development');
});
