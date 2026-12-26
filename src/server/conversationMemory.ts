import type {
  Conversation,
  ConversationOrderDraft,
  DeliveryArea,
  Language,
  Message,
  Product,
} from '../shared/types';
import { getServerDoc, setServerDoc } from './firestoreRest';
export { canAutoConfirmOrder, shouldAutoConfirmOrder, isAutoConfirmEligible, autoConfirmEligible, isValidAlgerianPhone } from '../shared/orderLogic';

const CONVERSATION_MEMORY_COLLECTION = 'conversationMemories';

export interface MemoryCorrection {
  at: string;
  field: 'product' | 'quantity' | 'color' | 'size' | 'wilaya' | 'phone' | 'name' | 'address' | 'delivery';
  previous?: string;
  next: string;
  text: string;
}

export interface ConversationMemory {
  businessId: string;
  conversationId: string;
  customerName?: string;
  phone?: string;
  wilaya?: string;
  municipality?: string;
  address?: string;
  selectedProductId?: string;
  selectedProductName?: string;
  sku?: string;
  quantity?: number;
  color?: string;
  size?: string;
  variant?: string;
  deliveryPreference?: 'home' | 'office';
  matchedAreaName?: string;
  corrections: MemoryCorrection[];
  orderDraft?: ConversationOrderDraft;
  summary?: string;
  lastNotifiedDraftSignature?: string;
  updatedAt: string;
}

export function emptyConversationMemory(businessId: string, conversationId: string): ConversationMemory {
  return {
    businessId,
    conversationId,
    corrections: [],
    updatedAt: new Date().toISOString(),
  };
}

