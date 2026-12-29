import type { GeminiChatModelId, Language } from './types';

export interface ChatTurnPayload {
  role: 'user' | 'model';
  text: string;
}

export interface GeminiChatRequestPayload {
  model?: GeminiChatModelId;
  systemInstruction?: string;
  history?: ChatTurnPayload[];
  message: string;
}

export interface GeminiChatResponsePayload {
  ok: boolean;
  status: number;
  model: string;
  text?: string;
  error?: string;
  totalTokens?: number;
}

export interface FreeGeminiChatModelOption {
  id: string;
  name: string;
  description: Record<Language, string>;
  isFree: true;
}

export const FREE_GEMINI_CHAT_MODELS: FreeGeminiChatModelOption[] = [
  {
    id: 'gemini-2.5-flash',
    name: 'Gemini 2.5 Flash (Free)',
    description: {
      ar: 'سريع ومجاني للدردشة التجارية والردود الذكية.',
      fr: 'Rapide et gratuit pour les réponses commerciales.',
      en: 'Fast free-tier model for commerce chat and drafting.',
    },
    isFree: true,
  },
  {
    id: 'gemini-2.5-flash-lite',
    name: 'Gemini 2.5 Flash Lite (Free)',
    description: {
      ar: 'خفيف ومناسب للاستجابات القصيرة والسريعة.',
      fr: 'Léger et rapide pour les tâches courtes.',
      en: 'Lightweight free-tier model for low-latency replies.',
    },
    isFree: true,
  },
  {
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen (Free)',
    description: {
      ar: 'سريع ومجاني للدردشة التجارية والردود الذكية.',
      fr: 'Rapide et gratuit pour les réponses commerciales.',
      en: 'Fast free-tier model for commerce chat and drafting.',
    },
    isFree: true,
  },
  {
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash Lite (Free)',
    description: {
      ar: 'خفيف ومناسب للاستجابات القصيرة والسريعة.',
      fr: 'Léger et rapide pour les tâches courtes.',
      en: 'Lightweight free-tier model for low-latency replies.',
    },
    isFree: true,
  },
];

export interface GeminiChatRolePreset {
  id: string;
  label: Record<Language, string>;
  systemInstruction: string;
}

export const GEMINI_CHAT_ROLE_PRESETS: GeminiChatRolePreset[] = [
  {
    id: 'sales_assistant',
    label: {
      ar: 'مساعد مبيعات بالدارجة والعربية',
      fr: 'Assistant Ventes',
      en: 'Commerce Sales Assistant',
    },
    systemInstruction:
      'You are an e-commerce sales assistant fluent in Algerian Darija, Arabic, French, and English. Be polite, concise, and never invent prices or policies.',
  },
  {
    id: 'copywriter',
    label: {
      ar: 'كاتب إعلانات ووصف منتجات',
      fr: 'Rédacteur Produit',
      en: 'Product Copywriter',
    },
    systemInstruction:
      'Write clear, honest, conversion-friendly product descriptions and social captions without exaggerated claims.',
  },
  {
    id: 'support_agent',
    label: {
      ar: 'دعم العملاء وحل الاعتراضات',
      fr: 'Support Client',
      en: 'Customer Support Specialist',
    },
    systemInstruction:
      'Handle customer questions, delivery inquiries, and post-purchase issues calmly and professionally.',
  },
];

const ALLOWED_FREE_GEMINI_MODEL_IDS = new Set(FREE_GEMINI_CHAT_MODELS.map((m) => m.id));

export function isAllowedFreeChatModel(modelId: string | undefined | null): boolean {
  if (!modelId || typeof modelId !== 'string') return false;
  return ALLOWED_FREE_GEMINI_MODEL_IDS.has(modelId.trim());
}

export function normalizeChatHistory(
  history: Array<{ role?: string; text?: string } | null | undefined> | undefined
): ChatTurnPayload[] {
  if (!Array.isArray(history)) return [];
  return history
    .filter(
      (item): item is { role?: string; text: string } =>
        Boolean(item && typeof item.text === 'string' && item.text.trim().length > 0)
    )
    .slice(-20)
    .map((item) => ({
      role: item.role === 'model' ? 'model' : 'user',
      text: item.text.trim().slice(0, 4000),
    }));
}

export function formatGeminiClientError(
  status: number,
  rawError: string,
  language: Language
): string {
  const clean = (rawError || '').trim();
  const isQuota = status === 429 || /RESOURCE_EXHAUSTED|QUOTA|429/i.test(clean);
  if (isQuota) {
    if (language === 'ar') {
      return 'تم بلوغ حد الحصة المجانية (429 / RESOURCE_EXHAUSTED). يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.';
    }
    if (language === 'fr') {
      return 'Limite du quota gratuit atteinte (429). Veuillez réessayer dans un instant.';
    }
    return 'Free-tier quota limit reached (429). Please wait briefly and try again.';
  }
  if (status === 401 || status === 403) {
    if (language === 'ar') {
      return clean || 'يرجى تسجيل الدخول أو التحقق من صلاحية الجلسة (401/403).';
    }
    return clean || 'Authentication or permission check failed.';
  }
  return clean || (language === 'ar' ? 'تعذر إتمام طلب الذكاء الاصطناعي.' : 'AI request failed.');
}
