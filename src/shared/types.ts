export type Language = 'ar' | 'fr' | 'en';
export type Currency = 'DZD' | 'EUR' | 'USD' | 'MAD' | 'TND';
export type ThemeMode = 'light' | 'dark';

export type ChannelType = 'instagram' | 'whatsapp' | 'messenger';
export type OrderChannel = ChannelType | 'manual';

export type TeamRole = 'owner' | 'admin' | 'manager' | 'support_agent' | 'viewer';

export type OrderStatus =
  | 'new'
  | 'collecting_info'
  | 'ready_for_approval'
  | 'approved'
  | 'rejected'
  | 'preparing'
  | 'submitted_to_delivery'
  | 'delivered'
  | 'cancelled';

export type AiTone =
  | 'professional'
  | 'friendly'
  | 'sales_expert'
  | 'short_direct'
  | 'formal'
  | 'sales_oriented';

export type AiProviderId = 'openrouter' | 'gemini' | 'groq' | 'ollama';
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
  | 'gemini_chat'
  | 'editable_layers'
  | 'orders'
  | 'products'
  | 'customers'
  | 'automations'
  | 'analytics'
  | 'integrations'
  | 'ai_providers'
  | 'admin_ai_control'
  | 'academy'
  | 'notifications'
  | 'settings'
  | 'setup_assistant'
  | 'super_admin';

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
  timezone?: string;
  uiMode?: UiMode;
  autoPilotConfiguredAt?: string;
  aiActivatedAt?: string;
  customAiOverrideEnabled?: boolean;
  isDemo?: boolean;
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
  deliveryStatus: 'pending' | 'sent' | 'delivered' | 'failed' | 'simulated';
  deliveryError?: string;
  idempotencyKey?: string;
  providerUsed?: string;
  modelUsed?: string;
  explanation?: string;
  createdAt: string;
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
  assignedMemberId?: string;
  tags: string[];
  messages: Message[];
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

export interface AiUsageRecord {
  id: string;
  businessId: string;
  providerId: AiProviderId | 'platform_ai' | 'demo_simulator';
  model: string;
  requestType: 'auto_reply' | 'suggested_reply' | 'test_panel' | 'order_extraction';
  success: boolean;
  rateLimited: boolean;
  totalTokens?: number;
  errorCode?: string;
  createdAt: string;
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
  maskedKey?: string;
  managedViaEnv?: boolean;
  endpointUrl?: string;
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
  status: 'disconnected' | 'connected' | 'demo' | 'error';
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
    | 'security';
  title: string;
  body: string;
  read: boolean;
  createdAt: string;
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
  | 'users'
  | 'businesses'
  | 'subscriptions'
  | 'plans'
  | 'payment_requests'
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
  notes?: string;
  suspendedReason?: string;
  createdAt: string;
  updatedAt: string;
}

export type PaymentRequestStatus =
  | 'PENDING'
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

export type MetaConnectionDiagnosticStatus =
  | 'Connected'
  | 'Configuration Missing'
  | 'Invalid Credentials'
  | 'Permission Required'
  | 'Network Error'
  | 'Meta Service Error'
  | 'Not Tested';

export type MetaCheckState = 'passed' | 'failed' | 'missing' | 'warning' | 'untested';

export interface MetaDiagnosticCheckItem {
  status: MetaCheckState;
  label: string;
  detail: string;
}

export interface MetaConnectionDiagnostics {
  overallStatus: MetaConnectionDiagnosticStatus;
  testedAt?: string;
  lastSuccessfulTestAt?: string;
  appIdCheck: MetaDiagnosticCheckItem;
  appSecretCheck: MetaDiagnosticCheckItem;
  graphApiCheck: MetaDiagnosticCheckItem;
  authCheck: MetaDiagnosticCheckItem;
  errorCategory?: string;
  metaErrorCode?: number;
  metaErrorSubcode?: number;
  recommendedFix?: string;
  appName?: string;
}

export type MessengerDiagnosticCheckKey =
  | 'metaAppAuth'
  | 'pageConnection'
  | 'pageAccessToken'
  | 'messengerPermissions'
  | 'webhookVerification'
  | 'sendingCapability';

export interface MessengerDiagnosticCheck {
  key: MessengerDiagnosticCheckKey;
  code: 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
  title: string;
  status: MetaCheckState;
  detail: string;
  recommendedFix?: string;
  missingPermissions?: string[];
  grantedPermissions?: string[];
}

export interface MessengerDiagnosticsReport {
  overallStatus: MetaConnectionDiagnosticStatus;
  messengerConnected: boolean;
  businessId?: string;
  businessName?: string;
  pageId?: string;
  pageName?: string;
  testedAt: string;
  errorCategory?: string;
  metaErrorCode?: number;
  metaErrorSubcode?: number;
  recommendedFix?: string;
  checks: {
    metaAppAuth: MessengerDiagnosticCheck;
    pageConnection: MessengerDiagnosticCheck;
    pageAccessToken: MessengerDiagnosticCheck;
    messengerPermissions: MessengerDiagnosticCheck;
    webhookVerification: MessengerDiagnosticCheck;
    sendingCapability: MessengerDiagnosticCheck;
  };
}

export interface MetaMessengerConnectedStoreSummary {
  businessId: string;
  businessName: string;
  ownerEmail?: string;
  connected: boolean;
  status: 'connected' | 'disconnected' | 'error';
  pageId: string;
  pageName: string;
  tokenStatus?: 'valid' | 'expired' | 'permission_error' | 'error';
  webhookVerified: boolean;
  lastCheckedAt?: string;
  lastError?: string;
}

export interface MetaPlatformConfigStatus {
  appId: string;
  appIdSource: MetaConfigFieldSource;
  hasAppSecret: boolean;
  maskedAppSecret?: string;
  appSecretSource: MetaConfigFieldSource;
  hasWebhookVerifyToken: boolean;
  maskedWebhookVerifyToken?: string;
  webhookVerifyTokenSource: MetaConfigFieldSource;
  graphApiVersion: string;
  graphApiVersionSource: MetaConfigFieldSource;
  supportedGraphApiVersions: string[];
  oauthRedirectUri: string;
  webhookCallbackUrl: string;
  configStatus: 'configured' | 'partial' | 'unconfigured' | 'error';
  lastTestAt?: string;
  lastTestOk?: boolean;
  lastTestMessage?: string;
  lastTestAppName?: string;
  lastSuccessAt?: string;
  lastSuccessAppName?: string;
  diagnostics: MetaConnectionDiagnostics;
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
  plan: 'free_trial' | 'starter' | 'pro' | 'business' | string;
  status: 'trialing' | 'active' | 'past_due' | 'canceled' | 'expired' | 'suspended';
  billingEmail: string;
  invoices: {
    id: string;
    date: string;
    plan: string;
    amount: string;
    status: 'trial_no_charge' | 'pending_gateway' | 'paid';
  }[];
}

export type GeminiChatModelId = 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite';

export interface GeminiChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  model?: GeminiChatModelId;
  createdAt: string;
}

export interface GeminiChatSession {
  id: string;
  userId: string;
  title: string;
  model: GeminiChatModelId;
  roleId: string;
  systemInstruction: string;
  messages: GeminiChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface EditableLayerDesign {
  id: string;
  userId: string;
  title: string;
  svgContent: string;
  aspectRatio: string;
  createdAt: string;
  updatedAt: string;
}