function fold(input: string): string {
  return (input || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');
}

function compact(input: string): string {
  return fold(input).replace(/[^\p{L}\p{N}]+/gu, '');
}

function matchProduct(text: string, products: Product[] | undefined): Product | undefined {
  const folded = fold(text);
  const comp = compact(text);
  if (!folded.trim()) return undefined;
  const found = (products ?? []).filter((p) => {
    const name = fold((p.name || '').trim());
    const compactName = compact(p.name || '');
    const sku = fold((p.sku || '').trim());
    const compactSku = compact(p.sku || '');
    if (name.length >= 3 && folded.includes(name)) return true;
    if (compactName.length >= 3 && comp.includes(compactName)) return true;
    if (sku.length >= 3 && folded.includes(sku)) return true;
    if (compactSku.length >= 3 && comp.includes(compactSku)) return true;
    return false;
  });
  return found[0];
}

const KNOWN_WILAYAS: { code: string; ar: string; fr: string }[] = [
  { code: '01', ar: 'أدرار', fr: 'Adrar' },
  { code: '02', ar: 'الشلف', fr: 'Chlef' },
  { code: '03', ar: 'الأغواط', fr: 'Laghouat' },
  { code: '04', ar: 'أم البواقي', fr: 'Oum El Bouaghi' },
  { code: '05', ar: 'باتنة', fr: 'Batna' },
  { code: '06', ar: 'بجاية', fr: 'Béjaïa' },
  { code: '07', ar: 'بسكرة', fr: 'Biskra' },
  { code: '08', ar: 'بشار', fr: 'Béchar' },
  { code: '09', ar: 'البليدة', fr: 'Blida' },
  { code: '10', ar: 'البويرة', fr: 'Bouira' },
  { code: '11', ar: 'تمنراست', fr: 'Tamanrasset' },
  { code: '12', ar: 'تبسة', fr: 'Tébessa' },
  { code: '13', ar: 'تلمسان', fr: 'Tlemcen' },
  { code: '14', ar: 'تيارت', fr: 'Tiaret' },
  { code: '15', ar: 'تيزي وزو', fr: 'Tizi Ouzou' },
  { code: '16', ar: 'الجزائر', fr: 'Alger' },
  { code: '17', ar: 'الجلفة', fr: 'Djelfa' },
  { code: '18', ar: 'جيجل', fr: 'Jijel' },
  { code: '19', ar: 'سطيف', fr: 'Sétif' },
  { code: '20', ar: 'سعيدة', fr: 'Saïda' },
  { code: '21', ar: 'سكيكدة', fr: 'Skikda' },
  { code: '22', ar: 'سيدي بلعباس', fr: 'Sidi Bel Abbès' },
  { code: '23', ar: 'عنابة', fr: 'Annaba' },
  { code: '24', ar: 'قالمة', fr: 'Guelma' },
  { code: '25', ar: 'قسنطينة', fr: 'Constantine' },
  { code: '26', ar: 'المدية', fr: 'Médéa' },
  { code: '27', ar: 'مستغانم', fr: 'Mostaganem' },
  { code: '28', ar: "المسيلة", fr: "M'Sila" },
  { code: '29', ar: 'معسكر', fr: 'Mascara' },
  { code: '30', ar: 'ورقلة', fr: 'Ouargla' },
  { code: '31', ar: 'وهران', fr: 'Oran' },
  { code: '32', ar: 'البيض', fr: 'El Bayadh' },
  { code: '33', ar: 'إليزي', fr: 'Illizi' },
  { code: '34', ar: 'برج بوعريريج', fr: 'Bordj Bou Arréridj' },
  { code: '35', ar: 'بومرداس', fr: 'Boumerdès' },
  { code: '36', ar: 'الطارف', fr: 'El Tarf' },
  { code: '37', ar: 'تندوف', fr: 'Tindouf' },
  { code: '38', ar: 'تيسمسيلت', fr: 'Tissemsilt' },
  { code: '39', ar: 'الوادي', fr: 'El Oued' },
  { code: '40', ar: 'خنشلة', fr: 'Khenchela' },
  { code: '41', ar: 'سوق أهراس', fr: 'Souk Ahras' },
  { code: '42', ar: 'تيبازة', fr: 'Tipaza' },
  { code: '43', ar: 'ميلة', fr: 'Mila' },
  { code: '44', ar: 'عين الدفلى', fr: 'Aïn Defla' },
  { code: '45', ar: 'النعامة', fr: 'Naâma' },
  { code: '46', ar: 'عين تموشنت', fr: 'Aïn Témouchent' },
  { code: '47', ar: 'غرداية', fr: 'Ghardaïa' },
  { code: '48', ar: 'غليزان', fr: 'Relizane' },
  { code: '49', ar: 'تيميمون', fr: 'Timimoun' },
  { code: '50', ar: 'برج باجي مختار', fr: 'Bordj Badji Mokhtar' },
  { code: '51', ar: 'أولاد جلال', fr: 'Ouled Djellal' },
  { code: '52', ar: 'بني عباس', fr: 'Béni Abbès' },
  { code: '53', ar: 'عين صالح', fr: 'In Salah' },
  { code: '54', ar: 'عين قزام', fr: 'In Guezzam' },
  { code: '55', ar: 'تقرت', fr: 'Touggourt' },
  { code: '56', ar: 'جانت', fr: 'Djanet' },
  { code: '57', ar: "المغير", fr: 'El M\'Ghair' },
  { code: '58', ar: 'المنيعة', fr: 'El Menia' },
];

function extractPhone(text: string): string | undefined {
  const intl = /(?:\+|00)?213[\s.-]?\(?0?\)?[\s.-]?([5-7])(?:[\s.-]?\d){8}\b/.exec(text);
  if (intl) return `0${intl[1]}${intl[0].replace(/\D/g, '').slice(-8)}`;
  const local = /\b(0?[5-7])(?:[\s.-]?\d){8}\b/.exec(text);
  if (local) {
    const digits = local[0].replace(/\D/g, '').slice(-10);
    return digits.length === 10 ? digits : `0${digits.slice(-9)}`;
  }
  return undefined;
}

const NAME_STOPWORDS = new Set([
  'من', 'في', 'و', 'او', 'أو', 'نحب', 'نريد', 'بغيت', 'رقم', 'هاتفي', 'هاتف', 'الولاية',
  'سطيف', 'الجزائر', 'وهران', 'قسنطينة', 'عنابة', 'باتنة', 'بجاية', 'تلمسان', 'تيارت',
  'البليدة', 'بليدة', 'جيجل', 'سكيكدة', 'مستغانم', 'ورقلة', 'غرداية', 'الطلب', 'طلب',
  'de', 'du', 'des', 'je', 'j', 'mon', 'ma', 'mes', 'et', 'à', 'a', 'au', 'aux',
  'i', 'am', 'my', 'name', 'is', 'from', 'in', 'the', 'and',
]);

function extractCustomerName(text: string): string | undefined {
  const patterns = [
    /(?:اسمي|اسمى|سميتي|الاسم\s*هو|الاسم)\s*[: ]\s*([\p{L}][\p{L}'’-]*(?:\s+[\p{L}][\p{L}'’-]*){0,2})/u,
    /(?:je\s+m['’]?appelle|mon\s+nom\s+est)\s+([\p{L}][\p{L}'’-]*(?:\s+[\p{L}][\p{L}'’-]*){0,2})/iu,
    /(?:my\s+name\s+is)\s+([\p{L}][\p{L}'’-]*(?:\s+[\p{L}][\p{L}'’-]*){0,2})/iu,
  ];
  for (const pattern of patterns) {
    const m = pattern.exec(text);
    if (!m) continue;
    const words = m[1].trim().split(/\s+/);
    const kept: string[] = [];
    for (const w of words) {
      if (NAME_STOPWORDS.has(w.toLowerCase()) || /^\d+$/.test(w)) break;
      kept.push(w);
      if (kept.length >= 2) break;
    }
    if (kept.length > 0) return kept.join(' ');
  }
  return undefined;
}

function extractWilaya(
  text: string,
  deliveryAreas: DeliveryArea[] | undefined
): { wilaya?: string; matchedArea?: DeliveryArea } {
  const folded = fold(text);
  for (const area of deliveryAreas ?? []) {
    const areaFold = fold(area.name || '');
    const tokens = areaFold
      .replace(/[()]/g, ' ')
      .split(/[\s/,،-]+/)
      .filter((t) => t.length >= 3 && !/^\d+$/.test(t));
    if (areaFold.length >= 3 && folded.includes(areaFold)) {
      return { wilaya: area.name, matchedArea: area };
    }
    if (tokens.some((t) => folded.includes(t))) {
      return { wilaya: area.name, matchedArea: area };
    }
  }
  for (const w of KNOWN_WILAYAS) {
    if (folded.includes(fold(w.ar)) || folded.includes(fold(w.fr))) {
      const area = (deliveryAreas ?? []).find(
        (a) => fold(a.name || '').includes(fold(w.ar)) || fold(a.name || '').includes(fold(w.fr))
      );
      return { wilaya: w.ar, matchedArea: area };
    }
  }
  // Free-text "من X" is accepted only when X really is a known wilaya or delivery area,
  // so product names like "من دمية" are never mistaken for a wilaya.
  const m = /(?:من ولاية|ولاية|من|wilaya\s+de)\s+([\p{L}]{3,}(?:\s+[\p{L}]{3,})?)/iu.exec(text);
  if (m) {
    const candidate = m[1].trim();
    if (!NAME_STOPWORDS.has(candidate.toLowerCase())) {
      const area = (deliveryAreas ?? []).find((a) => fold(a.name).includes(fold(candidate)));
      if (area) return { wilaya: area.name, matchedArea: area };
      const known = KNOWN_WILAYAS.find(
        (w) => fold(w.ar).includes(fold(candidate)) || fold(w.fr).includes(fold(candidate))
      );
      if (known) return { wilaya: known.ar };
    }
  }
  return {};
}

function extractMunicipality(text: string): string | undefined {
  const m = /(?:بلدية|دائرة|commune\s+de|commune|municipalit[eé])\s*[: ]\s*([\p{L}][\p{L}'’-]*(?:\s+[\p{L}][\p{L}'’-]*)?)/iu.exec(
    text
  );
  if (!m) return undefined;
  const value = m[1].trim();
  return value.length >= 2 ? value : undefined;
}

function extractAddress(text: string): string | undefined {
  const m = /(?:العنوان|عنواني|نسكن\s+في|نسكن\s+ب|adresse|address|mon\s+adresse)\s*[:،, ]\s*([^\n.!؟?،,]{3,80})/iu.exec(
    text
  );
  if (m) {
    const value = m[1].trim();
    if (value.length >= 3) return value;
  }
  const landmark = /(?:حي|شارع|طريق|نهج|quartier|rue|cit[eé])\s+[^\n.!؟?،,]{2,60}/iu.exec(text);
  return landmark ? landmark[0].trim() : undefined;
}

const ARABIC_DIGITS: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
};

