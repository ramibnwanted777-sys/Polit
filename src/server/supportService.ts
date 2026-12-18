import type {
  SupportConversation,
  SupportMessage,
  SupportTicketStatus,
} from '../shared/types';
import {
  getServerDoc,
  listServerCollection,
  setServerDoc,
} from './firestoreRest';

const SUPPORT_CONVERSATIONS_COLLECTION = 'supportConversations';
const SUPPORT_MESSAGES_COLLECTION = 'supportMessages';

function randomSuffix(length = 6): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, length);
}

function normalizeUserEmail(email: string): string {
  return (email || '').trim().toLowerCase();
}

function deriveUserId(userId: string | undefined, userEmail: string): string {
  const cleanUid = (userId || '').trim();
  if (cleanUid) return cleanUid;
  const cleanEmail = normalizeUserEmail(userEmail).replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleanEmail ? `usr_${cleanEmail}` : `usr_${randomSuffix(8)}`;
}

function matchesConversationOwner(conv: SupportConversation, userIdOrEmail: string): boolean {
  const clean = (userIdOrEmail || '').trim();
  if (!clean) return false;
  if (conv.userId === clean) return true;
  return normalizeUserEmail(conv.userEmail) === normalizeUserEmail(clean);
}

export async function createSupportConversation(params: {
  userId?: string;
  userEmail: string;
  userName?: string;
  businessId?: string;
  businessName?: string;
  subject: string;
  message: string;
  category?: SupportConversation['category'];
}): Promise<{
  id: string;
  conversation: SupportConversation;
  message: SupportMessage;
}> {
  const now = new Date().toISOString();
  const convId = `sup_${Date.now()}_${randomSuffix(6)}`;
  const msgId = `smsg_${Date.now()}_${randomSuffix(6)}`;
  const cleanEmail = normalizeUserEmail(params.userEmail) || 'unknown@orderpilot.local';
  const userId = deriveUserId(params.userId, cleanEmail);
  const displayName =
    (params.userName || '').trim() || cleanEmail.split('@')[0] || 'Merchant';
  const cleanText = params.message.trim().slice(0, 4000);

  const conversation: SupportConversation = {
    id: convId,
    userId,
    userEmail: cleanEmail,
    userName: displayName.slice(0, 120),
    ...(params.businessId?.trim() ? { businessId: params.businessId.trim().slice(0, 128) } : {}),
    ...(params.businessName?.trim()
      ? { businessName: params.businessName.trim().slice(0, 140) }
      : {}),
    subject: params.subject.trim().slice(0, 140),
    category: params.category || 'general',
    status: 'waiting_admin',
    unreadByAdmin: 1,
    unreadByUser: 0,
    lastMessage: cleanText.slice(0, 300),
    lastSenderRole: 'user',
    createdAt: now,
    updatedAt: now,
  };

  const firstMessage: SupportMessage = {
    id: msgId,
    conversationId: convId,
    senderRole: 'user',
    senderUid: userId,
    senderName: conversation.userName,
    text: cleanText,
    createdAt: now,
  };

  await Promise.all([
    setServerDoc(SUPPORT_CONVERSATIONS_COLLECTION, convId, conversation),
    setServerDoc(SUPPORT_MESSAGES_COLLECTION, msgId, firstMessage),
  ]);

  return {
    id: convId,
    conversation,
    message: firstMessage,
  };
}

