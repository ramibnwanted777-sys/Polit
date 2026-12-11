import type {
  SupportConversation,
  SupportMessage,
  SupportTicketStatus,
} from '../shared/types';
import {
  getServerDoc,
  listServerCollection,
  resetInMemoryServerStoreForTest,
  setServerDoc,
} from './firestoreRest';
import { recordAuditLog } from './superAdminSystem';

const SUPPORT_CONVERSATIONS_COLLECTION = 'supportConversations';
const SUPPORT_MESSAGES_COLLECTION = 'supportMessages';

function randomHex(byteCount: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteCount));
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function resetSupportServiceForTest(): void {
  resetInMemoryServerStoreForTest();
}

export async function createSupportConversation(params: {
  userId: string;
  userEmail: string;
  userName: string;
  businessId?: string;
  businessName?: string;
  subject: string;
  category?: SupportConversation['category'];
  initialMessage: string;
}): Promise<{ conversation: SupportConversation; message: SupportMessage }> {
  const now = new Date().toISOString();
  const convId = `sup_${Date.now()}_${randomHex(4)}`;
  const cleanSubject = params.subject.trim().slice(0, 140) || 'Support Inquiry';
  const cleanMsg = params.initialMessage.trim().slice(0, 4000);

  const conversation: SupportConversation = {
    id: convId,
    userId: params.userId,
    userEmail: params.userEmail.trim().toLowerCase(),
    userName: params.userName.trim() || params.userEmail.split('@')[0] || 'Merchant',
    businessId: params.businessId?.trim() || undefined,
    businessName: params.businessName?.trim() || undefined,
    subject: cleanSubject,
    category: params.category || 'general',
    status: 'waiting_admin',
    unreadByAdmin: 1,
    unreadByUser: 0,
    lastMessage: cleanMsg.slice(0, 300),
    lastSenderRole: 'user',
    createdAt: now,
    updatedAt: now,
  };

  const message: SupportMessage = {
    id: `supmsg_${Date.now()}_${randomHex(4)}`,
    conversationId: convId,
    senderRole: 'user',
    senderUid: params.userId,
    senderName: conversation.userName,
    text: cleanMsg,
    createdAt: now,
  };

  await Promise.all([
    setServerDoc(SUPPORT_CONVERSATIONS_COLLECTION, convId, conversation),
    setServerDoc(SUPPORT_MESSAGES_COLLECTION, message.id, message),
  ]);

  return { conversation, message };
}