function normalizeDigits(text: string): string {
  return text.replace(/[٠-٩]/g, (d) => ARABIC_DIGITS[d] || d);
}

function extractQuantity(text: string): number | undefined {
  const cleaned = normalizeDigits(text)
    .replace(/(?:\+|00)?213[\s.-]?\(?0?\)?[\s.-]?[5-7](?:[\s.-]?\d){8}\b/g, ' ')
    .replace(/\b0[5-7](?:[\s.-]?\d){8}\b/g, ' ')
    .replace(/\b[A-Za-z]{2,}-\d+\b/g, ' ');
  const digit = /(?:^|[^\d])(\d{1,4})(?:\s*(?:حبة|حبات|قطعة|قطع|زوج|pcs?|pi[eè]ces?|unit[eé]s?|pieces?))?(?=[^\d]|$)/i.exec(
    cleaned
  );
  if (digit) {
    const n = Number(digit[1]);
    if (Number.isFinite(n) && n >= 1 && n <= 999) return n;
  }
  const folded = fold(cleaned);
  const words: [RegExp, number][] = [
    [/(واحد|وحدة|وحده|حبة واحدة|حبه وحده)/, 1],
    [/(زوج|زوجه|اثنين|اثنان|جوج)/, 2],
    [/(ثلاثة|ثلاث|تلاتة|تلاته)/, 3],
    [/(أربعة|اربعة|اربعه|ربعة)/, 4],
    [/(خمسة|خمسه|خمس)/, 5],
    [/(ستة|سته|ست)/, 6],
    [/(سبعة|سبعه|سبع)/, 7],
    [/(ثمانية|ثمانيه|ثمنية)/, 8],
    [/(تسعة|تسعه|تسع)/, 9],
    [/(عشرة|عشره|عشر)/, 10],
  ];
  for (const [pattern, value] of words) {
    if (pattern.test(folded)) return value;
  }
  return undefined;
}

