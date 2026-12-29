export type Language = 'ar' | 'fr' | 'en';
export type Currency = 'DZD' | 'EUR' | 'USD' | 'MAD' | 'TND' | 'SAR' | 'AED';
export type ThemeMode = 'light' | 'dark';

export type ChannelType = 'instagram' | 'whatsapp' | 'messenger';
export type OrderChannel = ChannelType | 'manual';

export type TeamRole = 'owner' | 'admin' | 'manager' | 'support_agent' | 'viewer';

export type OrderStatus =
  | 'new'
  | 'collecting_info'
  | 'awaiting_confirmation'
  | 'ready_for_approval'
  | 'approved'
  | 'confirmed'
  | 'rejected'
  | 'preparing'
  | 'ready'
  | 'submitted_to_delivery'
  | 'shipped'
  | 'delivered'
  | 'cancelled';

export type AiTone =
  | 'professional'
  | 'friendly'
  | 'sales_expert'
  | 'short_direct'
  | 'formal'
  | 'sales_oriented';

export type AiProviderId =
  | 'openrouter'
  | 'gemini'
  | 'groq'
  | 'deepseek'
  | 'ollama'
  | 'nvidia'
  | 'anthropic'
  | 'custom';
export type AiProviderCapability = 'chat' | 'vision' | 'transcription';
export type GeminiChatModelId = string;
export type ProviderRole = 'primary' | 'backup' | 'disabled';
export type ProviderStatus =
  | 'connected'
  | 'not_configured'
  | 'rate_limited'
  | 'quota_exhausted'
  | 'error'
  | 'paused';

export type PlatformAiServiceStatus =
  | 'available'
  | 'interrupted'
  | 'quota_exhausted'
  | 'unconfigured';

export type UiMode = 'simple' | 'advanced';

export type NavSectionId =
  | 'overview'
  | 'inbox'
  | 'ai_employee'
  | 'orders'
  | 'order_drafts'
  | 'products'
  | 'customers'
  | 'automations'
  | 'analytics'
  | 'integrations'
  | 'ai_providers'
  | 'admin_ai_control'
  | 'subscriptions'
  | 'editable_layers'
  | 'gemini_chat'
  | 'academy'
  | 'support'
  | 'notifications'
  | 'settings'
  | 'setup_assistant'
  | 'privacy_policy'
  | 'super_admin';

export interface EditableLayerDesign {
  id: string;
  userId: string;
  title: string;
  svgContent: string;
  aspectRatio: string;
  createdAt: string;
  updatedAt: string;
}

export interface GeminiChatMessage {
  id: string;
  role: 'user' | 'model' | 'system';
  text: string;
  model?: string;
  createdAt: string;
}

