import { proxyActivities } from '@temporalio/workflow';

// Workflow code is deterministic: no network, files, database or LLM calls here.
// Every side effect goes through an activity with its own retry policy.
const {
  resolveMessengerPage,
  checkDuplicateEvent,
  loadStoreContext,
  loadConversation,
  checkReplyQuota,
  generateReply,
  sendReply,
  markEventHandled,
} = proxyActivities({
  startToCloseTimeout: '2 minutes',
  retry: {
    initialInterval: '1 second',
    backoffCoefficient: 2,
    maximumAttempts: 5,
  },
});

function extractFirstMessageEvent(payload) {
  if (!payload || payload.object !== 'page' || !Array.isArray(payload.entry)) return null;
  for (const entry of payload.entry) {
    const pageId = String(entry?.id || '').trim();
    if (!pageId) continue;
    const messagingList = Array.isArray(entry.messaging) ? entry.messaging : [];
    for (const evt of messagingList) {
      if (evt.message?.is_echo) continue;
      const senderPsid = String(evt.sender?.id || '').trim();
      if (!senderPsid || senderPsid === pageId) continue;
      const attachments = Array.isArray(evt.message?.attachments) ? evt.message.attachments : [];
      const text =
        evt.message?.text?.trim() ||
        evt.postback?.title?.trim() ||
        evt.postback?.payload?.trim() ||
        (attachments.length > 0 ? `[Customer sent ${attachments[0]?.type || 'attachment'}]` : '');
      if (!text) continue;
      return {
        pageId,
        senderPsid,
        mid: evt.message?.mid || evt.postback?.mid || '',
        timestamp: evt.timestamp || '',
        text,
      };
    }
  }
  return null;
}

export async function messengerInboundWorkflow(payload) {
  const event = extractFirstMessageEvent(payload);
  if (!event) {
    return { processed: false, replied: false, reason: 'No customer message in the payload.' };
  }

  const connection = await resolveMessengerPage(event.pageId);
  if (!connection) {
    return {
      processed: false,
      replied: false,
      reason: `No store is connected to page ${event.pageId}.`,
    };
  }

  const eventKey = event.mid
    ? `messenger:mid:${event.mid}`
    : `messenger:evt:${event.pageId}:${event.senderPsid}:${event.timestamp}:${event.text}`;

  if (await checkDuplicateEvent(eventKey)) {
    return { processed: false, replied: false, reason: 'The event was already handled.' };
  }

  const businessId = connection.businessId;
  const storeContext = await loadStoreContext(businessId);
  const conversation = await loadConversation({
    businessId,
    senderPsid: event.senderPsid,
    eventKey,
  });

  if (conversation.alreadyReplied) {
    await markEventHandled(eventKey);
    return {
      processed: false,
      replied: false,
      reason: 'The customer message already has a reply.',
    };
  }

  const aiSettingsEnabled =
    !storeContext?.aiSettings || storeContext.aiSettings.enabled !== false;
  if (!connection.aiAutoReplyEnabled || conversation.aiPaused || !aiSettingsEnabled) {
    const reason = !connection.aiAutoReplyEnabled
      ? 'AI auto-reply is OFF for the Messenger channel.'
      : conversation.aiPaused
        ? 'AI is paused for this conversation.'
        : 'AI Employee is disabled in AI settings.';
    await markEventHandled(eventKey);
    return { processed: false, replied: false, reason };
  }

  const quota = await checkReplyQuota(businessId);
  if (!quota.allowed) {
    await markEventHandled(eventKey);
    return {
      processed: false,
      replied: false,
      reason: quota.errorMessage || `AI reply blocked by subscription (${quota.reasonCode}).`,
    };
  }

  const reply = await generateReply({
    businessId,
    rawText: event.text,
    storeContext,
    history: conversation.history,
  });
  if (!reply.ok || !reply.text) {
    await markEventHandled(eventKey);
    return {
      processed: true,
      replied: false,
      error: reply.error || 'AI service unavailable for auto-reply.',
    };
  }

  const sent = await sendReply({
    businessId,
    recipientPsid: event.senderPsid,
    text: reply.text,
    providerUsed: reply.providerUsed,
    products: storeContext?.products ?? [],
  });
  await markEventHandled(eventKey);

  if (!sent.ok) {
    return { processed: true, replied: false, error: sent.error || 'Reply could not be sent.' };
  }
  return {
    processed: true,
    replied: true,
    providerUsed: reply.providerUsed,
    messageId: sent.messageId,
    text: reply.text,
  };
}
