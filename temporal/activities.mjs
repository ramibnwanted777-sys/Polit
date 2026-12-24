// Activities wrap the project's existing server functions. Temporal saves every
// activity input and result in the workflow history, so each wrapper returns only
// plain fields and drops tokens, encrypted credentials and password material.
// The server modules are TypeScript and are excluded from the app's tsc program,
// so they are loaded at runtime through tsx with a non-literal specifier.
const serverModule = (name) => import(`../src/server/${name}.ts`);

const {
  findConnectionByPageId,
  isWebhookEventHandled,
  registerWebhookEventId,
} = await serverModule('channelAdapters');
const {
  getBusinessMessengerInbox,
  getStoreContext,
  recordAndSendMessengerReply,
} = await serverModule('messengerService');
const { runAssignedBusinessAiChat } = await serverModule('businessAiAssignment');
const {
  buildGroundedSystemInstruction,
  runPlatformAiChat,
} = await serverModule('platformAiManager');
const { enforceBusinessSubscription } = await serverModule('superAdminSystem');

function buildFallbackKnowledge(businessId, pageName) {
  return {
    businessId,
    businessName: pageName || 'Store',
    description: '',
    contactPhone: '',
    contactEmail: '',
    workingHours: 'Not specified',
    deliveryPolicy: 'Please check with the store owner for delivery details.',
    returnsPolicy: 'Standard store return policy applies.',
    refundPolicy: 'Standard store refund policy applies.',
    customInstructions:
      'If product availability, prices, or policies are not explicitly listed, do NOT invent them — politely tell the customer you will check with the store owner.',
    supportedLanguages: ['ar', 'fr', 'en'],
    faqs: [],
    updatedAt: new Date().toISOString(),
  };
}

function findImageForReply(replyText, products) {
  const text = String(replyText || '').toLowerCase();
  if (!text.trim()) return undefined;
  const matched = (products || []).find((p) => {
    const name = (p.name || '').trim().toLowerCase();
    const sku = (p.sku || '').trim().toLowerCase();
    return (name.length >= 3 && text.includes(name)) || (sku.length >= 3 && text.includes(sku));
  });
  return matched?.imageUrl || matched?.images?.[0];
}

// 1. Map the Facebook page id to the store that connected it.
// Drops encryptedAccessToken / encryptedAppSecret before the result enters history.
export async function resolveMessengerPage(pageId) {
  const connection = await findConnectionByPageId('messenger', pageId);
  if (!connection) return null;
  return {
    businessId: connection.businessId,
    accountName: connection.accountName,
    aiAutoReplyEnabled: connection.aiAutoReplyEnabled !== false,
  };
}

// 2. Check the dedup marker for this webhook event.
export async function checkDuplicateEvent(eventKey) {
  return isWebhookEventHandled(eventKey);
}

// 3. Load the store products, knowledge and AI settings.
export async function loadStoreContext(businessId) {
  const ctx = await getStoreContext(businessId);
  if (!ctx) return null;
  const { ownerUid: _ownerUid, ...safeContext } = ctx;
  return safeContext;
}

// 4. Load the conversation history and check whether this event already has a reply.
export async function loadConversation({ businessId, senderPsid, eventKey }) {
  const inbox = await getBusinessMessengerInbox(businessId);
  const conv = inbox.conversations.find(
    (c) => c.channel === 'messenger' && c.externalParticipantId === senderPsid
  );
  if (!conv) {
    return { conversationId: null, history: [], alreadyReplied: false, aiPaused: false };
  }
  const index = conv.messages.findIndex((m) => m.idempotencyKey === eventKey);
  const alreadyReplied =
    index >= 0 &&
    conv.messages
      .slice(index + 1)
      .some(
        (m) => (m.senderType === 'ai' || m.senderType === 'human') && m.deliveryStatus !== 'failed'
      );
  const history = conv.messages
    .filter((m) => m.idempotencyKey !== eventKey)
    .filter((m) => m.deliveryStatus !== 'failed' && Boolean(m.text?.trim()))
    .slice(-8)
    .map((m) => ({
      role: m.senderType === 'customer' ? 'user' : 'model',
      text: m.text,
    }));
  return {
    conversationId: conv.id,
    history,
    alreadyReplied,
    aiPaused: Boolean(conv.aiPaused),
  };
}

// 5. Check the store subscription and AI quota for an auto reply.
export async function checkReplyQuota(businessId) {
  const check = await enforceBusinessSubscription(businessId, 'ai_reply');
  return {
    allowed: check.allowed,
    reasonCode: check.reasonCode,
    errorMessage: check.errorMessage,
  };
}

// 6. Ask the store's assigned AI (or the platform AI) for a grounded reply.
export async function generateReply({ businessId, rawText, storeContext, history }) {
  const knowledge =
    storeContext?.knowledge ||
    buildFallbackKnowledge(businessId, storeContext?.businessName || 'Store');
  const systemInstruction = buildGroundedSystemInstruction({
    language: storeContext?.language || storeContext?.aiSettings?.defaultLanguage || 'ar',
    products: storeContext?.products ?? [],
    knowledge,
    aiSettings: storeContext?.aiSettings,
    deliveryAreas: storeContext?.deliveryAreas,
    customerMessage: rawText,
  });

  const assigned = await runAssignedBusinessAiChat({
    businessId,
    systemInstruction,
    userPrompt: rawText,
    conversationHistory: history,
  }).catch(() => ({ configured: false, ok: false, error: undefined }));
  if (assigned.ok && assigned.text) {
    return {
      ok: true,
      text: assigned.text,
      providerUsed: assigned.providerId || 'business_ai',
    };
  }

  const aiResult = await runPlatformAiChat({
    businessId,
    systemInstruction,
    userPrompt: rawText,
    conversationHistory: history,
    requestType: 'auto_reply',
    source: 'messenger_webhook',
  });
  if (aiResult.ok && aiResult.text) {
    return { ok: true, text: aiResult.text, providerUsed: 'platform_ai' };
  }
  return {
    ok: false,
    error: aiResult.error || assigned.error || 'AI service unavailable for auto-reply.',
  };
}

// 7. Send the reply through the Messenger channel and store it in the inbox.
export async function sendReply({ businessId, recipientPsid, text, providerUsed, products }) {
  const outcome = await recordAndSendMessengerReply({
    businessId,
    recipientPsid,
    text,
    senderType: 'ai',
    providerUsed,
    imageUrl: findImageForReply(text, products),
    explanation: 'Automated Messenger reply sent by the Temporal messengerInboundWorkflow.',
  });
  return {
    ok: outcome.ok,
    messageId: outcome.message?.id,
    error: outcome.error,
  };
}

// 8. Write the dedup marker so the same event is not processed again.
export async function markEventHandled(eventKey) {
  return registerWebhookEventId(eventKey);
}