function hasOrderIntent(text: string): boolean {
  const folded = fold(text);
  if (/(نحب|نطلب|نريد|بغيت|بغينا|اشتري|أشتري|اطلب|خليهم|خليها|بدلهم|بدلها|commande|commander|je veux|i want|\bbuy\b|\bacheter\b|\border\b)/i.test(folded)) {
    return true;
  }
  // Order confirmation wording must also create/keep the draft so the owner can approve it.
  if (/(أكد|اكد|أكدي|اكدي|تأكيد|تاكيد|مؤكد|موكد|confirm|confirme|confirmer|valide|valider|validation)/i.test(folded)) {
    return true;
  }
  return /\b(n7eb|n7ebou|bghit|commander|commande|order|confirm|confirme|confirmer|valider)\b/i.test(folded);
}

function hasCorrectionIntent(text: string): boolean {
  return /(بدل|بدلي|بدلهم|بدلها|خليهم|خليها|غيرها|غير|صحح|تصحيح|plutôt|plutot|change|instead|correction)/i.test(
    fold(text)
  );
}

function extractVariant(
  text: string,
  product: Product | undefined
): { color?: string; size?: string } {
  if (!product) return {};
  const folded = fold(text);
  const color = (product.colors ?? []).find((c) => c && folded.includes(fold(c)));
  const size = (product.sizes ?? []).find((s) => {
    if (!s) return false;
    const escaped = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'iu').test(text);
  });
  return { color, size };
}

