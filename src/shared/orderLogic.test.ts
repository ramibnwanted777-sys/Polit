import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateAndComputeOrder,
  calculateRevenueBreakdown,
  canTransitionOrderStatus,
  isDuplicateIdempotencyKey,
  canAutoConfirmOrder,
  isValidAlgerianPhone,
  hasExplicitOrderConfirmation,
} from './orderLogic';
import type { Order, Product } from './types';

const sampleProducts: Product[] = [
  {
    id: 'prod_1',
    businessId: 'biz_1',
    name: 'Jacket Atlas',
    description: 'Winter jacket',
    sku: 'JKT-01',
    category: 'Clothing',
    price: 8500,
    salePrice: 7200,
    stockQuantity: 10,
    available: true,
    sizes: ['M', 'L'],
    colors: ['Black'],
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  },
  {
    id: 'prod_2',
    businessId: 'biz_1',
    name: 'Sneakers Pro',
    description: 'Running shoes',
    sku: 'SNK-02',
    category: 'Shoes',
    price: 6000,
    stockQuantity: 0,
    available: false,
    sizes: ['42'],
    colors: ['White'],
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  },
];

test('validateAndComputeOrder uses real salePrice and delivery fee', () => {
  const result = validateAndComputeOrder(
    [{ productId: 'prod_1', quantity: 2 }],
    sampleProducts,
    600
  );
  assert.equal(result.valid, true);
  assert.equal(result.subtotal, 14400);
  assert.equal(result.total, 15000);
});

test('validateAndComputeOrder rejects out-of-stock or unavailable products', () => {
  const result = validateAndComputeOrder(
    [{ productId: 'prod_2', quantity: 1 }],
    sampleProducts,
    500
  );
  assert.equal(result.valid, false);
  assert.ok(result.errors.length >= 1);
});

test('calculateRevenueBreakdown never counts unapproved drafts as confirmed revenue', () => {
  const orders: Order[] = [
    {
      id: 'o1',
      businessId: 'biz_1',
      orderCode: 'OP-1001',
      customerName: 'Amine',
      phone: '0550112233',
      address: 'Alger',
      wilaya: '16 - Alger',
      channel: 'instagram',
      items: [],
      subtotal: 7200,
      deliveryFee: 500,
      total: 7700,
      status: 'ready_for_approval',
      aiExtracted: true,
      createdAt: '2026-12-10T00:00:00Z',
      updatedAt: '2026-12-10T00:00:00Z',
    },
    {
      id: 'o2',
      businessId: 'biz_1',
      orderCode: 'OP-1002',
      customerName: 'Salima',
      phone: '0660445566',
      address: 'Oran',
      wilaya: '31 - Oran',
      channel: 'whatsapp',
      items: [],
      subtotal: 10000,
      deliveryFee: 600,
      total: 10600,
      status: 'approved',
      aiExtracted: true,
      createdAt: '2026-12-10T00:00:00Z',
      updatedAt: '2026-12-10T00:00:00Z',
    },
  ];
  const breakdown = calculateRevenueBreakdown(orders);
  assert.equal(breakdown.confirmedRevenue, 10600);
  assert.equal(breakdown.estimatedRevenue, 7700);
  assert.equal(breakdown.awaitingApprovalCount, 1);
  assert.equal(breakdown.approvedCount, 1);
});

test('canTransitionOrderStatus enforces manual owner approval before delivery submission', () => {
  const skip = canTransitionOrderStatus('ready_for_approval', 'submitted_to_delivery', true);
  assert.equal(skip.allowed, false);

  const nonHuman = canTransitionOrderStatus('ready_for_approval', 'approved', false);
  assert.equal(nonHuman.allowed, false);

  const valid = canTransitionOrderStatus('ready_for_approval', 'approved', true);
  assert.equal(valid.allowed, true);
});

test('isDuplicateIdempotencyKey prevents duplicate webhook processing', () => {
  const keys = new Set(['wh_msg_123']);
  assert.equal(isDuplicateIdempotencyKey(keys, 'wh_msg_123'), true);
  assert.equal(isDuplicateIdempotencyKey(keys, 'wh_msg_124'), false);
});

test('isValidAlgerianPhone accepts valid Algerian mobile numbers', () => {
  assert.equal(isValidAlgerianPhone('0550112233'), true);
  assert.equal(isValidAlgerianPhone('0796528020'), true);
  assert.equal(isValidAlgerianPhone('123'), false);
  assert.equal(isValidAlgerianPhone('0999999999'), false);
});

test('canAutoConfirmOrder is off by default', () => {
  const draft = {
    readyForApproval: true,
    productId: 'prod_1',
    productName: 'Jacket',
    customerName: 'Amine',
    phone: '0550112233',
    wilaya: 'Alger',
    quantity: 2,
    total: 15000,
    deliveryFee: 500,
  } as any;
  assert.equal(canAutoConfirmOrder({ draft, customerConfirmed: true }), false);
});