export async function listUserSupportConversations(
  userIdOrEmail: string
): Promise<SupportConversation[]> {
  const rows = await listServerCollection<SupportConversation>(SUPPORT_CONVERSATIONS_COLLECTION);
  return rows
    .map((r) => r.data)
    .filter((c) => c && matchesConversationOwner(c, userIdOrEmail))
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export async function listAdminSupportConversations(): Promise<SupportConversation[]> {
  const rows = await listServerCollection<SupportConversation>(SUPPORT_CONVERSATIONS_COLLECTION);
  return rows
    .map((r) => r.data)
    .filter(Boolean)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export async function getSupportConversationForUser(
  conversationId: string,
  userIdOrEmail: string
): Promise<SupportConversation | null> {
  const conv = await getServerDoc<SupportConversation>(
    SUPPORT_CONVERSATIONS_COLLECTION,
    conversationId
  );
  if (!conv) return null;
  if (!matchesConversationOwner(conv, userIdOrEmail)) {
    return null;
  }
  return conv;
}

export async function getAdminSupportConversation(
  conversationId: string
): Promise<SupportConversation | null> {
  const conv = await getServerDoc<SupportConversation>(
    SUPPORT_CONVERSATIONS_COLLECTION,
    conversationId
  );
  if (!conv) return null;
  if (conv.unreadByAdmin > 0) {
    const updated: SupportConversation = {
      ...conv,
      unreadByAdmin: 0,
      updatedAt: new Date().toISOString(),
    };
    await setServerDoc(SUPPORT_CONVERSATIONS_COLLECTION, conversationId, updated);
    return updated;
  }
  return conv;
}

export async function listSupportMessages(conversationId: string): Promise<SupportMessage[]> {
  const rows = await listServerCollection<SupportMessage>(SUPPORT_MESSAGES_COLLECTION);
  return rows
    .map((r) => r.data)
    .filter((m) => m && m.conversationId === conversationId)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
}

export async function appendUserSupportMessage(params: {
  conversationId?: string;
  ticketId?: string;
  userId?: string;
  userEmail: string;
  text?: string;
  message?: string;
}): Promise<
  | { ok: true; conversation: SupportConversation; message: SupportMessage }
  | { ok: false; status: number; error: string }
> {
  const convId = (params.conversationId || params.ticketId || '').trim();
  const bodyText = (params.text || params.message || '').trim().slice(0, 4000);
  if (!convId || !bodyText) {
    return { ok: false, status: 400, error: 'conversationId and message text are required.' };
  }

  const conv = await getServerDoc<SupportConversation>(SUPPORT_CONVERSATIONS_COLLECTION, convId);
  if (!conv) {
    return { ok: false, status: 404, error: 'Support conversation not found.' };
  }

  const isOwner =
    (params.userId && matchesConversationOwner(conv, params.userId)) ||
    matchesConversationOwner(conv, params.userEmail);
  if (!isOwner) {
    return { ok: false, status: 403, error: 'Unauthorized access to support conversation.' };
  }

  const now = new Date().toISOString();
  const msgId = `smsg_${Date.now()}_${randomSuffix(6)}`;
  const msg: SupportMessage = {
    id: msgId,
    conversationId: convId,
    senderRole: 'user',
    senderUid: deriveUserId(params.userId, params.userEmail),
    senderName: conv.userName || params.userEmail,
    text: bodyText,
    createdAt: now,
  };

  const updatedConv: SupportConversation = {
    ...conv,
    status: 'waiting_admin',
    unreadByAdmin: (conv.unreadByAdmin || 0) + 1,
    unreadByUser: 0,
    lastMessage: bodyText.slice(0, 300),
    lastSenderRole: 'user',
    updatedAt: now,
  };

  await Promise.all([
    setServerDoc(SUPPORT_MESSAGES_COLLECTION, msgId, msg),
    setServerDoc(SUPPORT_CONVERSATIONS_COLLECTION, convId, updatedConv),
  ]);

  return { ok: true, conversation: updatedConv, message: msg };
}

export async function appendAdminSupportReply(params: {
  conversationId?: string;
  ticketId?: string;
  adminUid?: string;
  adminEmail: string;
  text?: string;
  message?: string;
  status?: SupportTicketStatus;
}): Promise<{
  ok: true;
  conversation: SupportConversation;
  message: SupportMessage;
} | null> {
  const convId = (params.conversationId || params.ticketId || '').trim();
  const bodyText = (params.text || params.message || '').trim().slice(0, 4000);
  if (!convId || !bodyText) return null;

  const conv = await getServerDoc<SupportConversation>(SUPPORT_CONVERSATIONS_COLLECTION, convId);
  if (!conv) return null;

  const now = new Date().toISOString();
  const msgId = `smsg_${Date.now()}_${randomSuffix(6)}`;
  const msg: SupportMessage = {
    id: msgId,
    conversationId: convId,
    senderRole: 'admin',
    senderUid: (params.adminUid || 'admin').trim(),
    senderName: params.adminEmail || 'Support Admin',
    text: bodyText,
    createdAt: now,
  };

  const nextStatus: SupportTicketStatus = params.status || 'waiting_user';
  const updatedConv: SupportConversation = {
    ...conv,
    status: nextStatus,
    unreadByAdmin: 0,
    unreadByUser: (conv.unreadByUser || 0) + 1,
    lastMessage: bodyText.slice(0, 300),
    lastSenderRole: 'admin',
    updatedAt: now,
  };

  await Promise.all([
    setServerDoc(SUPPORT_MESSAGES_COLLECTION, msgId, msg),
    setServerDoc(SUPPORT_CONVERSATIONS_COLLECTION, convId, updatedConv),
  ]);

  return { ok: true, conversation: updatedConv, message: msg };
}

export async function updateSupportTicketStatus(
  conversationId: string,
  status: SupportTicketStatus
): Promise<SupportConversation | null> {
  const conv = await getServerDoc<SupportConversation>(
    SUPPORT_CONVERSATIONS_COLLECTION,
    conversationId
  );
  if (!conv) return null;

  const updated: SupportConversation = {
    ...conv,
    status,
    updatedAt: new Date().toISOString(),
  };
  await setServerDoc(SUPPORT_CONVERSATIONS_COLLECTION, conversationId, updated);
  return updated;
}

export async function markSupportConversationReadByUser(
  conversationId: string,
  userIdOrEmail: string
): Promise<SupportConversation | null> {
  const conv = await getSupportConversationForUser(conversationId, userIdOrEmail);
  if (!conv) return null;

  if (conv.unreadByUser > 0) {
    const updated: SupportConversation = {
      ...conv,
      unreadByUser: 0,
      updatedAt: new Date().toISOString(),
    };
    await setServerDoc(SUPPORT_CONVERSATIONS_COLLECTION, conversationId, updated);
    return updated;
  }
  return conv;
}

export async function markSupportConversationReadByAdmin(
  conversationId: string
): Promise<SupportConversation | null> {
  return getAdminSupportConversation(conversationId);
}
