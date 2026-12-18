export interface SupportTicket {
  id: string;
  businessId: string;
  userEmail: string;
  subject: string;
  message: string;
  status: 'open' | 'resolved';
  createdAt: string;
  replies?: { sender: string; message: string; createdAt: string }[];
}

const tickets: SupportTicket[] = [];

export async function createSupportTicket(params: {
  businessId: string;
  userEmail: string;
  subject: string;
  message: string;
}): Promise<SupportTicket> {
  const ticket: SupportTicket = {
    id: `ticket_${Date.now()}`,
    businessId: params.businessId,
    userEmail: params.userEmail,
    subject: params.subject,
    message: params.message,
    status: 'open',
    createdAt: new Date().toISOString(),
    replies: [],
  };
  tickets.push(ticket);
  return ticket;
}

export async function createSupportConversation(params: {
  businessId: string;
  userEmail: string;
  subject: string;
  message: string;
}): Promise<SupportTicket> {
  return createSupportTicket(params);
}

export async function listSupportTickets(): Promise<SupportTicket[]> {
  return tickets;
}

export async function listAdminSupportConversations(): Promise<SupportTicket[]> {
  return tickets;
}

export async function listUserSupportConversations(email: string): Promise<SupportTicket[]> {
  return tickets.filter((t) => t.userEmail === email);
}

export async function listSupportMessages(id: string): Promise<{ sender: string; message: string; createdAt: string }[]> {
  const t = tickets.find((x) => x.id === id);
  return t?.replies || [];
}

export async function getAdminSupportConversation(id: string): Promise<SupportTicket | null> {
  return tickets.find((t) => t.id === id) || null;
}

export async function getSupportConversationForUser(id: string, userEmail: string): Promise<SupportTicket | null> {
  const t = tickets.find((x) => x.id === id && x.userEmail === userEmail);
  if (!t) return null;
  return t;
}

export async function markSupportConversationReadByUser(id: string, email: string): Promise<void> {}
export async function markSupportConversationReadByAdmin(id: string): Promise<void> {}

export async function updateSupportTicketStatus(id: string, status: 'open' | 'resolved'): Promise<{ ok: boolean; ticket?: SupportTicket }> {
  const t = tickets.find((x) => x.id === id);
  if (!t) return { ok: false };
  t.status = status;
  return { ok: true, ticket: t };
}

export async function appendAdminSupportReply(params: {
  ticketId: string;
  message: string;
  adminEmail: string;
}): Promise<{ ok: boolean; ticket?: SupportTicket; error?: string }> {
  const t = tickets.find((x) => x.id === params.ticketId);
  if (!t) return { ok: false, error: 'Ticket not found' };
  if (!t.replies) t.replies = [];
  t.replies.push({
    sender: params.adminEmail,
    message: params.message,
    createdAt: new Date().toISOString(),
  });
  return { ok: true, ticket: t };
}

export async function appendUserSupportMessage(params: {
  ticketId: string;
  message: string;
  userEmail: string;
}): Promise<{ ok: boolean; ticket?: SupportTicket; error?: string }> {
  const t = tickets.find((x) => x.id === params.ticketId);
  if (!t) return { ok: false, error: 'Ticket not found' };
  if (t.userEmail !== params.userEmail) {
    return { ok: false, error: 'Unauthorized ticket access' };
  }
  if (!t.replies) t.replies = [];
  t.replies.push({
    sender: params.userEmail,
    message: params.message,
    createdAt: new Date().toISOString(),
  });
  return { ok: true, ticket: t };
}
