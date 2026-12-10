import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDemoWorkspace } from '../data/demoSeed';
import {
  applySmartAutoPilot,
  buildAiTestScenarios,
  buildCategoryPreset,
  computeSetupChecklist,
  extractOrderDraftFromConversation,
  generateDailyAssistantItems,
  generateSampleCatalogCsv,
  parseProductImportText,
} from './autopilot';

describe('OrderPilot Smart Auto-Pilot Logic', () => {
  it('generates category presets without inventing fake prices, stock, or delivery fees', () => {
    const elec = buildCategoryPreset('Electronics', 'en');
    assert.equal(elec.categoryId, 'Electronics');
    assert.ok(elec.suggestedCategories.length >= 3);
    assert.equal(elec.enableSpecs, true);
    assert.ok(elec.editableFaqTemplates.every((f) => !/\$\d+|\d+\s*DZD/.test(f.answer)));

    const clothing = buildCategoryPreset('Clothing & Accessories', 'ar');
    assert.equal(clothing.enableSizes, true);
  });

  it('runs Smart Auto-Pilot safely and NEVER enables autoReply automatically', () => {
    const ws = createDemoWorkspace();
    ws.aiSettings.autoReply = false;
    ws.business.workingHours = '';
    ws.automations = [];

    const result = applySmartAutoPilot(ws, 'ar');
    assert.equal(result.workspace.aiSettings.autoReply, false);
    assert.equal(result.workspace.aiSettings.requireHumanApproval, true);
    assert.ok(result.workspace.business.workingHours.length > 0);
    assert.ok(result.workspace.automations.length >= 3);
    assert.ok(result.workspace.business.autoPilotConfiguredAt);
    assert.ok(result.configuredActions.length >= 4);
  });

  it('computes setup checklist strictly from real state without fake connected statuses', () => {
    const ws = createDemoWorkspace();
    // In demo seed, no real API key or live Meta channel is connected
    const checklist = computeSetupChecklist(ws, 'en');
    const providerItem = checklist.items.find((i) => i.id === 'aiProviderConnected');
    const channelItem = checklist.items.find((i) => i.id === 'channelConnected');
    assert.equal(providerItem?.done, false);
    assert.equal(channelItem?.done, false);
    assert.ok(checklist.percentage > 0 && checklist.percentage < 100);
  });

  it('generates daily business assistant recommendations from real state', () => {
    const ws = createDemoWorkspace();
    const items = generateDailyAssistantItems(ws, 'en');
    assert.ok(items.some((i) => i.id === 'pending_orders'));
    assert.ok(items.some((i) => i.id === 'low_stock'));
    assert.ok(items.some((i) => i.id === 'inbox_attention'));
  });

  it('parses CSV catalog import, detects duplicates, and flags missing prices without inventing values', () => {
    const ws = createDemoWorkspace();
    const csv = [
      'Name,SKU,Category,Price,Sale Price,Stock,Sizes,Colors,Description',
      'New Leather Bag,BAG-99,Accessories,6200,5500,12,Standard,Black,Soft bag',
      'Duplicate Jacket,ATL-JKT-01,Winter,8500,,5,L,Black,Duplicate SKU test',
      'Missing Price Item,NOPRICE-1,Winter,,,4,M,Gray,Should fail price validation',
    ].join('\n');

    const parsed = parseProductImportText(csv, ws.products);
    assert.equal(parsed.rows.length, 3);
    assert.equal(parsed.validCount, 1);
    assert.equal(parsed.duplicateCount, 1);
    assert.equal(parsed.errorCount, 1);
    assert.equal(parsed.rows[2].price, null);

    const sample = generateSampleCatalogCsv();
    const sampleParsed = parseProductImportText(sample, []);
    assert.equal(sampleParsed.validCount, 2);
  });

  it('extracts order draft details and identifies missing fields from chat', () => {
    const ws = createDemoWorkspace();
    const conv = ws.conversations[0]; // Yacine ordering Atlas Jacket in Algiers with 0551234567
    const draft = extractOrderDraftFromConversation(conv, ws.products, ws.business.deliveryAreas, 'ar');
    assert.equal(draft.matchedProduct?.id, 'prod_jacket_atlas');
    assert.equal(draft.phone, '0551234567');
    assert.equal(draft.matchedArea?.id, 'dz_16');
    assert.equal(draft.subtotal, 7200);
    assert.equal(draft.deliveryFee, 400);
    assert.equal(draft.total, 7600);
  });

  it('builds all 6 required AI employee test scenarios', () => {
    const ws = createDemoWorkspace();
    const scenarios = buildAiTestScenarios(ws.products, 'en');
    assert.equal(scenarios.length, 6);
    assert.deepEqual(
      scenarios.map((s) => s.id),
      ['price', 'availability', 'order', 'delivery', 'missing_info', 'complaint']
    );
  });

  it('marks AI readiness done when activated without requiring store owners to enter API keys', () => {
    const ws = createDemoWorkspace();
    ws.academyProgress.aiActivated = true;
    const checklist = computeSetupChecklist(ws, 'en');
    const aiItem = checklist.items.find((i) => i.id === 'aiProviderConnected');
    assert.equal(aiItem?.done, true);
    assert.equal(aiItem?.targetSection, 'ai_employee');
    assert.ok(!aiItem?.label.toLowerCase().includes('api key'));
  });
});

