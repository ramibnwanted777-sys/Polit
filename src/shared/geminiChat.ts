import type { GeminiChatModelId, Language } from './types';

export interface GeminiChatModelInfo {
  id: GeminiChatModelId;
  label: Record<Language, string>;
  badge: Record<Language, string>;
  description: Record<Language, string>;
}

export const FREE_GEMINI_CHAT_MODELS: GeminiChatModelInfo[] = [
  {
    id: 'gemini-4-hydrogen',
    label: {
      ar: 'Gemini 4 Hydrogen — للمهام العامة والاستراتيجية',
      fr: 'Gemini 4 Hydrogen — Tâches générales',
      en: 'Gemini 4 Hydrogen — General Tasks',
    },
    badge: { ar: 'متوازن مجاني', fr: 'Équilibré Gratuit', en: 'Balanced Free' },
    description: {
      ar: 'النموذج الرئيسي المجاني للتحليل، كتابة المحتوى، وتخطيط المتجر.',
      fr: 'Modèle gratuit principal pour stratégie, rédaction et analyse boutique.',
      en: 'Default free model for store strategy, copywriting, and daily Q&A.',
    },
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: {
      ar: 'Gemini 3.5 Flash Lite — للاستجابات السريعة',
      fr: 'Gemini 3.5 Flash Lite — Réponses rapides',
      en: 'Gemini 3.5 Flash Lite — Fast Tasks',
    },
    badge: { ar: 'فائق السرعة', fr: 'Ultra Rapide', en: 'Fast' },
    description: {
      ar: 'مثالي للأجوبة السريعة وصياغة الردود القصيرة بأقل زمن انتظار.',
      fr: 'Idéal pour les réponses rapides et suggestions courtes.',
      en: 'Ideal for quick answers, short replies, and fast brainstorming.',
    },
  },
];

export interface GeminiRolePreset {
  id: string;
  label: Record<Language, string>;
  recommendedModel: GeminiChatModelId;
  systemInstruction: Record<Language, string>;
}

export const GEMINI_CHAT_ROLE_PRESETS: GeminiRolePreset[] = [
  {
    id: 'store_strategist',
    label: {
      ar: 'خبير نمو المتجر والمبيعات',
      fr: 'Stratège E-commerce',
      en: 'Store Growth Strategist',
    },
    recommendedModel: 'gemini-4-hydrogen',
    systemInstruction: {
      ar: 'أنت مستشار نمو متاجر إلكترونية محترف لمنصة OrderPilot AI. ساعد صاحب المتجر في زيادة المبيعات، تحسين تحويل المحادثات إلى طلبات، وتسعير المنتجات بأسلوب عملي ومباشر بالعربية.',
      fr: 'Vous êtes un stratège e-commerce expert pour OrderPilot AI. Aidez le marchand à augmenter les ventes et convertir ses conversations en commandes.',
      en: 'You are a senior e-commerce strategist for OrderPilot AI. Help the store owner improve conversion rates, pricing, and customer retention with concise, actionable advice.',
    },
  },
  {
    id: 'copywriter',
    label: {
      ar: 'كاتب إعلانات ووصف منتجات',
      fr: 'Rédacteur Marketing',
      en: 'Marketing Copywriter',
    },
    recommendedModel: 'gemini-4-hydrogen',
    systemInstruction: {
      ar: 'أنت كاتب محتوى تسويقي محترف للمتاجر العربية والخليجية والمغاربية. اكتب أوصاف منتجات جذابة ومنشورات فيسبوك وإنستغرام وإعلانات قصيرة مقنعة بدون مبالغات كاذبة.',
      fr: 'Vous êtes rédacteur e-commerce. Rédigez des fiches produits persuasives et des accroches sociales percutantes sans fausses promesses.',
      en: 'You are an e-commerce copywriter. Craft persuasive product descriptions, Facebook/Instagram captions, and ad hooks without misleading claims.',
    },
  },
  {
    id: 'support_coach',
    label: {
      ar: 'مدرب ردود خدمة العملاء',
      fr: 'Coach Support Client',
      en: 'Customer Support Coach',
    },
    recommendedModel: 'gemini-3.5-flash-lite',
    systemInstruction: {
      ar: 'أنت مدرب خدمة عملاء سريع وعملي. اقترح قوالب ردود مهذبة وواضحة لاستفسارات الأسعار، التوصيل، المرتجعات، والتعامل مع شكاوى العملاء باحترافية.',
      fr: 'Vous êtes coach support client rapide. Proposez des modèles de réponses polis et clairs pour prix, livraison, retours et réclamations.',
      en: 'You are a concise customer support coach. Draft polite, clear reply scripts for pricing, delivery times, returns, and handling complaints.',
    },
  },
  {
    id: 'general',
    label: {
      ar: 'مساعد ذكي عام',
      fr: 'Assistant Général',
      en: 'General Assistant',
    },
    recommendedModel: 'gemini-4-hydrogen',
    systemInstruction: {
      ar: 'أنت مساعد ذكاء اصطناعي دقيق ومفيد داخل لوحة تحكم OrderPilot AI. أجب بوضوح واختصار وبلغة المستخدم.',
      fr: 'Vous êtes un assistant IA clair et précis dans OrderPilot AI. Répondez de manière concise dans la langue de l’utilisateur.',
      en: 'You are a helpful, concise AI assistant inside OrderPilot AI. Respond clearly in the user’s language.',
    },
  },
];