function extractDeliveryPreference(text: string): 'home' | 'office' | undefined {
  const folded = fold(text);
  if (/(مكتب|stop\s*desk|bureau|pickup|استلام من|نستلم)/i.test(folded)) return 'office';
  if (/(المنزل|للبيت|للدار|domicile|home|adresse|title)/i.test(folded)) return 'home';
  return undefined;
}

/** Rebuilds structured order draft values from memory + latest customer text. */
function buildDraft(params: {
  memory: ConversationMemory;
  product?: Product;
  deliveryAreas?: DeliveryArea[];
  matchedArea?: DeliveryArea;
  now: string;
}): ConversationOrderDraft | undefined {
  const { memory, product, deliveryAreas, matchedArea, now } = params;
  if (!product) return undefined;
  const quantity = Math.max(1, Math.min(999, memory.quantity || 1));
  const unitPrice =
    product.salePrice && product.salePrice > 0 && product.salePrice < product.price
      ? product.salePrice
      : product.price;
  const subtotal = Math.round(unitPrice * quantity * 100) / 100;
  const area = matchedArea;
  const deliveryFee = area ? Math.max(0, Number(area.fee) || 0) : 0;
  const total = Math.round((subtotal + deliveryFee) * 100) / 100;

  const missingFields: ConversationOrderDraft['missingFields'] = [];
  if (!product) missingFields.push('product');
  if (!memory.customerName) missingFields.push('name');
  if (!memory.phone) missingFields.push('phone');
  if (!memory.wilaya) missingFields.push('wilaya');

  const readyForApproval = missingFields.length === 0;
  return {
    draftId: `draft_${memory.conversationId}`,
    status: readyForApproval ? 'ready_for_approval' : 'collecting',
    productId: product.id,
    productName: product.name,
    sku: product.sku,
    variant: memory.variant,
    quantity,
    unitPrice,
    subtotal,
    deliveryFee,
    total,
    customerName: memory.customerName,
    phone: memory.phone,
    wilaya: memory.wilaya,
    municipality: memory.municipality,
    address: memory.address,
    missingFields,
    readyForApproval,
    updatedAt: now,
  };
}

/**
 * Derives persisted conversation memory and a server-priced order draft from
 * customer messages, keeping corrections (quantity/product changes) instead of
 * asking again or duplicating data.
 */
