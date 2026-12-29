import { getChannelConnectionRecord, type ChannelTokenStatus } from './channelAdapters';
import {
  getBusinessMessengerInbox,
  recordAndSendMessengerReply,
} from './messengerService';

const DEFAULT_TEST_MESSAGE =
  'رسالة اختبار من OrderPilot AI: ربط صفحة فيسبوك يعمل، ويمكنك الآن الرد على العملاء.';

export interface MessengerDeliveryTestResult {
  ok: boolean;
  delivered: boolean;
  channel: 'messenger';
  accountName?: string;
  tokenStatus?: ChannelTokenStatus;
  conversationId?: string;
  recipientPsid?: string;
  externalMessageId?: string;
  /** True when the Page is connected but no customer has messaged it yet. */
  pendingConversation?: boolean;
  error?: string;
}

/**
 * Sends a real Messenger message to the latest Messenger contact of this store.
 * Green (ok=true) is returned only after Meta accepts the message and returns
 * a message ID. Every failure returns the exact error and delivered=false.
 */
export async function testMessengerConnectionWithRealMessage(params: {
  businessId: string;
  recipientPsid?: string;
  text?: string;
}): Promise<MessengerDeliveryTestResult> {
  const businessId = params.businessId;
  const connection = await getChannelConnectionRecord(businessId, 'messenger');
  if (!connection || !connection.pageOrPhoneId) {
    return {
      ok: false,
      delivered: false,
      channel: 'messenger',
      error: 'Messenger is not connected for this store. Choose a Facebook Page first.',
    };
  }

  const inbox = await getBusinessMessengerInbox(businessId);
  const messengerConversations = (inbox.conversations || [])
    .filter((conv) => conv.channel === 'messenger' && Boolean(conv.externalParticipantId))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

  const requestedPsid = (params.recipientPsid || '').trim();
  const targetConversation = requestedPsid
    ? messengerConversations.find((conv) => conv.externalParticipantId === requestedPsid)
    : messengerConversations[0];
  const recipientPsid = requestedPsid || targetConversation?.externalParticipantId || '';

  if (!recipientPsid) {
    return {
      ok: false,
      delivered: false,
      channel: 'messenger',
      accountName: connection.accountName,
      tokenStatus: connection.tokenStatus,
      pendingConversation: true,
      error:
        'No Messenger customer conversation exists yet. Ask a customer to send any message to the Page, then choose the Page again to send the real test message.',
    };
  }

  const outcome = await recordAndSendMessengerReply({
    businessId,
    recipientPsid,
    conversationId: targetConversation?.id,
    text: params.text || DEFAULT_TEST_MESSAGE,
    senderType: 'human',
    explanation: 'Real Messenger delivery test after Page selection.',
  });

  const externalMessageId = outcome.message?.idempotencyKey;
  if (!outcome.ok || !externalMessageId) {
    return {
      ok: false,
      delivered: false,
      channel: 'messenger',
      accountName: connection.accountName,
      tokenStatus: connection.tokenStatus,
      conversationId: outcome.conversation?.id,
      recipientPsid,
      error:
        outcome.error ||
        'Meta accepted the request but returned no message ID, so delivery is not confirmed.',
    };
  }

  return {
    ok: true,
    delivered: true,
    channel: 'messenger',
    accountName: connection.accountName,
    tokenStatus: 'valid',
    conversationId: outcome.conversation?.id,
    recipientPsid,
    externalMessageId,
  };
}
