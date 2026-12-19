import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildAiSettingsDocPayload,
  buildBusinessProfilePatch,
  buildKnowledgeDocPayload,
  validateStoreBasics,
} from './storeProfile';
import { createStarterWorkspace } from '../data/workspaceTemplates';

test('store onboarding profile validation requires the merchant business details', () => {
  const ws = createStarterWorkspace({ businessId: 'biz_1', ownerId: 'uid_1' });
  const base = {
    ...ws.business,
    name: 'Atlas Store',
    ownerName: 'Rami Benali',
    email: 'owner@atlas.dz',
    phone: '+213 555 00 00 00',
    country: 'Algeria',
    wilaya: 'Sétif',
    city: 'Sétif',
    address: '12 Rue Didouche Mourad',
  };
  assert.deepEqual(validateStoreBasics(base), { ok: true, missing: [] });
  assert.equal(validateStoreBasics({ ...base, phone: '' }).ok, false);
  assert.ok(validateStoreBasics({ ...base, email: 'not-an-email' }).missing.includes('emailFormat'));
});

test('business profile patch keeps merchant-editable fields only and sanitizes unsafe logo URLs', () => {
  const ws = createStarterWorkspace({ businessId: 'biz_profile', ownerId: 'uid_profile' });
  const patch = buildBusinessProfilePatch({
    ...ws.business,
    name: '  Atlas Store  ',
    ownerName: 'Rami',
    email: 'owner@atlas.dz',
    phone: '+213555000000',
    country: 'Algeria',
    wilaya: 'Sétif',
    city: 'Sétif',
    address: '12 Rue Didouche',
    workingHours: '09:00-18:00',
    returnPolicy: '7 days',
    exchangePolicy: '14 days',
    logoUrl: 'javascript:alert(1)',
    uiMode: 'advanced',
  });
  assert.equal(patch.name, 'Atlas Store');
  assert.equal(patch.logoUrl, undefined, 'unsafe logo URL must be omitted');
  assert.equal('ownerId' in patch, false);
  assert.equal('isSuspended' in patch, false);
  assert.equal(patch.exchangePolicy, '14 days');
  assert.equal(patch.uiMode, 'advanced');
});

test('knowledge and AI settings payloads stay inside Firestore rules shapes', () => {
  const ws = createStarterWorkspace({ businessId: 'biz_docs', ownerId: 'uid_docs' });
  const knowledge = buildKnowledgeDocPayload({
    ...ws.knowledge,
    businessName: 'Atlas Store',
    contactPhone: '+213555000000',
    contactEmail: 'owner@atlas.dz',
    faqs: [
      { id: 'faq_1', question: 'Do you deliver?', answer: 'Yes, to all 58 wilayas.' },
      { id: 'faq_2', question: '', answer: 'ignored' },
    ],
  });
  assert.equal(knowledge.faqs.length, 1);
  assert.equal(knowledge.contactEmail, 'owner@atlas.dz');
  assert.deepEqual(knowledge.supportedLanguages, ['ar', 'fr', 'en']);

  const ai = buildAiSettingsDocPayload({
    ...ws.aiSettings,
    tone: 'friendly',
    maxResponseLength: 999999,
    dailyMessageLimit: -5,
    requireHumanApproval: true,
  });
  assert.equal(ai.maxResponseLength, 4000);
  assert.equal(ai.dailyMessageLimit, 1);
  assert.equal(ai.requireHumanApproval, true);
  assert.equal(ai.businessId, 'biz_docs');
});

test('Firestore rules allow every merchant-editable onboarding field', () => {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const draft = fs.readFileSync(path.resolve(process.cwd(), 'DRAFT_firestore.rules'), 'utf8');
  assert.equal(rules, draft, 'rules drafts must stay in sync');
  for (const field of [
    'logoUrl',
    'ownerName',
    'email',
    'phone',
    'country',
    'wilaya',
    'city',
    'address',
    'returnPolicy',
    'exchangePolicy',
  ]) {
    assert.ok(rules.includes(`'${field}'`), `business rules must allow ${field}`);
  }
  for (const field of [
    'contactPhone',
    'contactEmail',
    'supportedLanguages',
    'faqs',
    'welcomeMessage',
    'businessInstructions',
    'restrictedSubjects',
    'escalationRules',
    'autoDetectCustomerLanguage',
    'recommendProducts',
  ]) {
    assert.ok(rules.includes(`'${field}'`), `knowledge/AI rules must allow ${field}`);
  }
});