export function deriveConversationMemory(params: {
  businessId: string;
  conversationId: string;
  previous?: ConversationMemory;
  messages: Pick<Message, 'senderType' | 'text'>[];
  products?: Product[];
  deliveryAreas?: DeliveryArea[];
  now?: string;
}): { memory: ConversationMemory; draftChanged: boolean } {
  const now = params.now || new Date().toISOString();
  const prev = params.previous
    ? { ...params.previous, corrections: [...(params.previous.corrections || [])] }
    : emptyConversationMemory(params.businessId, params.conversationId);
  const customerTexts = (params.messages || [])
    .filter((m) => m.senderType === 'customer' && typeof m.text === 'string')
    .map((m) => m.text);
  const fullText = customerTexts.join('\n');
  const foldedAll = fold(fullText);
  if (!foldedAll.trim()) {
    const prevSig = prev.orderDraft
      ? `${prev.orderDraft.productId}:${prev.orderDraft.quantity}:${prev.orderDraft.total}:${prev.orderDraft.readyForApproval}`
      : '';
    return { memory: { ...prev, updatedAt: now }, draftChanged: false };
  }

  const memory: ConversationMemory = {
    ...prev,
    businessId: params.businessId,
    conversationId: params.conversationId,
    updatedAt: now,
  };
  const pushCorrection = (
    field: MemoryCorrection['field'],
    previousValue: string | undefined,
    nextValue: string,
    text: string
  ) => {
    if (previousValue && previousValue !== nextValue) {
      memory.corrections = [
        ...(memory.corrections || []).slice(-19),
        { at: now, field, previous: previousValue, next: nextValue, text: text.slice(0, 200) },
      ];
    }
  };

  // Scalar facts can be corrected by later messages: scan chronological order.
  for (const raw of customerTexts) {
    const text = raw.replace(/^\[[^\]]*\]\s*/g, '').trim();
    if (!text) continue;

    const phone = extractPhone(text);
    if (phone) {
      pushCorrection('phone', memory.phone, phone, text);
      memory.phone = phone;
    }
    const name = extractCustomerName(text);
    if (name) {
      pushCorrection('name', memory.customerName, name, text);
      memory.customerName = name;
    }
    const { wilaya, matchedArea } = extractWilaya(text, params.deliveryAreas);
    if (wilaya) {
      pushCorrection('wilaya', memory.wilaya, wilaya, text);
      memory.wilaya = wilaya;
      if (matchedArea) memory.matchedAreaName = matchedArea.name;
    }
    const municipality = extractMunicipality(text);
    if (municipality) memory.municipality = municipality;
    const address = extractAddress(text);
    if (address) {
      pushCorrection('address', memory.address, address, text);
      memory.address = address;
    }
    const pref = extractDeliveryPreference(text);
    if (pref) memory.deliveryPreference = pref;

    const mentionedProduct = matchProduct(text, params.products);
    if (mentionedProduct) {
      const prevId = memory.selectedProductId;
      if (prevId && prevId !== mentionedProduct.id) {
        pushCorrection('product', prevId, mentionedProduct.id, text);
      }
      memory.selectedProductId = mentionedProduct.id;
      memory.selectedProductName = mentionedProduct.name;
      memory.sku = mentionedProduct.sku;
    }

    const explicitQuantity = extractQuantity(text);
    const correctionIntent = hasCorrectionIntent(text);
    if (explicitQuantity) {
      const changed = typeof memory.quantity === 'number' && memory.quantity !== explicitQuantity;
      if (changed || correctionIntent || hasOrderIntent(text) || mentionedProduct) {
        if (changed) pushCorrection('quantity', String(memory.quantity), String(explicitQuantity), text);
        memory.quantity = explicitQuantity;
      }
    }
  }

  // Keep only products that still exist in the catalog (cross-merchant safety).
  if (memory.selectedProductId) {
    const product = (params.products ?? []).find((p) => p.id === memory.selectedProductId);
    if (!product) {
      memory.selectedProductId = undefined;
      memory.selectedProductName = undefined;
      memory.sku = undefined;
    }
  }

  const selectedProduct =
    (memory.selectedProductId
      ? (params.products ?? []).find((p) => p.id === memory.selectedProductId)
      : undefined) || matchProduct(fullText, params.products);
  if (selectedProduct) {
    // Latest mentioned variant wins; the most recent customer text is checked first.
    for (let i = customerTexts.length - 1; i >= 0; i -= 1) {
      const variant = extractVariant(customerTexts[i], selectedProduct);
      if (variant.color && !memory.color) memory.color = variant.color;
      if (variant.size && !memory.size) memory.size = variant.size;
      if (variant.color || variant.size) break;
    }
    const variantParts = [memory.size, memory.color].filter(Boolean);
    memory.variant = variantParts.length > 0 ? variantParts.join(' / ') : memory.variant;
  }

  const matchedArea =
    (params.deliveryAreas ?? []).find((a) => a.name === memory.matchedAreaName) ||
    (params.deliveryAreas ?? []).find((a) => a.name === memory.wilaya);

  const intentSeen =
    Boolean(prev.orderDraft) ||
    customerTexts.some((t) => hasOrderIntent(t) || hasCorrectionIntent(t));
  const shouldHaveDraft = Boolean(selectedProduct) && intentSeen;

  const prevSignature = prev.orderDraft
    ? `${prev.orderDraft.productId}:${prev.orderDraft.quantity}:${prev.orderDraft.total}:${prev.orderDraft.readyForApproval}:${(prev.orderDraft.missingFields || []).join(',')}`
    : '';

  if (shouldHaveDraft && selectedProduct) {
    memory.orderDraft = buildDraft({
      memory,
      product: selectedProduct,
      deliveryAreas: params.deliveryAreas,
      matchedArea,
      now,
    });
  } else {
    memory.orderDraft = undefined;
  }

  const draft = memory.orderDraft;
  const summaryParts: string[] = [];
  if (memory.customerName) summaryParts.push(`name: ${memory.customerName}`);
  if (memory.phone) summaryParts.push(`phone: ${memory.phone}`);
  if (memory.wilaya) summaryParts.push(`wilaya: ${memory.wilaya}`);
  if (memory.municipality) summaryParts.push(`municipality: ${memory.municipality}`);
  if (memory.address) summaryParts.push(`address: ${memory.address}`);
  if (memory.selectedProductName) {
    summaryParts.push(
      `product: ${memory.selectedProductName}${memory.sku ? ` (SKU ${memory.sku})` : ''}`
    );
  }
  if (memory.quantity) summaryParts.push(`quantity: ${memory.quantity}`);
  if (memory.variant) summaryParts.push(`variant: ${memory.variant}`);
  if (memory.deliveryPreference) summaryParts.push(`delivery preference: ${memory.deliveryPreference}`);
  if (draft) {
    summaryParts.push(
      `draft subtotal ${draft.subtotal}, delivery ${draft.deliveryFee}, total ${draft.total}, status ${draft.status}`
    );
  }
  memory.summary = summaryParts.join('; ');

  const nextSignature = draft
    ? `${draft.productId}:${draft.quantity}:${draft.total}:${draft.readyForApproval}:${(draft.missingFields || []).join(',')}`
    : '';
  return { memory, draftChanged: nextSignature !== prevSignature };
}

