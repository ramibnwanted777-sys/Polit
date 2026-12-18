import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createStarterWorkspace, type WorkspaceState } from '../data/workspaceTemplates';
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

function createAutopilotTestWorkspace(): WorkspaceState {
  const ws = createStarterWorkspace({
    businessId: 'test_store_1',
    ownerId: 'owner_test_1',
    ownerEmail: 'owner@test.dz',
    businessName: 'Test Store',
    category: 'Clothing & Accessories',
    language: 'ar',
  });
  const now = new Date().toISOString();
  ws.business.workingHours = '09:00 - 20:00';
  ws.business.deliveryAreas = [
    { id: 'dz_16', name: 'الجزائر العاصمة (Alger)', fee: 400, estimatedDays: '1-2 days' },
  ];
  ws.products = [
    {
      id: 'prod_jacket_atlas',
      businessId: 'test_store_1',
      name: 'Atlas Winter Jacket',
      description: 'Warm winter jacket',
      sku: 'ATL-JKT-01',
      category: 'Winter',
      price: 8500,
      salePrice: 7200,
      stockQuantity: 4,
      available: true,
      sizes: ['M', 'L', 'XL'],
      colors: ['Black'],
      createdAt: now,
      updatedAt: now,
    },
  ];
  ws.orders = [
    {
      id: 'ord_test_1',
      businessId: 'test_store_1',
      orderCode: 'OP-1001',
      customerName: 'Yacine',
      phone: '0551234567',
      address: 'Bab Ezzouar',
      wilaya: 'الجزائر العاصمة',
      channel: 'messenger',
      items: [
        {
          productId: 'prod_jacket_atlas',
          productName: 'Atlas Winter Jacket',
          sku: 'ATL-JKT-01',
          quantity: 1,
          unitPrice: 7200,
        },
      ],
      subtotal: 7200,
      deliveryFee: 400,
      total: 7600,
      status: 'ready_for_approval',
      aiExtracted: true,
      createdAt: now,
      updatedAt: now,
    },
  ];
  ws.conversations = [
    {
      id: 'conv_test_1',
      businessId: 'test_store_1',
      customerId: 'cust_test_1',
      customerName: 'Yacine',
      customerPhone: '0551234567',
      channel: 'messenger',
      status: 'open',
      priority: 'normal',
      aiPaused: false,
      unreadCount: 1,
      lastMessage: 'بغيت Atlas Winter Jacket توصيل للجزائر العاصمة رقمي 0551234567',
      tags: [],
      messages: [
        {
          id: 'msg_1',
          businessId: 'test_store_1',
          conversationId: 'conv_test_1',
          senderType: 'customer',
          text: 'بغيت Atlas Winter Jacket توصيل للجزائر العاصمة رقمي 0551234567',
          deliveryStatus: 'delivered',
          createdAt: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    },
  ];
  return ws;
}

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
    const ws = createAutopilotTestWorkspace();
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
    const ws = createAutopilotTestWorkspace();
    const checklist = computeSetupChecklist(ws, 'en');
    const providerItem = checklist.items.find((i) => i.id === 'aiProviderConnected');
    const channelItem = checklist.items.find((i) => i.id === 'channelConnected');
    assert.equal(providerItem?.done, false);
    assert.equal(channelItem?.done, false);
    assert.ok(checklist.percentage > 0 && checklist.percentage < 100);
  });

  it('generates daily business assistant recommendations from real state', () => {
    const ws = createAutopilotTestWorkspace();
    const items = generateDailyAssistantItems(ws, 'en');
    assert.ok(items.some((i) => i.id === 'pending_orders'));
    assert.ok(items.some((i) => i.id === 'low_stock'));
    assert.ok(items.some((i) => i.id === 'inbox_attention'));
  });

  it('parses CSV catalog import, detects duplicates, and flags missing prices without inventing values', () => {
    const ws = createAutopilotTestWorkspace();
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
    const ws = createAutopilotTestWorkspace();
    const conv = ws.conversations[0];
    const draft = extractOrderDraftFromConversation(conv, ws.products, ws.business.deliveryAreas, 'ar');
    assert.equal(draft.matchedProduct?.id, 'prod_jacket_atlas');
    assert.equal(draft.phone, '0551234567');
    assert.equal(draft.matchedArea?.id, 'dz_16');
    assert.equal(draft.subtotal, 7200);
    assert.equal(draft.deliveryFee, 400);
    assert.equal(draft.total, 7600);
  });

  it('builds all 6 required AI employee test scenarios', () => {
    const ws = createAutopilotTestWorkspace();
    const scenarios = buildAiTestScenarios(ws.products, 'en');
    assert.equal(scenarios.length, 6);
    assert.deepEqual(
      scenarios.map((s) => s.id),
      ['price', 'availability', 'order', 'delivery', 'missing_info', 'complaint']
    );
  });

  it('marks AI readiness done when activated without requiring store owners to enter API keys', () => {
    const ws = createAutopilotTestWorkspace();
    ws.academyProgress.aiActivated = true;
    const checklist = computeSetupChecklist(ws, 'en');
    const aiItem = checklist.items.find((i) => i.id === 'aiProviderConnected');
    assert.equal(aiItem?.done, true);
    assert.equal(aiItem?.targetSection, 'ai_employee');
    assert.ok(!aiItem?.label.toLowerCase().includes('api key'));
  });
});
