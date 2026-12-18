import type { Product } from './types';

export interface ExtractedImageProductAttributes {
  category: string;
  colors: string[];
  keywords: string[];
  description: string;
  confidence: number; // 0..1
}

export interface VisualCatalogMatch {
  product: Product;
  score: number; // 0..1
  matchedSignals: string[];
}

export interface VisualSearchMatchResult {
  ok: boolean;
  attributes: ExtractedImageProductAttributes;
  matches: VisualCatalogMatch[];
  lowConfidence: boolean;
  promptContext: string;
}

const COLOR_SYNONYMS: Record<string, string[]> = {
  black: ['black', 'noir', 'noire', 'أسود', 'اسود', 'كحل'],
  white: ['white', 'blanc', 'blanche', 'أبيض', 'ابيض', 'بيضاء'],
  blue: ['blue', 'bleu', 'bleue', 'navy', 'أزرق', 'ازرق', 'نيلي'],
  red: ['red', 'rouge', 'أحمر', 'احمر', 'حمراء'],
  green: ['green', 'vert', 'verte', 'أخضر', 'اخضر', 'خضراء'],
  beige: ['beige', 'cream', 'crème', 'بيج', 'كريمي'],
  brown: ['brown', 'marron', 'camel', 'بني', 'قهوي'],
  gray: ['gray', 'grey', 'gris', 'grise', 'رمادي', 'غري'],
  pink: ['pink', 'rose', 'وردي', 'غوز'],
  yellow: ['yellow', 'jaune', 'أصفر', 'اصفر'],
};

function expandColorAliases(rawColors: string[]): string[] {
  const expanded = new Set<string>();
  for (const raw of rawColors) {
    const clean = raw.trim().toLowerCase();
    if (!clean) continue;
    expanded.add(clean);
    for (const group of Object.values(COLOR_SYNONYMS)) {
      if (group.some((alias) => alias === clean || clean.includes(alias))) {
        for (const alias of group) expanded.add(alias);
      }
    }
  }
  return Array.from(expanded);
}

function tokenizeText(input: string): string[] {
  return (input || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]+/gu, ' ')
    .split(/[\s\-_/]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

export function normalizeExtractedImageAttributes(raw: unknown): ExtractedImageProductAttributes {
  let obj: Record<string, unknown> = {};
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object') {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      obj = { description: raw };
    }
  } else if (raw && typeof raw === 'object') {
    obj = raw as Record<string, unknown>;
  }

  const category = typeof obj.category === 'string' ? obj.category.trim().slice(0, 80) : '';
  const description =
    typeof obj.description === 'string' ? obj.description.trim().slice(0, 300) : '';

  const colors = Array.isArray(obj.colors)
    ? Array.from(
        new Set(
          obj.colors
            .filter((c): c is string => typeof c === 'string')
            .map((c) => c.trim().toLowerCase())
            .filter(Boolean)
        )
      ).slice(0, 8)
    : [];

  const keywords = Array.isArray(obj.keywords)
    ? Array.from(
        new Set(
          obj.keywords
            .filter((k): k is string => typeof k === 'string')
            .map((k) => k.trim().toLowerCase())
            .filter(Boolean)
        )
      ).slice(0, 16)
    : [];

  const rawConf = typeof obj.confidence === 'number' ? obj.confidence : Number(obj.confidence);
  const confidence = Number.isFinite(rawConf)
    ? Math.max(0, Math.min(1, rawConf))
    : category || keywords.length > 0 || description
    ? 0.65
    : 0.1;

  return {
    category,
    colors,
    keywords,
    description,
    confidence,
  };
}

