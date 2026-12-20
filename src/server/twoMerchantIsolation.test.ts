import test from 'node:test';
import assert from 'node:assert/strict';
import { workerApp } from '../worker/app';
import { setTokenVerifierForTest } from './adminAuth';
import { resetInMemoryServerStoreForTest } from './firestoreRest';
import { resetPlatformAiForTest } from './platformAiManager';
import { getStoreContext, resetMessengerServiceForTest } from './messengerService';

test('Two independent merchant accounts remain isolated across onboarding, store context, AI access, and Super Admin directory', async (t) => {
  const prevEnc = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'two_merchant_isolation_test_secret_32_chars';
  resetInMemoryServerStoreForTest();
  resetPlatformAiForTest();
  resetMessengerServiceForTest();

  const stamp = Date.now();
  const merchantA = {
    uid: `uid_merchant_a_${stamp}`,
    email: `merchant_a_${stamp}@example.com`,
    businessId: `biz_merchant_a_${stamp}`,
    name: 'Atlas Electronics',
  };
  const merchantB = {
    uid: `uid_merchant_b_${stamp}`,
    email: `merchant_b_${stamp}@example.com`,
    businessId: `biz_merchant_b_${stamp}`,
    name: 'Sahara Fashion',
  };

  setTokenVerifierForTest(async (authHeader) => {
    const token = (authHeader || '').replace(/^Bearer\s+/i, '').trim();
    if (token === 'merchant-a-token') {
      return { ok: true, user: { uid: merchantA.uid, email: merchantA.email, emailVerified: true, idToken: token } };
    }
    if (token === 'merchant-b-token') {
      return { ok: true, user: { uid: merchantB.uid, email: merchantB.email, emailVerified: true, idToken: token } };
    }
    if (token === 'super-admin-token') {
      return {
        ok: true,
        user: { uid: 'uid_super_iso', email: 'ramimc679@gmail.com', emailVerified: true, idToken: token },
      };
    }
    return { ok: false, status: 401, error: 'Unauthenticated test token.' };
  });

  t.after(() => {
    setTokenVerifierForTest(null);
    resetMessengerServiceForTest();
    resetPlatformAiForTest();
    resetInMemoryServerStoreForTest();
    if (prevEnc === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevEnc;
  });

  const headersA = { Authorization: 'Bearer merchant-a-token', 'Content-Type': 'application/json' };
  const headersB = { Authorization: 'Bearer merchant-b-token', 'Content-Type': 'application/json' };
  const headersSuper = { Authorization: 'Bearer super-admin-token', 'Content-Type': 'application/json' };

  await t.test('1. Both merchants register separate accounts and stores', async () => {
    for (const m of [merchantA, merchantB]) {
      const headers = m === merchantA ? headersA : headersB;
      const userRes = await workerApp.request('http://localhost/api/sync/user', {
        method: 'POST',
        headers,
        body: JSON.stringify({ displayName: m.name, preferredLanguage: 'ar' }),
      });
      assert.equal(userRes.status, 200);

      const bizRes = await workerApp.request('http://localhost/api/sync/business', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          id: m.businessId,
          ownerId: m.uid,
          ownerEmail: m.email,
          name: m.name,
          category: 'Retail',
          description: `${m.name} independent store`,
          language: 'ar',
          currency: 'DZD',
        }),
      });
      assert.equal(bizRes.status, 200);
    }
  });

  await t.test('2. Merchant B cannot claim, read, or write Merchant A store data', async () => {
    const hijackBusiness = await workerApp.request('http://localhost/api/sync/business', {
      method: 'POST',
      headers: headersB,
      body: JSON.stringify({
        id: merchantA.businessId,
        ownerId: merchantB.uid,
        name: 'Hijacked Store',
      }),
    });
    assert.equal(hijackBusiness.status, 403);

    const readServiceStatus = await workerApp.request(
      `http://localhost/api/ai/service-status/${merchantA.businessId}`,
      { headers: headersB }
    );
    assert.equal(readServiceStatus.status, 403);

    const writeStoreContext = await workerApp.request('http://localhost/api/sync/store-context', {
      method: 'POST',
      headers: headersB,
      body: JSON.stringify({
        businessId: merchantA.businessId,
        businessName: 'Poisoned Store',
        knowledge: {
          businessId: merchantA.businessId,
          businessName: 'Poisoned Store',
          description: 'Injected by another merchant',
          contactPhone: '',
          contactEmail: '',
          workingHours: '',
          deliveryPolicy: '',
          returnsPolicy: '',
          refundPolicy: '',
          customInstructions: '',
          supportedLanguages: ['ar'],
          faqs: [],
          updatedAt: new Date().toISOString(),
        },
      }),
    });
    assert.equal(writeStoreContext.status, 403);

    const aiReplyWithOtherStore = await workerApp.request('http://localhost/api/ai/reply', {
      method: 'POST',
      headers: headersB,
      body: JSON.stringify({
        businessId: merchantA.businessId,
        customerMessage: 'What is the price?',
        knowledge: {
          businessId: merchantA.businessId,
          businessName: 'Atlas Electronics',
          description: 'Injected request',
          contactPhone: '',
          contactEmail: '',
          workingHours: '',
          deliveryPolicy: '',
          returnsPolicy: '',
          refundPolicy: '',
          customInstructions: '',
          supportedLanguages: ['ar'],
          faqs: [],
          updatedAt: new Date().toISOString(),
        },
      }),
    });
    assert.equal(aiReplyWithOtherStore.status, 403);
  });

  await t.test('3. Each merchant can sync and read only their own knowledge context', async () => {
    for (const m of [merchantA, merchantB]) {
      const headers = m === merchantA ? headersA : headersB;
      const res = await workerApp.request('http://localhost/api/sync/store-context', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          businessId: m.businessId,
          businessName: m.name,
          language: 'ar',
          products: [
            {
              id: `prod_${m.businessId}`,
              businessId: m.businessId,
              name: `${m.name} Product`,
              description: 'Verified product',
              sku: `SKU-${m.businessId}`,
              category: 'General',
              price: 1500,
              stockQuantity: 5,
              available: true,
              sizes: [],
              colors: [],
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          ],
          knowledge: {
            businessId: m.businessId,
            businessName: m.name,
            description: `${m.name} description`,
            contactPhone: '',
            contactEmail: m.email,
            workingHours: '09:00-18:00',
            deliveryPolicy: 'Home delivery',
            returnsPolicy: '7 days',
            refundPolicy: 'Original condition',
            customInstructions: '',
            supportedLanguages: ['ar'],
            faqs: [{ id: 'faq1', question: 'Delivery?', answer: 'Available' }],
            updatedAt: new Date().toISOString(),
          },
          deliveryAreas: [{ name: 'Algiers', fee: 500, estimatedDays: '1-2' }],
        }),
      });
      assert.equal(res.status, 200);
    }

    const ctxA = await getStoreContext(merchantA.businessId);
    const ctxB = await getStoreContext(merchantB.businessId);
    assert.ok(ctxA);
    assert.ok(ctxB);
    assert.equal(ctxA?.businessName, merchantA.name);
    assert.equal(ctxB?.businessName, merchantB.name);
    assert.equal(ctxA?.products[0]?.businessId, merchantA.businessId);
    assert.equal(ctxB?.products[0]?.businessId, merchantB.businessId);
    assert.equal(JSON.stringify(ctxA).includes(merchantB.name), false);
    assert.equal(JSON.stringify(ctxB).includes(merchantA.name), false);
  });

  await t.test('4. Each merchant can read their own AI service status; Super Admin sees both stores', async () => {
    const statusA = await workerApp.request(
      `http://localhost/api/ai/service-status/${merchantA.businessId}`,
      { headers: headersA }
    );
    assert.equal(statusA.status, 200);
    const statusB = await workerApp.request(
      `http://localhost/api/ai/service-status/${merchantB.businessId}`,
      { headers: headersB }
    );
    assert.equal(statusB.status, 200);

    const directory = await workerApp.request('http://localhost/api/admin/businesses', {
      headers: headersSuper,
    });
    assert.equal(directory.status, 200);
    const data = (await directory.json()) as {
      businesses: Array<{ id: string; ownerId: string; name: string }>;
    };
    const a = data.businesses.find((b) => b.id === merchantA.businessId);
    const b = data.businesses.find((b) => b.id === merchantB.businessId);
    assert.ok(a && b);
    assert.equal(a?.ownerId, merchantA.uid);
    assert.equal(b?.ownerId, merchantB.uid);
    assert.notEqual(a?.ownerId, b?.ownerId);
  });
});