export function hasFinalSummaryWithTotal(text: string | undefined): boolean {
  if (!text) return false;
  if (!/\d/.test(text)) return false;
  const folded = fold(text);
  return /(مجموع|total|سعر|price|المبلغ|cost|DZD|EUR|USD|MAD|TND|SAR|AED)/i.test(folded + ' ' + text);
}

export function hasExplicitOrderConfirmation(text: string | undefined): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (/[?؟]/.test(trimmed)) return false;
  const folded = fold(trimmed);
  // Reject negation and refusal words anywhere in the message.
  if (/(^|[\s,،.!?])(لا|لم|لن|غير|ما|ليس|لست|not|no|never|non|ne|pas)([\s,،.!?]|$)/i.test(folded)) {
    return false;
  }
  // The whole message must be a short, clear confirmation.
  if (trimmed.length > 80) return false;
  const keywords = /(نعم|أكد|اكد|تأكيد|تاكيد|confirm|confirme|confirmer|valide|valider|oui|yes|تمام|موافق|^ok$)/i;
  if (!keywords.test(folded)) return false;
  // Reject messages that are mostly other words (e.g. "facebook").
  const stripped = folded.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const tokens = stripped.split(/\s+/).filter(Boolean);
  const allowedTokens = new Set([
    'نعم', 'أكد', 'اكد', 'تأكيد', 'تاكيد', 'confirm', 'confirme', 'confirmer',
    'valide', 'valider', 'oui', 'yes', 'تمام', 'موافق', 'ok', 'و', 'and', 'et',
    'طلبيتي', 'طلب', 'طلبتي', 'order', 'my', 'the',
  ]);
  if (tokens.some((t) => !allowedTokens.has(t))) return false;
  return true;
}