export interface GeminiChatSession {
  id: string;
  userId: string;
  title: string;
  model: string;
  roleId: string;
  systemInstruction: string;
  messages: GeminiChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface Business {
  id: string;
  ownerId: string;
  name: string;
  category: string;
  description: string;
  language: Language;
  currency: Currency;
  onboardingCompleted: boolean;
  onboardingStep: number;
  workingHours: string;
  deliveryAreas: DeliveryArea[];
  offersDelivery?: boolean;
  logoUrl?: string;
  ownerName?: string;
  email?: string;
  phone?: string;
  country?: string;
  wilaya?: string;
  city?: string;
  address?: string;
  returnPolicy?: string;
  exchangePolicy?: string;
  timezone?: string;
  uiMode?: UiMode;
  autoPilotConfiguredAt?: string;
  aiActivatedAt?: string;
  customAiOverrideEnabled?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DeliveryArea {
  id: string;
  name: string;
  fee: number;
  estimatedDays: string;
}

export interface Product {
  id: string;
  businessId: string;
  name: string;
  description: string;
  sku: string;
  category: string;
  price: number;
  salePrice?: number;
  stockQuantity: number;
  available: boolean;
  sizes: string[];
  colors: string[];
  imageUrl?: string;
  images?: string[];
  /** Physical product measurements. Never derived from image resolution. */
  length?: number;
  width?: number;
  height?: number;
  depth?: number;
  weight?: number;
  dimensionUnit?: 'mm' | 'cm' | 'm' | 'in';
  weightUnit?: 'g' | 'kg';
  createdAt: string;
  updatedAt: string;
}

export interface Customer {
  id: string;
  businessId: string;
  fullName: string;
  phone: string;
  channel: OrderChannel;
  tags: string[];
  notes: string;
  totalOrders: number;
  confirmedSpending: number;
  lastInteraction: string;
  createdAt: string;
  updatedAt: string;
}

export interface Message {
  id: string;
  businessId: string;
  conversationId: string;
  senderType: 'customer' | 'ai' | 'human' | 'internal_note';
  text: string;
  deliveryStatus: 'pending' | 'sent' | 'delivered' | 'failed';
  deliveryError?: string;
  idempotencyKey?: string;
  providerUsed?: string;
  modelUsed?: string;
  explanation?: string;
  /** Customer message this agent reply answers (prevents a late reply to an older message being counted for a newer one). */
  replyToMessageId?: string;
  imageUrl?: string;
  /** Set when the customer message arrived as a voice note or image. */
  mediaType?: 'image' | 'audio';
  /** Original customer attachment URL (Meta CDN), kept for merchant review. */
  mediaUrl?: string;
  transcription?: string;
  transcriptionStatus?: 'transcribed' | 'failed' | 'unavailable';
  createdAt: string;
}

export interface ConversationOrderDraft {
  draftId: string;
  status: 'collecting' | 'ready_for_approval';
  productId: string;
  productName: string;
  sku: string;
  variant?: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  deliveryFee: number;
  total: number;
  customerName?: string;
  phone?: string;
  wilaya?: string;
  municipality?: string;
  address?: string;
  missingFields: ('product' | 'quantity' | 'name' | 'phone' | 'wilaya' | 'address')[];
  readyForApproval: boolean;
  updatedAt: string;
}

export interface Conversation {
  id: string;
  businessId: string;
  customerId: string;
  customerName: string;
  customerPhone?: string;
  externalParticipantId?: string;
  channel: ChannelType;
  status: 'open' | 'pending_human' | 'resolved';
  priority: 'low' | 'normal' | 'high' | 'urgent';
  aiPaused: boolean;
  unreadCount: number;
  lastMessage: string;
  lastError?: string;
  /** Structured reason code for the last failed/skipped Messenger AI reply. */
  lastErrorCode?: string;
  /** Last processing step recorded before the AI reply completed or was cancelled. */
  processingStep?: string;
  /** ISO timestamp when the current AI reply processing started. */
  processingStartedAt?: string;
  /** ISO timestamp of the last processing step update. */
  processingUpdatedAt?: string;
  /** Error captured if processing threw (may be absent if the worker was cancelled). */
  processingError?: string;
  /** Persisted lock so only one Messenger auto-reply task runs at a time. */
  replyLockId?: string;
  /** ISO time when the persisted reply lock expires (recovery for a killed task). */
  replyLockExpiresAt?: string;
  /** Automatic retry attempt index scheduled or used for the latest customer message. */
  autoReplyRetries?: number;
  /** ISO time when the next automatic reply retry is due. */
  autoReplyNextAttemptAt?: string;
  /** ISO time when the last automatic reply attempt started. */
  autoReplyLastAttemptAt?: string;
  assignedMemberId?: string;
  tags: string[];
  messages: Message[];
  /** Server-maintained structured order draft (prices from the real catalog). */
  orderDraft?: ConversationOrderDraft;
  createdAt: string;
  updatedAt: string;
}

export interface OrderItem {
  productId: string;
  productName: string;
  sku: string;
  variant?: string;
  quantity: number;
  unitPrice: number;
}

export interface Order {
  id: string;
  businessId: string;
  orderCode: string;
  customerId?: string;
  customerName: string;
  phone: string;
  address: string;
  wilaya: string;
  channel: OrderChannel;
  items: OrderItem[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  status: OrderStatus;
  conversationId?: string;
  aiExtracted: boolean;
  aiConfidenceNote?: string;
  idempotencyKey?: string;
  deliveryTrackingRef?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AutomationRule {
  id: string;
  businessId: string;
  name: string;
  trigger:
    | 'new_message'
    | 'new_customer'
    | 'order_created'
    | 'order_approved'
    | 'order_cancelled'
    | 'low_stock'
    | 'conversation_inactive';
  conditionChannel?: ChannelType | 'all';
  conditionDetail: string;
  action:
    | 'send_reply'
    | 'notify_owner'
    | 'assign_conversation'
    | 'add_tag'
    | 'create_order_draft'
    | 'pause_ai'
    | 'escalate_human';
  enabled: boolean;
  requiresHumanApproval: boolean;
  executionsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AiSettings {
  businessId: string;
  enabled: boolean;
  autoReply: boolean;
  suggestedReplies: boolean;
  defaultLanguage: Language;
  autoDetectCustomerLanguage?: boolean;
  tone: AiTone;
  maxResponseLength: number;
  welcomeMessage: string;
  businessInstructions: string;
  restrictedSubjects: string;
  escalationRules: string;
  dailyMessageLimit: number;
  maxTurns: number;
  requireHumanApproval: boolean;
  /** Off by default: automatically confirm a complete, eligible order draft. */
  autoConfirmOrders?: boolean;
  /** Maximum quantity allowed for an auto-confirmed order (default 5). */
  autoConfirmMaxQuantity?: number;
  /** Maximum total allowed for an auto-confirmed order (default 100000). */
  autoConfirmMaxTotal?: number;
  recommendProducts?: boolean;
  maxRecommendations?: number;
  showProductPrices?: boolean;
  showProductImages?: boolean;
  hideOutOfStockRecommendations?: boolean;
  prioritizePromos?: boolean;
  updatedAt: string;
}

export interface AiProviderModel {
  id: string;
  name: string;
  isFree: boolean;
  contextLength?: number;
}

export interface AiProviderState {
  businessId: string;
  providerId: AiProviderId;
  name: string;
  classification: 'free_tier' | 'free_models' | 'local_free';
  enabled: boolean;
  priorityRole: ProviderRole;
  selectedModel: string;
  availableModels: AiProviderModel[];
  hasApiKey: boolean;
  maskedKey?: string;
  endpointUrl?: string;
  status: ProviderStatus;
  remainingQuota: string; // Never invented; "Not provided by provider" if unknown
  rateLimitInfo: string;
  resetTimeInfo: string; // "Reset time unknown" if not provided
  lastSuccessfulRequest?: string;
  lastError?: string;
  dailyRequests: number;
  monthlyRequests: number;
  updatedAt: string;
}

export type AiUsageRequestType =
  | 'auto_reply'
  | 'suggested_reply'
  | 'test_panel'
  | 'order_extraction'
  | 'activation_test';

export interface AiUsageRecord {
  id: string;
  businessId: string;
  providerId: AiProviderId | 'platform_ai';
  model: string;
  requestType: AiUsageRequestType;
  success: boolean;
  rateLimited: boolean;
  totalTokens?: number;
  latencyMs?: number;
  errorCode?: string;
  source?: string;
  createdAt: string;
}

export interface AiUsageSummary {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  rateLimitedRequests: number;
  totalTokens: number;
  averageLatencyMs: number;
  byProvider: { providerId: string; requests: number; errors: number; tokens: number }[];
  byRequestType: { requestType: string; requests: number }[];
  recent: AiUsageRecord[];
}

export interface AdminAiUsageSummary extends AiUsageSummary {
  requests24h: number;
  errors24h: number;
  tokens24h: number;
  byBusiness: { businessId: string; requests: number; errors: number; tokens: number }[];
}

export type AiFeedbackCategory =
  | 'wrong_answer'
  | 'wrong_price'
  | 'wrong_stock'
  | 'wrong_policy'
  | 'wrong_delivery'
  | 'tone'
  | 'other';

export type AiFeedbackStatus = 'open' | 'resolved' | 'dismissed';

export interface AiFeedbackRecord {
  id: string;
  businessId: string;
  customerMessage: string;
  aiReply: string;
  correctedReply: string;
  category: AiFeedbackCategory;
  status: AiFeedbackStatus;
  appliedToKnowledge: boolean;
  source: string;
  conversationId?: string;
  conversationMessageId?: string;
  providerId?: string;
  model?: string;
  createdBy?: string;
  resolvedBy?: string;
  resolvedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformAiStatusSummary {
  serviceStatus: PlatformAiServiceStatus;
  aiAvailable: boolean;
  autoRepliesPaused: boolean;
  interruptionReason?: string;
  businessDailyUsed: number;
  businessDailyLimit: number;
  businessPerMinuteUsed: number;
  businessPerMinuteLimit: number;
  activeProvidersCount: number;
  lastHealthCheckAt?: string;
  usingCustomStoreProvider?: boolean;
  quotaPercent?: number;
  quotaAlertLevel?: 'ok' | 'warning_70' | 'high_85' | 'critical_95';
}

export interface AdminPlatformProvider {
  id: string;
  providerId: AiProviderId;
  name: string;
  enabled: boolean;
  paused: boolean;
  priority: number;
  selectedModel: string;
  availableModels: AiProviderModel[];
  hasCredentials: boolean;
  connectionVerified: boolean;
  credentialSource: 'vault' | 'env' | 'none';
  maskedKey?: string;
  managedViaEnv?: boolean;
  endpointUrl?: string;
  capabilities?: AiProviderCapability[];
  status: ProviderStatus;
  remainingQuota: string;
  rateLimitInfo: string;
  resetTimeInfo: string;
  totalRequests: number;
  totalErrors: number;
  lastError?: string;
  lastHealthCheckAt?: string;
  lastSuccessAt?: string;
  cooldownUntil?: string;
  updatedAt: string;
}

export interface ActivationStepLog {
  id:
    | 'provider_configured'
    | 'free_model_available'
    | 'credentials_verified'
    | 'live_connection_test'
    | 'business_info_loaded'
    | 'instructions_generated'
    | 'auto_test_conversations';
  status: 'passed' | 'failed' | 'skipped';
  detail: string;
}

export interface ActivationTestTranscript {
  id: string;
  title: string;
  prompt: string;
  reply: string;
  passed: boolean;
}

export interface FaqEntry {
  id: string;
  question: string;
  answer: string;
}

export interface BusinessKnowledge {
  businessId: string;
  businessName: string;
  description: string;
  contactPhone: string;
  contactEmail: string;
  workingHours: string;
  deliveryPolicy: string;
  returnsPolicy: string;
  refundPolicy: string;
  customInstructions: string;
  supportedLanguages: Language[];
  faqs: FaqEntry[];
  updatedAt: string;
}

export interface ChannelIntegration {
  businessId: string;
  channel: ChannelType;
  status: 'disconnected' | 'connected' | 'error';
  accountName: string;
  pageOrPhoneId?: string;
  webhookVerified: boolean;
  tokenStatus?: 'valid' | 'expired' | 'permission_error' | 'error';
  aiAutoReplyEnabled?: boolean;
  connectedAt?: string;
  lastCheckedAt?: string;
  lastError?: string;
  updatedAt: string;
}

export interface NotificationItem {
  id: string;
  businessId: string;
  category:
    | 'message'
    | 'customer'
    | 'order_draft'
    | 'order_approval'
    | 'low_stock'
    | 'ai_quota'
    | 'integration'
    | 'subscription'
    | 'trial_expiring'
    | 'security';
  title: string;
  body: string;
  read: boolean;
  createdAt: string;
  /** Page/item this notification opens. */
  targetSection?: NavSectionId;
  targetId?: string;
  /** Deterministic key used to prevent duplicate notifications. */
  dedupeKey?: string;
}

export interface TeamMember {
  id: string;
  businessId: string;
  userId: string;
  displayName: string;
  email: string;
  role: TeamRole;
  status: 'active' | 'invited' | 'suspended';
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  businessId: string;
  actorName: string;
  action: string;
  target: string;
  createdAt: string;
}

export interface AcademyProgress {
  businessId: string;
  userId: string;
  completedTours: string[];
  completedLessons: string[];
  lastLessonId?: string;
  aiActivated?: boolean;
  aiTestedVerified?: boolean;
  orderWorkflowTested?: boolean;
  dismissedAutoTips?: string[];
}

export interface VideoLesson {
  id: string;
  category: string;
  title: Record<Language, string>;
  duration: string;
  summary: Record<Language, string>;
  videoUrl: string; // Empty until administrator supplies real video URL
}

export type SuperAdminTab =
  | 'overview'
  | 'activations'
  | 'users'
  | 'businesses'
  | 'subscriptions'
  | 'plans'
  | 'payment_requests'
  | 'payment_instructions'
  | 'support_tickets'
  | 'ai_providers'
  | 'meta_settings'
  | 'usage_limits'
  | 'system_health'
  | 'audit_logs'
  | 'admin_settings';


export interface PlanAiLimits {
  messagesPerMonth: number; // -1 for unlimited
  dailyUsageLimit: number;
  maxActiveConversations: number;
  allowedFeatures: string[]; // 'auto_reply' | 'suggested_reply' | 'order_extraction' | 'advanced_ai'
  advancedAiAccess: boolean;
}

export interface SubscriptionPlan {
  id: string; // 'free', 'starter', 'pro', 'business'
  name: string;
  tier: string;
  description: string;
  priceMonthly: number;
  priceYearly: number;
  currency: Currency;
  durationDays: number;
  aiLimits: PlanAiLimits;
  productLimit: number; // -1 for unlimited
  teamMemberLimit: number;
  channelLimit: number;
  enabled: boolean;
  isPopular?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type SubscriptionStatus =
  | 'pending_payment'
  | 'payment_submitted'
  | 'under_review'
  | 'active'
  | 'trialing'
  | 'past_due'
  | 'expired'
  | 'suspended'
  | 'cancelled';

export interface BusinessSubscriptionRecord {
  id: string;
  businessId: string;
  businessName: string;
  ownerId: string;
  ownerEmail: string;
  planId: string;
  planName: string;
  status: SubscriptionStatus;
  billingCycle: 'monthly' | 'yearly';
  startDate: string;
  expiresAt: string;
  pricePaid: number;
  currency: Currency;
  autoRenew: boolean;
  trialUsed?: boolean;
  trialDurationDays?: number;
  cancelledAt?: string;
  cancelReason?: string;
  notes?: string;
  suspendedReason?: string;
  pendingPaymentRequestId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformSubscriptionSettings {
  trialDurationDays: number;
  allowFreeTrial: boolean;
  updatedAt: string;
  updatedBy?: string;
}

export interface TrialEligibilityResult {
  eligible: boolean;
  trialDurationDays: number;
  reason?: string;
  existingClaimBusinessId?: string;
}

export interface SubscriptionHistoryEntry {
  id: string;
  businessId: string;
  eventType:
    | 'created'
    | 'trial_started'
    | 'trial_denied_duplicate'
    | 'trial_expiring_notified'
    | 'activated'
    | 'renewed'
    | 'cancelled'
    | 'expired'
    | 'suspended'
    | 'reactivated';
  planId: string;
  planName: string;
  status: SubscriptionStatus;
  amount?: number;
  currency?: Currency;
  actorEmail?: string;
  notes?: string;
  createdAt: string;
}

export type PaymentRequestStatus =
  | 'PENDING'
  | 'PAYMENT_SUBMITTED'
  | 'UNDER_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'CANCELLED';

export interface PaymentRequest {
  id: string;
  businessId: string;
  businessName: string;
  ownerId: string;
  ownerEmail: string;
  planId: string;
  planName: string;
  billingCycle: 'monthly' | 'yearly';
  amount: number;
  currency: Currency;
  status: PaymentRequestStatus;
  proofData?: string;
  proofFileName?: string;
  referenceNumber?: string;
  customerNotes?: string;
  adminNotes?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  activatedSubscriptionId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminUserRecord {
  uid: string;
  email: string;
  displayName: string;
  role: 'super_admin' | 'platform_admin' | 'billing_admin' | 'support_admin';
  status: 'active' | 'suspended' | 'deactivated';
  grantedBy?: string;
  grantedAt: string;
  lastLoginAt?: string;
}

export interface UserAccountSummary {
  uid: string;
  email: string;
  displayName: string;
  preferredLanguage: Language;
  status: 'active' | 'suspended' | 'deactivated';
  role: 'user' | 'platform_admin' | 'super_admin';
  businessCount: number;
  businesses: {
    id: string;
    name: string;
    category: string;
    plan: string;
    subscriptionStatus: SubscriptionStatus;
    suspended: boolean;
  }[];
  activeSubscription?: BusinessSubscriptionRecord;
  createdAt: string;
  lastActiveAt?: string;
  notes?: string;
}

export interface AdminAuditLog {
  id: string;
  adminEmail: string;
  adminUid: string;
  action: string;
  targetType:
    | 'user'
    | 'business'
    | 'plan'
    | 'subscription'
    | 'payment_request'
    | 'ai_provider'
    | 'meta_config'
    | 'system'
    | 'admin';
  targetId: string;
  targetName?: string;
  details: string;
  ipAddress?: string;
  timestamp: string;
}

export type MetaConfigFieldSource = 'vault' | 'env' | 'default' | 'none';

export interface MetaPlatformConfigStatus {
  appId: string;
  appIdSource: MetaConfigFieldSource;
  configurationId?: string;
  configurationIdSource?: MetaConfigFieldSource;
  hasAppSecret: boolean;
  maskedAppSecret?: string;
  appSecretSource: MetaConfigFieldSource;
  hasWebhookVerifyToken: boolean;
  maskedWebhookVerifyToken?: string;
  webhookVerifyTokenSource: MetaConfigFieldSource;
  graphApiVersion: string;
  graphApiVersionSource: MetaConfigFieldSource;
  oauthRedirectUri: string;
  webhookCallbackUrl: string;
  configStatus: 'configured' | 'partial' | 'unconfigured' | 'error';
  lastTestAt?: string;
  lastTestOk?: boolean;
  lastTestMessage?: string;
  lastTestAppName?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface AdminDashboardStats {
  totalUsers: number;
  totalBusinesses: number;
  activeBusinesses: number;
  suspendedBusinesses: number;
  activeSubscriptions: number;
  expiredSubscriptions: number;
  trialingSubscriptions: number;
  pendingPaymentRequests: number;
  totalRevenue: number;
  currency: Currency;
  platformAiAvailable: boolean;
  totalAiRequests24h: number;
  totalAiTokens24h: number;
}

export interface SubscriptionState {
  businessId: string;
  plan: 'free' | 'starter' | 'pro' | 'business' | string;
  status: SubscriptionStatus;
  billingEmail: string;
  expiresAt?: string;
  invoices: {
    id: string;
    date: string;
    plan: string;
    amount: string;
    status: 'trial_no_charge' | 'pending_review' | 'paid' | 'rejected';
  }[];
}

export interface PaymentInstructionsConfig {
  beneficiaryName: string;
  ccpAccount: string;
  ccpKey: string;
  ripBaridiMob: string;
  bankDetails: string;
  contactPhone: string;
  contactEmail: string;
  instructionsAr: string;
  instructionsFr: string;
  instructionsEn: string;
  reviewTimeNotice: string;
  configured: boolean;
  reviewNotice?: Record<Language, string>;
  instructionsNote?: Record<Language, string>;
  enabled?: boolean;
  rip?: string;
  ccp?: string;
  baridimob?: string;
  accountHolder?: string;
  notes?: string;
  updatedAt: string;
  updatedBy?: string;
}

export type PaymentInstructions = PaymentInstructionsConfig;

export type SupportTicketStatus =
  | 'open'
  | 'pending_admin'
  | 'replied'
  | 'resolved'
  | 'waiting_admin'
  | 'waiting_user'
  | 'closed';

export interface SupportConversation {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  businessId?: string;
  businessName?: string;
  subject: string;
  category: 'activation' | 'payment' | 'technical' | 'billing' | 'general';
  status: SupportTicketStatus;
  unreadByAdmin: number;
  unreadByUser: number;
  lastMessage: string;
  lastSenderRole: 'user' | 'admin';
  createdAt: string;
  updatedAt: string;
}

export interface SupportMessage {
  id: string;
  conversationId: string;
  senderRole: 'user' | 'admin';
  senderUid: string;
  senderName: string;
  text: string;
  createdAt: string;
}

export interface VoiceTranscriptionResult {
  ok: boolean;
  transcript?: string;
  text?: string;
  normalizedText?: string;
  detectedDialect?: string;
  confidence?: number;
  lowConfidence?: boolean;
  model?: string;
  durationMs?: number;
  error?: string;
}

export interface AiLatencyMetric {
  id: string;
  businessId?: string;
  providerId: string;
  model: string;
  endpoint: 'reply' | 'stream' | 'chatbot' | 'voice_stt' | 'voice_tts' | string;
  latencyMs: number;
  success: boolean;
  cached?: boolean;
  errorMessage?: string;
  createdAt: string;
}

export type EnvVariableClassification =
  | 'core_required'
  | 'feature_dependent'
  | 'optional'
  | 'legacy'
  | 'not_required_active_auth';

export interface EnvVariablePresence {
  name: string;
  category: 'firestore' | 'firebase_auth' | 'security' | 'ai' | 'meta' | 'supabase' | 'app';
  classification?: EnvVariableClassification;
  required: boolean;
  configured: boolean;
  note: string;
}

export interface AdminSystemHealthReport {
  ok: boolean;
  runtime: 'cloudflare-workers' | 'express-node';
  checkedAt: string;
  overallStatus: 'healthy' | 'degraded' | 'error';
  firebaseAuth: {
    status: 'healthy' | 'warning' | 'error';
    expectedProjectId: string;
    activeProjectId: string;
    databaseId: string;
    configSource: string;
    projectMismatch: boolean;
    hasServerApiKey: boolean;
    jwtVerificationMode: string;
    googleCertsReachable: boolean;
    googleCertsCached: boolean;
    googleCertCount: number;
    googleCertsExpiresAt?: string;
    error?: string;
  };
  firestoreServer: {
    status: 'healthy' | 'warning' | 'error';
    memoryFallbackActive: boolean;
    authenticationVerified: boolean;
    persistenceVerified: boolean;
    lastSuccessfulProbeAt?: string;
    configured: boolean;
    mode: 'wif_federated_credentials' | 'service_account' | 'in_memory' | 'unconfigured';
    configSource: 'wif_federated_credentials' | 'service_account' | 'in_memory' | 'none';
    authMethod: 'direct_wif' | 'service_account' | 'in_memory' | 'none';
    provider: 'cloudflare_federated_credentials' | 'google_service_account' | null;
    projectId: string;
    databaseId: string;
    hasWifBinding: boolean;
    missingSecrets: string[];
    wifBindingDetails: {
      binding: string;
      pool: string;
      provider: string;
      workloadIdentityProvider: string;
      workerSubject: string;
    };
    error?: string;
    cloudflareGuide: string[];
  };
  databaseProbe: {
    tested: boolean;
    ok: boolean;
    configured: boolean;
    mode: 'wif_federated_credentials' | 'service_account' | 'in_memory' | 'unconfigured';
    authOk: boolean;
    writeOk: boolean;
    readOk: boolean;
    deleteOk: boolean;
    latencyMs?: number;
    checkedAt?: string;
    lastSuccessAt?: string;
    error?: string;
  };
  aiProviders: {
    status: 'healthy' | 'degraded' | 'unavailable';
    geminiEnvConfigured: boolean;
    encryptionSecretConfigured: boolean;
    encryptionSecretValid: boolean;
    totalProviders: number;
    enabledProviders: number;
    connectedProviders: number;
    latencySampleCount: number;
    avgLatencyMs: number | null;
    successRate: number | null;
    error?: string;
  };
  metaIntegration: {
    status: 'healthy' | 'partial' | 'unconfigured' | 'error';
    configStatus: 'unconfigured' | 'partial' | 'configured' | 'error';
    hasAppId: boolean;
    hasAppSecret: boolean;
    hasWebhookVerifyToken: boolean;
    graphApiVersion: string;
    oauthRedirectUri: string;
    webhookCallbackUrl: string;
    lastTestOk?: boolean;
    lastTestAt?: string;
    lastTestMessage?: string;
    error?: string;
  };
  subscriptionSystem: {
    status: 'healthy' | 'degraded' | 'unavailable';
    persistenceMode: 'wif_federated_credentials' | 'service_account' | 'memory_dev' | 'unavailable';
    plansCount: number;
    enabledPlansCount: number;
    trialDurationDays?: number;
    allowFreeTrial?: boolean;
    paymentInstructionsConfigured: boolean;
    error?: string;
  };
  webhooks: {
    status: 'healthy' | 'partial' | 'unconfigured';
    messengerWebhookUrl: string;
    verifyTokenConfigured: boolean;
    appSecretConfigured: boolean;
    connectedPagesCount: number;
    validTokenPagesCount: number;
    verifiedWebhookPagesCount: number;
    error?: string;
  };
  workerEnv: {
    status: 'healthy' | 'warning' | 'error';
    variables: EnvVariablePresence[];
    missingCriticalSecrets: string[];
    wranglerCommands: string[];
  };
  configurationChecklist: ConfigurationChecklist;
}

export type ConfigurationCheckStatus =
  | 'configured'
  | 'verified'
  | 'missing'
  | 'invalid'
  | 'connection_failed'
  | 'not_required';

export type ConfigurationCheckCategory =
  | 'public_frontend'
  | 'private_backend'
  | 'firebase_auth'
  | 'firestore'
  | 'cloudflare_wif'
  | 'platform_ai'
  | 'merchant_social'
  | 'meta'
  | 'admin'
  | 'development'
  | 'production';

export interface ConfigurationCheckItem {
  id: string;
  category: ConfigurationCheckCategory;
  label: string;
  status: ConfigurationCheckStatus;
  configured: boolean;
  connectionTested: boolean;
  required: boolean;
  detail: string;
  envVars: string[];
  fix?: string;
}

export interface ConfigurationChecklist {
  checkedAt: string;
  overallStatus: 'ready' | 'degraded' | 'blocked';
  counts: Record<ConfigurationCheckStatus, number>;
  items: ConfigurationCheckItem[];
}