test('canAutoConfirmOrder requires every condition', () => {
  const draft = {
    readyForApproval: true,
    productId: 'prod_1',
    productName: 'Jacket',
    customerName: 'Amine',
    phone: '0550112233',
    wilaya: 'Alger',
    quantity: 2,
    total: 15000,
    deliveryFee: 500,
  } as any;
  const settings = { autoConfirmOrders: true, autoConfirmMaxQuantity: 5, autoConfirmMaxTotal: 20000 };
  const product = { id: 'prod_1', available: true, stockQuantity: 10 };

  assert.equal(
    canAutoConfirmOrder({ settings, draft, product, deliveryAreas: [{ name: 'Alger', fee: 500 }], customerConfirmed: true }),
    true
  );
  // missing confirmation
  assert.equal(
    canAutoConfirmOrder({ settings, draft, product, deliveryAreas: [{ name: 'Alger', fee: 500 }], customerConfirmed: false }),
    false
  );
  // insufficient stock
  assert.equal(
    canAutoConfirmOrder({ settings, draft, product: { ...product, stockQuantity: 1 }, deliveryAreas: [{ name: 'Alger', fee: 500 }], customerConfirmed: true }),
    false
  );
  // quantity over max
  assert.equal(
    canAutoConfirmOrder({ settings, draft: { ...draft, quantity: 9 }, product, deliveryAreas: [{ name: 'Alger', fee: 500 }], customerConfirmed: true }),
    false
  );
  // total over max
  assert.equal(
    canAutoConfirmOrder({ settings, draft: { ...draft, total: 25000 }, product, deliveryAreas: [{ name: 'Alger', fee: 500 }], customerConfirmed: true }),
    false
  );
  // delivery fee not configured
  assert.equal(
    canAutoConfirmOrder({ settings, draft, product, deliveryAreas: [{ name: 'Oran', fee: 500 }], customerConfirmed: true }),
    false
  );
  // invalid phone
  assert.equal(
    canAutoConfirmOrder({ settings, draft: { ...draft, phone: '123' }, product, deliveryAreas: [{ name: 'Alger', fee: 500 }], customerConfirmed: true }),
    false
  );
});

test('hasExplicitOrderConfirmation rejects unsafe phrases', () => {
  const unsafe = [
    'لا اكد الطلب',
    'غير موافق',
    'هل يمكنني التأكيد لاحقا؟',
    'no, not ok',
    'facebook',
  ];
  for (const phrase of unsafe) {
    assert.equal(hasExplicitOrderConfirmation(phrase), false, phrase);
  }
  // clear confirmations still pass
  assert.equal(hasExplicitOrderConfirmation('نعم'), true);
  assert.equal(hasExplicitOrderConfirmation('أكد'), true);
  assert.equal(hasExplicitOrderConfirmation('confirm'), true);
  assert.equal(hasExplicitOrderConfirmation('نعم و اكد طلبيتي'), true);
});

test('hasExplicitOrderConfirmation understands Algerian Darija confirmations but not refusals', () => {
  for (const phrase of ['هيه اكدلي الطلبية', 'واه اكدها', 'صح كونفيرمي', 'ih akedli']) {
    assert.equal(hasExplicitOrderConfirmation(phrase), true, phrase);
  }
  for (const phrase of ['لا ماتأكدش', 'ماراهيش', 'ماتأكدش', 'لا', 'non', 'pas maintenant', 'هيه ماراهيش']) {
    assert.equal(hasExplicitOrderConfirmation(phrase), false, phrase);
  }
});

test('canAutoConfirmOrder requires a previous final summary with total', () => {
  const draft = {
    readyForApproval: true,
    productId: 'prod_1',
    productName: 'Jacket',
    customerName: 'Amine',
    phone: '0550112233',
    wilaya: 'Alger',
    quantity: 2,
    total: 15000,
    deliveryFee: 500,
  } as any;
  const settings = { autoConfirmOrders: true, autoConfirmMaxQuantity: 5, autoConfirmMaxTotal: 20000 };
  const product = { id: 'prod_1', available: true, stockQuantity: 10 };
  const noSummary = canAutoConfirmOrder({
    settings,
    draft,
    product,
    deliveryAreas: [{ name: 'Alger', fee: 500 }],
    customerConfirmed: true,
    previousAiMessage: 'شكرا لتواصلك',
  });
  assert.equal(noSummary, false);
  const withSummary = canAutoConfirmOrder({
    settings,
    draft,
    product,
    deliveryAreas: [{ name: 'Alger', fee: 500 }],
    customerConfirmed: true,
    previousAiMessage: 'المجموع 15000 DZD. تأكيد؟',
  });
  assert.equal(withSummary, true);
});