export function isAllowedFreeChatModel(model: unknown): model is GeminiChatModelId {
  return model === 'gemini-4-hydrogen' || model === 'gemini-3.5-flash-lite';
}

export interface ChatTurnPayload {
  role: 'user' | 'model';
  text: string;
}

export function normalizeChatHistory(input: unknown, maxTurns = 24): ChatTurnPayload[] {
  if (!Array.isArray(input)) return [];
  const clean: ChatTurnPayload[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const rawRole = (item as { role?: unknown }).role;
    const rawText = (item as { text?: unknown }).text;
    const role: 'user' | 'model' = rawRole === 'model' ? 'model' : 'user';
    const text = typeof rawText === 'string' ? rawText.trim().slice(0, 6000) : '';
    if (!text) continue;
    clean.push({ role, text });
  }
  return clean.slice(-maxTurns);
}

export function formatGeminiClientError(
  status: number,
  rawError: string,
  language: Language
): string {
  const lower = (rawError || '').toLowerCase();
  if (
    status === 401 ||
    status === 403 ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid') ||
    lower.includes('not configured')
  ) {
    if (language === 'ar') {
      return 'خدمة Gemini غير متاحة مؤقتاً على الخادم لأن مفتاح التشغيل غير مفعّل. يرجى التواصل مع مسؤول المنصة.';
    }
    if (language === 'fr') {
      return 'Le service Gemini est indisponible sur le serveur car la clé API n’est pas configurée.';
    }
    return 'Gemini service is not configured on the server right now. Please contact your platform administrator.';
  }

  if (status === 429 || lower.includes('resource_exhausted') || lower.includes('quota')) {
    if (language === 'ar') {
      return 'تم بلوغ حد الاستخدام المؤقت لخدمة Gemini (429). يرجى الانتظار قليلاً والمحاولة مجدداً.';
    }
    if (language === 'fr') {
      return 'Limite temporaire de quota Gemini atteinte (429). Veuillez patienter puis réessayer.';
    }
    return 'Gemini temporary quota limit reached (429). Please wait briefly and try again.';
  }

  if (status === 404 || lower.includes('not_found')) {
    if (language === 'ar') {
      return 'النموذج المحدد غير متاح حالياً. جرّب التبديل بين gemini-4-hydrogen و gemini-3.5-flash-lite.';
    }
    return 'The requested Gemini model is unavailable. Try switching between gemini-4-hydrogen and gemini-3.5-flash-lite.';
  }

  return rawError || (language === 'ar' ? 'تعذر الاتصال بخدمة Gemini.' : 'Failed to reach Gemini API.');
}