export async function listUserSupportConversations(
  userId: string
): Promise<SupportConversation[]> {
  const rows = await listServerCollection<SupportConversation>(SUPPORT_CONVERSATIONS_COLLECTION);
  return rows
    .map((r) => r.data)
    .filter((c) => c.userId === userId)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export async function getSupportConversationForUser(
  conversationId: string,
  userId: string
): Promise<SupportConversation | null> {
  const conv = await getServerDoc<SupportConversation>(
    SUPPORT_CONVERSATIONS_COLLECTION,
    conversationId
  );
  if (!conv || conv.userId !== userId) return null;
  return conv;
}

export async function listSupportMessages(conversationId: string): Promise<SupportMessage[]> {
  const rows = await listServerCollection<SupportMessage>(SUPPORT_MESSAGES_COLLECTION);
  return rows
    .map((r) => r.data)
    .filter((m) => m.conversationId === conversationId)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
}

export async function appendUserSupportMessage(params: {
  conversationId: string;
  userId: string;
  userName: string;
  text: string;
}): Promise<{ ok: boolean; conversation?: SupportConversation; message?: SupportMessage; error?: string }> {
  const conv = await getServerDoc<SupportConversation>(
    SUPPORT_CONVERSATIONS_COLLECTION,
    params.conversationId
  );
  if (!conv) {
    return { ok: false, error: 'Support conversation not found.' };
  }
  if (conv.userId !== params.userId) {
    return { ok: false, error: 'Forbidden: You cannot access another user support thread.' };
  }

  const cleanText = params.text.trim().slice(0, 4000);
  if (!cleanText) {
    return { ok: false, error: 'Message text is required.' };
  }

  const now = new Date().toISOString();
  const msg: SupportMessage = {
    id: `supmsg_${Date.now()}_${randomHex(4)}`,
    conversationId: conv.id,
    senderRole: 'user',
    senderUid: params.userId,
    senderName: params.userName || conv.userName,
    text: cleanText,
    createdAt: now,
  };

  conv.status = conv.status === 'resolved' || conv.status === 'closed' ? 'open' : 'waiting_admin';
  conv.unreadByAdmin += 1;
  conv.lastMessage = cleanText.slice(0, 300);
  conv.lastSenderRole = 'user';
  conv.updatedAt = now;

  await Promise.all([
    setServerDoc(SUPPORT_MESSAGES_COLLECTION, msg.id, msg),
    setServerDoc(SUPPORT_CONVERSATIONS_COLLECTION, conv.id, conv),
  ]);

  return { ok: true, conversation: conv, message: msg };
}

export async function markSupportConversationReadByUser(
  conversationId: string,
  userId: string
): Promise<SupportConversation | null> {
  const conv = await getSupportConversationForUser(conversationId, userId);
  if (!conv) return null;
  if (conv.unreadByUser !== 0) {
    conv.unreadByUser = 0;
    conv.updatedAt = new Date().toISOString();
    await setServerDoc(SUPPORT_CONVERSATIONS_COLLECTION, conv.id, conv);
  }
  return conv;
}

export async function listAdminSupportConversations(): Promise<SupportConversation[]> {
  const rows = await listServerCollection<SupportConversation>(SUPPORT_CONVERSATIONS_COLLECTION);
  return rows
    .map((r) => r.data)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export async function getAdminSupportConversation(
  conversationId: string
): Promise<{ conversation: SupportConversation; messages: SupportMessage[] } | null> {
  const conv = await getServerDoc<SupportConversation>(
    SUPPORT_CONVERSATIONS_COLLECTION,
    conversationId
  );
  if (!conv) return null;
  if (conv.unreadByAdmin > 0) {
    conv.unreadByAdmin = 0;
    await setServerDoc(SUPPORT_CONVERSATIONS_COLLECTION, conv.id, conv);
  }
  const messages = await listSupportMessages(conversationId);
  return { conversation: conv, messages };
}

export async function appendAdminSupportReply(params: {
  conversationId: string;
  adminUid: string;
  adminEmail: string;
  text: string;
  status?: SupportTicketStatus;
}): Promise<{ ok: boolean; conversation?: SupportConversation; message?: SupportMessage; error?: string }> {
  const conv = await getServerDoc<SupportConversation>(
    SUPPORT_CONVERSATIONS_COLLECTION,
    params.conversationId
  );
  if (!conv) {
    return { ok: false, error: 'Support conversation not found.' };
  }

  const cleanText = params.text.trim().slice(0, 4000);
  if (!cleanText) {
    return { ok: false, error: 'Reply text is required.' };
  }

  const now = new Date().toISOString();
  const msg: SupportMessage = {
    id: `supmsg_${Date.now()}_${randomHex(4)}`,
    conversationId: conv.id,
    senderRole: 'admin',
    senderUid: params.adminUid,
    senderName: 'OrderPilot Support Team',
    text: cleanText,
    createdAt: now,
  };

  conv.status = params.status || 'waiting_user';
  conv.unreadByAdmin = 0;
  conv.unreadByUser += 1;
  conv.lastMessage = cleanText.slice(0, 300);
  conv.lastSenderRole = 'admin';
  conv.updatedAt = now;

  await Promise.all([
    setServerDoc(SUPPORT_MESSAGES_COLLECTION, msg.id, msg),
    setServerDoc(SUPPORT_CONVERSATIONS_COLLECTION, conv.id, conv),
    recordAuditLog({
      adminEmail: params.adminEmail,
      adminUid: params.adminUid,
      action: 'SUPPORT_REPLY',
      targetType: 'user',
      targetId: conv.userId,
      targetName: conv.userEmail,
      details: `Replied to support ticket ${conv.id} (${conv.subject}). Status: ${conv.status}`,
    }),
  ]);

  return { ok: true, conversation: conv, message: msg };
}

export async function updateSupportTicketStatus(params: {
  conversationId: string;
  status: SupportTicketStatus;
  adminUid: string;
  adminEmail: string;
}): Promise<{ ok: boolean; conversation?: SupportConversation; error?: string }> {
  const conv = await getServerDoc<SupportConversation>(
    SUPPORT_CONVERSATIONS_COLLECTION,
    params.conversationId
  );
  if (!conv) {
    return { ok: false, error: 'Support conversation not found.' };
  }
  conv.status = params.status;
  conv.unreadByAdmin = 0;
  conv.updatedAt = new Date().toISOString();
  await Promise.all([
    setServerDoc(SUPPORT_CONVERSATIONS_COLLECTION, conv.id, conv),
    recordAuditLog({
      adminEmail: params.adminEmail,
      adminUid: params.adminUid,
      action: `SUPPORT_STATUS_${params.status.toUpperCase()}`,
      targetType: 'user',
      targetId: conv.userId,
      targetName: conv.userEmail,
      details: `Updated support ticket ${conv.id} status to ${params.status}`,
    }),
  ]);
  return { ok: true, conversation: conv };
}