export function matchCatalogProductsByVisualAttributes(
  products: Product[],
  attributes: ExtractedImageProductAttributes,
  options?: {
    maxResults?: number;
    hideOutOfStock?: boolean;
    minScore?: number;
    showPrices?: boolean;
  }
): VisualSearchMatchResult {
  const maxResults = Math.max(1, Math.min(options?.maxResults ?? 3, 5));
  const hideOutOfStock = options?.hideOutOfStock !== false;
  const minScore = options?.minScore ?? 0.22;
  const showPrices = options?.showPrices !== false;

  const eligibleProducts = (products || []).filter((p) => {
    if (!p || !p.name) return false;
    if (hideOutOfStock && (!p.available || p.stockQuantity <= 0)) return false;
    return true;
  });

  const expandedColors = expandColorAliases(attributes.colors);
  const queryKeywords = Array.from(
    new Set([
      ...attributes.keywords.flatMap((k) => tokenizeText(k)),
      ...tokenizeText(attributes.category),
      ...tokenizeText(attributes.description),
    ])
  ).slice(0, 24);

  if (eligibleProducts.length === 0 || (queryKeywords.length === 0 && expandedColors.length === 0)) {
    return {
      ok: false,
      attributes,
      matches: [],
      lowConfidence: true,
      promptContext:
        'Visual Product Search: The customer sent an image, but no confident in-stock catalog match could be confirmed. Do NOT guess or invent any product. Politely ask the customer for the product name, SKU, or more details.',
    };
  }

  const scored: VisualCatalogMatch[] = [];

  for (const product of eligibleProducts) {
    const matchedSignals: string[] = [];
    let points = 0;
    const maxPoints = 5.5;

    const categoryLower = (product.category || '').toLowerCase();
    const titleLower = (product.name || '').toLowerCase();
    const descLower = (product.description || '').toLowerCase();
    const fullTokens = new Set(
      tokenizeText(`${product.name} ${product.category} ${product.description} ${product.sku}`)
    );
    const productColors = (product.colors || []).map((c) => c.toLowerCase());

    if (attributes.category) {
      const catTokens = tokenizeText(attributes.category);
      const catMatched =
        categoryLower.includes(attributes.category.toLowerCase()) ||
        catTokens.some((t) => categoryLower.includes(t) || titleLower.includes(t));
      if (catMatched) {
        points += 2.0;
        matchedSignals.push(`category:${product.category}`);
      }
    }

    if (queryKeywords.length > 0) {
      let keywordHits = 0;
      for (const kw of queryKeywords) {
        if (fullTokens.has(kw) || titleLower.includes(kw) || descLower.includes(kw)) {
          keywordHits += 1;
        }
      }
      if (keywordHits > 0) {
        const kwScore = Math.min(2.5, (keywordHits / Math.min(queryKeywords.length, 4)) * 2.5);
        points += kwScore;
        matchedSignals.push(`keywords:${keywordHits}`);
      }
    }

    if (expandedColors.length > 0) {
      const colorMatched = productColors.some((pc) =>
        expandedColors.some((ec) => pc.includes(ec) || ec.includes(pc))
      );
      if (colorMatched) {
        points += 1.0;
        matchedSignals.push(`color:${product.colors.join('/')}`);
      }
    }

    const rawScore = (points / maxPoints) * Math.max(0.5, attributes.confidence);
    const score = Number(Math.min(0.99, rawScore).toFixed(2));
    if (score >= minScore && matchedSignals.length > 0) {
      scored.push({ product, score, matchedSignals });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const matches = scored.slice(0, maxResults);
  const lowConfidence = matches.length === 0 || attributes.confidence < 0.45 || matches[0].score < 0.3;

  if (matches.length === 0) {
    return {
      ok: false,
      attributes,
      matches: [],
      lowConfidence: true,
      promptContext: `Visual Product Search Summary: Analyzed image (${
        attributes.description || attributes.category || 'product photo'
      }), but no matching verified product was found in the catalog. Do NOT fabricate a match. Honestly inform the customer that the exact item wasn't matched automatically and ask for the product name or offer available similar options only if confirmed.`,
    };
  }

  const lines = matches.map((m, idx) => {
    const p = m.product;
    const effectivePrice = p.salePrice && p.salePrice > 0 ? p.salePrice : p.price;
    const pricePart = showPrices ? ` | Price: ${effectivePrice}` : '';
    const colorsPart = p.colors.length ? ` | Colors: ${p.colors.join('/')}` : '';
    const sizesPart = p.sizes.length ? ` | Sizes: ${p.sizes.join('/')}` : '';
    return `${idx + 1}. ${p.name} (SKU: ${p.sku}, Match: ${Math.round(m.score * 100)}%)${pricePart} | Stock: ${p.stockQuantity}${sizesPart}${colorsPart}`;
  });

  const promptContext = [
    `Visual Product Search Summary (extracted from customer image: category="${
      attributes.category || 'unknown'
    }", colors=[${attributes.colors.join(', ')}], confidence=${Math.round(
      attributes.confidence * 100
    )}%):`,
    ...lines,
    lowConfidence
      ? 'Confidence is moderate/low: ask the customer to confirm which of these catalog items they mean before creating an order.'
      : 'Present only the matching verified catalog items above honestly without inventing unverified variants or prices.',
  ].join('\n');

  return {
    ok: true,
    attributes,
    matches,
    lowConfidence,
    promptContext,
  };
}
