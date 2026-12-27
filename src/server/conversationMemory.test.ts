import test from 'node:test';
import assert from 'node:assert/strict';
import type { DeliveryArea, Message, Product } from '../shared/types';
import {
  buildConversationMemoryPrompt,
  deriveConversationMemory,
  getConversationMemory,
  saveConversationMemory,
} from './conversationMemory';
import { resetInMemoryServerStoreForTest } from './firestoreRest';

const products: Product[] = [
  {
    id: 'prod_doll_atl10',
    businessId: 'biz_1',
    name: 'دمية',
    description: 'دمية قطنية',
    sku: 'ATL-10',
    category: 'ألعاب',
    price: 450,
    stockQuantity: 50,
    available: true,
    sizes: ['صغير', 'كبير'],
    colors: ['أحمر', 'أزرق'],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'prod_car_atl20',
    businessId: 'biz_1',
    name: 'سيارة لعبة',
    description: 'سيارة',
    sku: 'ATL-20',
    category: 'ألعاب',
    price: 1200,
    stockQuantity: 10,
    available: true,
    sizes: [],
    colors: ['أبيض'],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

const deliveryAreas: DeliveryArea[] = [
  { id: 'dz_19', name: 'سطيف', fee: 400, estimatedDays: '1-2' },
  { id: 'dz_16', name: 'الجزائر', fee: 500, estimatedDays: '1-2' },
];

function customerMessages(texts: string[]): Pick<Message, 'senderType' | 'text'>[] {
  return texts.map((text) => ({ senderType: 'customer' as const, text }));
}

test('conversation memory matches product, extracts order fields and prices the draft from the catalog', () => {
  const step1 = deriveConversationMemory({
    businessId: 'biz_1',
    conversationId: 'conv_msg_biz_1_psid1',
    messages: customerMessages(['مرحبا هل لديكم منتج دمية؟']),
    products,
    deliveryAreas,
  });
  assert.equal(step1.memory.selectedProductId, 'prod_doll_atl10');
  assert.equal(step1.memory.selectedProductName, 'دمية');
  assert.equal(step1.memory.orderDraft, undefined);

  const step2 = deriveConversationMemory({
    businessId: 'biz_1',
    conversationId: 'conv_msg_biz_1_psid1',
    previous: step1.memory,
    messages: customerMessages([
      'مرحبا هل لديكم منتج دمية؟',
      'نحب 10 حبات، اسمي أحمد، رقم هاتفي 0550000000، سطيف.',
    ]),
    products,
    deliveryAreas,
  });
  const mem = step2.memory;
  assert.equal(mem.selectedProductId, 'prod_doll_atl10');
  assert.equal(mem.quantity, 10);
  assert.equal(mem.customerName, 'أحمد');
  assert.equal(mem.phone, '0550000000');
  assert.equal(mem.wilaya, 'سطيف');
  assert.ok(mem.orderDraft);
  assert.equal(mem.orderDraft?.productId, 'prod_doll_atl10');
  assert.equal(mem.orderDraft?.unitPrice, 450);
  assert.equal(mem.orderDraft?.subtotal, 4500);
  assert.equal(mem.orderDraft?.deliveryFee, 400);
  assert.equal(mem.orderDraft?.total, 4900);
  assert.equal(mem.orderDraft?.readyForApproval, true);
  assert.deepEqual(mem.orderDraft?.missingFields, []);
});

test('customer correction "بدلهم خليهم 5" updates the same draft quantity and records the correction', () => {
  const first = deriveConversationMemory({
    businessId: 'biz_1',
    conversationId: 'conv_corr',
    messages: customerMessages(['نحب 10 حبات من دمية، اسمي أحمد، رقم هاتفي 0550000000، سطيف']),
    products,
    deliveryAreas,
  });
  const corrected = deriveConversationMemory({
    businessId: 'biz_1',
    conversationId: 'conv_corr',
    previous: first.memory,
    messages: customerMessages([
      'نحب 10 حبات من دمية، اسمي أحمد، رقم هاتفي 0550000000، سطيف',
      'بدلهم خليهم 5',
    ]),
    products,
    deliveryAreas,
  });
  assert.equal(corrected.memory.quantity, 5);
  assert.equal(corrected.memory.orderDraft?.quantity, 5);
  assert.equal(corrected.memory.orderDraft?.subtotal, 2250);
  assert.equal(corrected.memory.orderDraft?.total, 2650);
  assert.ok(
    corrected.memory.corrections.some((c) => c.field === 'quantity' && c.previous === '10' && c.next === '5')
  );
  // Asking for the same field again must not appear in the AI memory prompt as unknown.
  const prompt = buildConversationMemoryPrompt(corrected.memory);
  assert.match(prompt, /NEVER ask again/i);
  assert.match(prompt, /0550000000/);
  assert.match(prompt, /quantity: 5/);
});

test('changing the product replaces the draft product and logs a correction', () => {
  const first = deriveConversationMemory({
    businessId: 'biz_1',
    conversationId: 'conv_switch',
    messages: customerMessages(['نحب 2 من دمية، اسمي سارة، هاتفي 0661234567، الجزائر']),
    products,
    deliveryAreas,
  });
  assert.equal(first.memory.selectedProductId, 'prod_doll_atl10');
  assert.equal(first.memory.orderDraft?.total, 2 * 450 + 500);

  const switched = deriveConversationMemory({
    businessId: 'biz_1',
    conversationId: 'conv_switch',
    previous: first.memory,
    messages: customerMessages([
      'نحب 2 من دمية، اسمي سارة، هاتفي 0661234567، الجزائر',
      'بدلي المنتج سيارة لعبة',
    ]),
    products,
    deliveryAreas,
  });
  assert.equal(switched.memory.selectedProductId, 'prod_car_atl20');
  assert.equal(switched.memory.orderDraft?.productId, 'prod_car_atl20');
  assert.equal(switched.memory.orderDraft?.unitPrice, 1200);
  assert.ok(switched.memory.corrections.some((c) => c.field === 'product'));
});

test('missing required fields are reported honestly instead of invented', () => {
  const result = deriveConversationMemory({
    businessId: 'biz_1',
    conversationId: 'conv_missing',
    messages: customerMessages(['نحب زوج من دمية']),
    products,
    deliveryAreas,
  });
  assert.equal(result.memory.quantity, 2);
  assert.equal(result.memory.orderDraft?.readyForApproval, false);
  assert.deepEqual(result.memory.orderDraft?.missingFields, ['name', 'phone', 'wilaya']);
  assert.equal(result.memory.phone, undefined);
});

test('conversation memory persists per conversation and never leaks across stores', async () => {
  resetInMemoryServerStoreForTest();
  const derived = deriveConversationMemory({
    businessId: 'biz_persist_1',
    conversationId: 'conv_persist_1',
    messages: customerMessages(['نحب 3 من دمية، اسمي ليلى، هاتفي 0770112233، سطيف']),
    products,
    deliveryAreas,
  });
  await saveConversationMemory(derived.memory);
  const loaded = await getConversationMemory('biz_persist_1', 'conv_persist_1');
  assert.ok(loaded);
  assert.equal(loaded?.customerName, 'ليلى');
  assert.equal(loaded?.orderDraft?.quantity, 3);
  assert.equal(loaded?.orderDraft?.total, 3 * 450 + 400);
  // A different store cannot read this conversation memory.
  assert.equal(await getConversationMemory('biz_other', 'conv_persist_1'), undefined);
});

test('conversation memory creates an order draft on order confirmation wording and tells the customer the owner will confirm', () => {
  const step1 = deriveConversationMemory({
    businessId: 'biz_1',
    conversationId: 'conv_confirm_1',
    messages: customerMessages([
      'هل لديكم منتج دمية؟ اريد 9 حبات، اسمي رامي، رقم الهاتف 0796528020، سطيف.',
    ]),
    products,
    deliveryAreas,
  });
  assert.equal(step1.memory.selectedProductId, 'prod_doll_atl10');
  // All details are present, so the draft must exist even with auto-confirm off.
  assert.ok(step1.memory.orderDraft, 'A complete product + details message must create a draft');
  assert.equal(step1.memory.orderDraft?.readyForApproval, true);

  const confirmed = deriveConversationMemory({
    businessId: 'biz_1',
    conversationId: 'conv_confirm_1',
    previous: step1.memory,
    messages: customerMessages([
      'هل لديكم منتج دمية؟ اريد 9 حبات، اسمي رامي، رقم الهاتف 0796528020، سطيف.',
      'نعم و اكد طلبيتي',
    ]),
    products,
    deliveryAreas,
  });
  assert.ok(confirmed.memory.orderDraft, 'Confirm wording must create the order draft');
  assert.equal(confirmed.memory.orderDraft?.productId, 'prod_doll_atl10');
  assert.equal(confirmed.memory.orderDraft?.quantity, 9);
  const prompt = buildConversationMemoryPrompt(confirmed.memory);
  assert.match(prompt, /NEVER ask again/i);
  assert.match(prompt, /only ONE missing detail/i);
  assert.match(prompt, /Algerian Darija/i);
});

test('details-only conversation creates a draft when the AI asks for the name and the customer replies with a name alone', () => {
  const step = deriveConversationMemory({
    businessId: 'biz_1',
    conversationId: 'conv_details_only',
    messages: [
      { senderType: 'customer', text: 'دمية' },
      { senderType: 'ai', text: 'شسمك؟' },
      { senderType: 'customer', text: 'أحمد' },
      { senderType: 'customer', text: '2 حبات' },
      { senderType: 'customer', text: '0551234567' },
      { senderType: 'customer', text: 'سطيف' },
    ],
    products,
    deliveryAreas,
  });
  assert.equal(step.memory.selectedProductId, 'prod_doll_atl10');
  assert.equal(step.memory.customerName, 'أحمد');
  assert.equal(step.memory.quantity, 2);
  assert.equal(step.memory.quantityProvided, true);
  assert.equal(step.memory.phone, '0551234567');
  assert.equal(step.memory.wilaya, 'سطيف');
  assert.ok(step.memory.orderDraft);
  assert.equal(step.memory.orderDraft?.readyForApproval, true);
  assert.equal(step.memory.orderDraft?.total, 2 * 450 + 400);
});

test('extracts the name from "اسمي هو رامي" and from "اسم رامي رقم الهاتف"', () => {
  const withHuwa = deriveConversationMemory({
    businessId: 'biz_1',
    conversationId: 'conv_name_huwa',
    messages: customerMessages(['ظف لها اسمي هو رامي']),
    products,
    deliveryAreas,
  });
  assert.equal(withHuwa.memory.customerName, 'رامي');
  const withIsm = deriveConversationMemory({
    businessId: 'biz_1',
    conversationId: 'conv_name_ism',
    messages: customerMessages(['نحب 9 دمية اسم رامي رقم الهاتف 0796528020 سطيف']),
    products,
    deliveryAreas,
  });
  assert.equal(withIsm.memory.customerName, 'رامي');
  assert.equal(withIsm.memory.orderDraft?.readyForApproval, true);
});

test('a product without quantity or customer details does not create a draft yet and records the reason', () => {
  const step = deriveConversationMemory({
    businessId: 'biz_1',
    conversationId: 'conv_product_only',
    messages: customerMessages(['شحال سعر دمية؟']),
    products,
    deliveryAreas,
  });
  assert.equal(step.memory.selectedProductId, 'prod_doll_atl10');
  assert.equal(step.memory.orderDraft, undefined);
  assert.equal(step.draftSkipReason, 'no_order_intent');
});