export function buildConversationMemoryPrompt(
  memory: ConversationMemory | undefined,
  autoConfirmEnabled: boolean = false
): string {
  if (!memory || !memory.summary) return '';
  const lines: string[] = [
    'Persistent conversation memory (facts already given earlier in this conversation):',
    memory.summary,
  ];
  const draft = memory.orderDraft;
  if (draft) {
    lines.push(
      `Order draft: ${draft.productName}${draft.sku ? ` (${draft.sku})` : ''} × ${draft.quantity}${
        draft.variant ? ` [${draft.variant}]` : ''
      } | subtotal ${draft.subtotal}, delivery ${draft.deliveryFee}, total ${draft.total} | ${
        draft.readyForApproval
          ? 'READY for merchant approval'
          : `still missing: ${draft.missingFields.join(', ')}`
      }.`
    );
  }
  const recentCorrections = (memory.corrections || []).slice(-3);
  if (recentCorrections.length > 0) {
    lines.push(
      `Customer corrections (always use the latest value): ${recentCorrections
        .map((c) => `${c.field}: ${c.previous || '—'} → ${c.next}`)
        .join('; ')}`
    );
  }
  lines.push(
    autoConfirmEnabled
      ? 'Rules: NEVER ask again for any detail listed above (name, phone, wilaya, quantity, product, address). If the customer changes quantity, product, or address, accept the new value and update the draft. Ask for only ONE missing detail at a time. Do not repeat the product description unless the customer asks. This store has auto-confirm enabled: when the customer confirms the order (تأكيد / confirm / valider) and all details are complete, the order is confirmed automatically. Tell the customer briefly that the order is confirmed. Do not say the owner will confirm it.'
      : 'Rules: NEVER ask again for any detail listed above (name, phone, wilaya, quantity, product, address). If the customer changes quantity, product, or address, accept the new value and update the draft. Ask for only ONE missing detail at a time. Do not repeat the product description unless the customer asks. When the customer confirms the order (تأكيد / confirm / valider), say briefly that the order is registered and the store owner will confirm it — never say the order is already confirmed. When the draft is ready, confirm briefly that the order draft is ready for the store owner to review — do not claim it is confirmed.'
  );
  return lines.join('\n');
}

export async function getConversationMemory(
  businessId: string,
  conversationId: string
): Promise<ConversationMemory | undefined> {
  const doc = await getServerDoc<ConversationMemory>(CONVERSATION_MEMORY_COLLECTION, conversationId).catch(
    () => null
  );
  if (!doc || doc.businessId !== businessId) return undefined;
  return doc;
}

export async function saveConversationMemory(memory: ConversationMemory): Promise<void> {
  await setServerDoc(CONVERSATION_MEMORY_COLLECTION, memory.conversationId, memory);
}

/**
 * Loads memory, folds every customer message into it, persists it, and attaches
 * the fresh order draft to the conversation.
 */
export async function refreshConversationMemory(params: {
  businessId: string;
  conversation: Conversation;
  products?: Product[];
  deliveryAreas?: DeliveryArea[];
}): Promise<{ memory: ConversationMemory; draftBecameReady: boolean; draftChanged: boolean }> {
  const previous = await getConversationMemory(params.businessId, params.conversation.id);
  const { memory, draftChanged } = deriveConversationMemory({
    businessId: params.businessId,
    conversationId: params.conversation.id,
    previous,
    messages: params.conversation.messages || [],
    products: params.products,
    deliveryAreas: params.deliveryAreas,
  });
  await saveConversationMemory(memory).catch(() => {});
  params.conversation.orderDraft = memory.orderDraft;
  const draftBecameReady =
    Boolean(memory.orderDraft?.readyForApproval) && previous?.orderDraft?.readyForApproval !== true;
  return { memory, draftBecameReady, draftChanged };
}

export function orderDraftSignature(draft: ConversationOrderDraft | undefined): string {
  if (!draft) return '';
  return `${draft.draftId}:${draft.productId}:${draft.quantity}:${draft.total}:${draft.readyForApproval}:${(draft.missingFields || []).join(',')}`;
}

/** Human-friendly draft summary used in merchant notifications. */
export function describeOrderDraft(draft: ConversationOrderDraft | undefined, language: Language = 'ar'): string {
  if (!draft) return '';
  if (language === 'ar') {
    return `${draft.productName}${draft.sku ? ` (${draft.sku})` : ''} × ${draft.quantity} — المجموع ${draft.total}`;
  }
  if (language === 'fr') {
    return `${draft.productName}${draft.sku ? ` (${draft.sku})` : ''} × ${draft.quantity} — total ${draft.total}`;
  }
  return `${draft.productName}${draft.sku ? ` (${draft.sku})` : ''} × ${draft.quantity} — total ${draft.total}`;
}
