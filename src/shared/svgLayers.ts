import type { Language } from './types';

export interface SvgTextItem {
  index: number;
  content: string;
}

export interface SvgLayerNode {
  id: string;
  label: string;
  visible: boolean;
  primaryFill: string;
  primaryStroke: string;
  texts: SvgTextItem[];
  rawOuterXml: string;
}

export interface ParsedSvgDocument {
  svgOpenTag: string;
  viewBox: string;
  preamble: string;
  layers: SvgLayerNode[];
  epilogue: string;
}

export interface StarterSvgTemplate {
  id: string;
  label: Record<Language, string>;
  description: Record<Language, string>;
  svg: string;
}

export const STARTER_SVG_TEMPLATES: StarterSvgTemplate[] = [
  {
    id: 'promo_banner',
    label: {
      ar: 'بانر عرض المتجر',
      fr: 'Bannière Promo Boutique',
      en: 'Store Promo Banner',
    },
    description: {
      ar: '4 طبقات قابلة للتعديل: الخلفية، الأشكال، الشارة، والنصوص.',
      fr: '4 calques modifiables : fond, formes, badge et textes.',
      en: '4 editable layers: background, accents, badge, and headline copy.',
    },
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 420" width="800" height="420">
  <g id="layer_background" data-layer-name="الخلفية">
    <rect x="0" y="0" width="800" height="420" rx="28" fill="#101828" />
    <rect x="20" y="20" width="760" height="380" rx="20" fill="none" stroke="#263247" stroke-width="2" />
  </g>
  <g id="layer_accents" data-layer-name="الأشكال الزخرفية">
    <circle cx="670" cy="110" r="95" fill="#FF7A36" opacity="0.22" />
    <circle cx="700" cy="310" r="65" fill="#3485E4" opacity="0.25" />
    <rect x="64" y="280" width="210" height="54" rx="14" fill="#FF7A36" />
  </g>
  <g id="layer_badge" data-layer-name="شارة العرض">
    <rect x="64" y="64" width="168" height="38" rx="19" fill="#16A36A" />
    <text x="148" y="89" text-anchor="middle" font-family="Cairo, sans-serif" font-size="16" font-weight="700" fill="#FFFFFF">توصيل سريع 48 ساعة</text>
  </g>
  <g id="layer_typography" data-layer-name="النصوص الرئيسية">
    <text x="64" y="168" text-anchor="start" font-family="Cairo, sans-serif" font-size="38" font-weight="700" fill="#FFFFFF">تشكيلة الموسم الجديد</text>
    <text x="64" y="218" text-anchor="start" font-family="Cairo, sans-serif" font-size="21" fill="#CBD5E1">خصم خاص يصل إلى 30% لفترة محدودة</text>
    <text x="169" y="314" text-anchor="middle" font-family="Cairo, sans-serif" font-size="20" font-weight="700" fill="#FFFFFF">اطلب الآن</text>
  </g>
</svg>`,
  },
  {
    id: 'discount_sticker',
    label: {
      ar: 'ملصق تخفيض دائري',
      fr: 'Badge Remise',
      en: 'Discount Sticker',
    },
    description: {
      ar: '3 طبقات قابلة للتعديل: الدائرة، الإطار، ونسبة التخفيض.',
      fr: '3 calques : base, anneau et texte de remise.',
      en: '3 editable layers: circle base, accent ring, and offer text.',
    },
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400">
  <g id="layer_base" data-layer-name="القاعدة الدائرية">
    <circle cx="200" cy="200" r="176" fill="#FF7A36" />
  </g>
  <g id="layer_ring" data-layer-name="الإطار الداخلي">
    <circle cx="200" cy="200" r="154" fill="none" stroke="#FFFFFF" stroke-width="5" stroke-dasharray="14 10" />
  </g>
  <g id="layer_offer_text" data-layer-name="نص التخفيض">
    <text x="200" y="155" text-anchor="middle" font-family="Cairo, sans-serif" font-size="26" font-weight="700" fill="#FFFFFF">عرض خاص</text>
    <text x="200" y="226" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="72" font-weight="800" fill="#FFFFFF">-40%</text>
    <text x="200" y="274" text-anchor="middle" font-family="Cairo, sans-serif" font-size="20" font-weight="600" fill="#FFF0E8">الكمية محدودة</text>
  </g>
</svg>`,
  },
  {
    id: 'product_spotlight',
    label: {
      ar: 'بطاقة منتج للسوشيال ميديا',
      fr: 'Carte Produit Social',
      en: 'Social Product Card',
    },
    description: {
      ar: '4 طبقات قابلة للتعديل: الإطار، أيقونة المنتج، السعر، والعنوان.',
      fr: '4 calques : cadre, icône produit, étiquette prix et titre.',
      en: '4 editable layers: card frame, product icon, price tag, and title.',
    },
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 500" width="500" height="500">
  <g id="layer_card" data-layer-name="إطار البطاقة">
    <rect x="16" y="16" width="468" height="468" rx="36" fill="#F8FAFC" stroke="#E5E7EB" stroke-width="4" />
  </g>
  <g id="layer_product_art" data-layer-name="رسم المنتج">
    <rect x="125" y="96" width="250" height="210" rx="28" fill="#101828" />
    <path d="M195 160 L250 132 L305 160 L305 246 L195 246 Z" fill="#3485E4" />
  </g>
  <g id="layer_price_pill" data-layer-name="بطاقة السعر">
    <rect x="150" y="330" width="200" height="46" rx="14" fill="#16A36A" />
    <text x="250" y="360" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="22" font-weight="700" fill="#FFFFFF">4,900 DZD</text>
  </g>
  <g id="layer_caption" data-layer-name="اسم المنتج">
    <text x="250" y="425" text-anchor="middle" font-family="Cairo, sans-serif" font-size="28" font-weight="700" fill="#172033">حقيبة جلدية كلاسيكية</text>
  </g>
</svg>`,
  },
];

export function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function unescapeXmlText(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

export function extractSvgBlockFromText(raw: string): string | null {
  const cleaned = raw
    .replace(/```(?:svg|xml)?/gi, '')
    .replace(/```/g, '')
    .trim();
  const match = cleaned.match(/<svg[\s\S]*?<\/svg>/i);
  if (!match) return null;
  // Strip unsafe tags/event handlers as defense-in-depth before DOMPurify on client
  return match[0]
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');
}

function extractAttr(tag: string, attrName: string): string | undefined {
  const regex = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = tag.match(regex);
  return m ? (m[1] ?? m[2]) : undefined;
}

function setOrReplaceAttr(tag: string, attrName: string, value: string | null): string {
  const regex = new RegExp(`\\s+${attrName}\\s*=\\s*(?:"[^"]*"|'[^']*')`, 'i');
  const stripped = tag.replace(regex, '');
  if (value === null) return stripped;
  const escaped = escapeXmlText(value);
  if (stripped.endsWith('/>')) {
    return `${stripped.slice(0, -2)} ${attrName}="${escaped}"/>`;
  }
  return `${stripped.slice(0, -1)} ${attrName}="${escaped}">`;
}

function findTopLevelGroupRanges(innerContent: string): { start: number; end: number }[] {
  const ranges: { start: number; end: number }[] = [];
  const tokenRegex = /<\/?g(?:\s[^>]*)?>/gi;
  let depth = 0;
  let currentStart = -1;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(innerContent)) !== null) {
    const token = match[0];
    const isClosing = token.startsWith('</');
    const isSelfClosing = token.endsWith('/>');
    if (isClosing) {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && currentStart !== -1) {
          ranges.push({ start: currentStart, end: match.index + token.length });
          currentStart = -1;
        }
      }
    } else if (isSelfClosing) {
      if (depth === 0) {
        ranges.push({ start: match.index, end: match.index + token.length });
      }
    } else {
      if (depth === 0) {
        currentStart = match.index;
      }
      depth += 1;
    }
  }
  return ranges;
}

function parseLayerXml(rawOuterXml: string, fallbackIndex: number): SvgLayerNode {
  const openTagMatch = rawOuterXml.match(/^<g(?:\s[^>]*)?>/i);
  const openTag = openTagMatch?.[0] || '<g>';
  const id = extractAttr(openTag, 'id') || `layer_${fallbackIndex + 1}`;
  const label = extractAttr(openTag, 'data-layer-name') || id.replace(/^layer_/, '').replace(/_/g, ' ');
  const displayAttr = extractAttr(openTag, 'display');
  const visibilityAttr = extractAttr(openTag, 'visibility');
  const visible = displayAttr !== 'none' && visibilityAttr !== 'hidden';

  const fillMatch = rawOuterXml.match(/\bfill\s*=\s*"(#[0-9a-fA-F]{3,8}|[a-zA-Z]+)"/);
  const strokeMatch = rawOuterXml.match(/\bstroke\s*=\s*"(#[0-9a-fA-F]{3,8}|[a-zA-Z]+)"/);

  const texts: SvgTextItem[] = [];
  const textRegex = /<text(?:\s[^>]*)?>([\s\S]*?)<\/text>/gi;
  let tMatch: RegExpExecArray | null;
  let idx = 0;
  while ((tMatch = textRegex.exec(rawOuterXml)) !== null) {
    const plain = unescapeXmlText(tMatch[1].replace(/<[^>]+>/g, '').trim());
    texts.push({ index: idx, content: plain });
    idx += 1;
  }

  return {
    id,
    label,
    visible,
    primaryFill: fillMatch && fillMatch[1] !== 'none' ? fillMatch[1] : '#FF7A36',
    primaryStroke: strokeMatch && strokeMatch[1] !== 'none' ? strokeMatch[1] : '#101828',
    texts,
    rawOuterXml,
  };
}

export function parseSvgLayers(svgSource: string): ParsedSvgDocument {
  const openMatch = svgSource.match(/<svg\b[^>]*>/i);
  const closeIdx = svgSource.toLowerCase().lastIndexOf('</svg>');

  if (!openMatch || closeIdx === -1) {
    return {
      svgOpenTag: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 420">',
      viewBox: '0 0 800 420',
      preamble: '',
      layers: [],
      epilogue: '',
    };
  }

  const svgOpenTag = openMatch[0];
  const viewBox = extractAttr(svgOpenTag, 'viewBox') || '0 0 800 420';
  const openEnd = (openMatch.index ?? 0) + svgOpenTag.length;
  const inner = svgSource.slice(openEnd, closeIdx);
  const ranges = findTopLevelGroupRanges(inner);

  if (ranges.length === 0) {
    const wrappedXml = `<g id="layer_1" data-layer-name="Layer 1">${inner.trim()}</g>`;
    return {
      svgOpenTag,
      viewBox,
      preamble: '',
      layers: inner.trim() ? [parseLayerXml(wrappedXml, 0)] : [],
      epilogue: '',
    };
  }

  const preamble = inner.slice(0, ranges[0].start);
  const epilogueParts: string[] = [];
  const layers: SvgLayerNode[] = [];

  for (let i = 0; i < ranges.length; i += 1) {
    const r = ranges[i];
    const outer = inner.slice(r.start, r.end);
    layers.push(parseLayerXml(outer, i));
    if (i < ranges.length - 1) {
      const gap = inner.slice(r.end, ranges[i + 1].start).trim();
      if (gap) epilogueParts.push(gap);
    }
  }
  const trailing = inner.slice(ranges[ranges.length - 1].end);
  if (trailing.trim()) epilogueParts.push(trailing);

  return {
    svgOpenTag,
    viewBox,
    preamble,
    layers,
    epilogue: epilogueParts.join('\n'),
  };
}

export function toggleSvgLayerVisibility(
  layers: SvgLayerNode[],
  layerId: string
): SvgLayerNode[] {
  return layers.map((layer) => {
    if (layer.id !== layerId) return layer;
    const nextVisible = !layer.visible;
    const updatedXml = layer.rawOuterXml.replace(/^<g(?:\s[^>]*)?>/i, (openTag) => {
      let nextTag = setOrReplaceAttr(openTag, 'display', nextVisible ? null : 'none');
      if (nextVisible) {
        nextTag = setOrReplaceAttr(nextTag, 'visibility', null);
      }
      return nextTag;
    });
    return {
      ...layer,
      visible: nextVisible,
      rawOuterXml: updatedXml,
    };
  });
}

export function moveSvgLayer(
  layers: SvgLayerNode[],
  layerId: string,
  direction: 'up' | 'down'
): SvgLayerNode[] {
  const index = layers.findIndex((l) => l.id === layerId);
  if (index === -1) return layers;
  const targetIndex = direction === 'up' ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= layers.length) return layers;

  const copy = [...layers];
  const [moved] = copy.splice(index, 1);
  copy.splice(targetIndex, 0, moved);
  return copy;
}

export function updateSvgLayerText(
  layers: SvgLayerNode[],
  layerId: string,
  textIndex: number,
  newText: string
): SvgLayerNode[] {
  return layers.map((layer) => {
    if (layer.id !== layerId) return layer;
    let currentIdx = 0;
    const escaped = escapeXmlText(newText);
    const updatedXml = layer.rawOuterXml.replace(
      /(<text(?:\s[^>]*)?>)([\s\S]*?)(<\/text>)/gi,
      (full, open: string, _inner: string, close: string) => {
        const isMatch = currentIdx === textIndex;
        currentIdx += 1;
        return isMatch ? `${open}${escaped}${close}` : full;
      }
    );
    return {
      ...layer,
      texts: layer.texts.map((t) => (t.index === textIndex ? { ...t, content: newText } : t)),
      rawOuterXml: updatedXml,
    };
  });
}

export function restyleSvgLayerColors(
  layers: SvgLayerNode[],
  layerId: string,
  colors: { fill?: string; stroke?: string }
): SvgLayerNode[] {
  return layers.map((layer) => {
    if (layer.id !== layerId) return layer;
    let updatedXml = layer.rawOuterXml;

    if (colors.fill) {
      let replacedFirstFill = false;
      updatedXml = updatedXml.replace(
        /\bfill\s*=\s*"(#[0-9a-fA-F]{3,8}|[a-zA-Z]+)"/gi,
        (full, val: string) => {
          if (val.toLowerCase() === 'none') return full;
          if (!replacedFirstFill) {
            replacedFirstFill = true;
            return `fill="${escapeXmlText(colors.fill!)}"`;
          }
          return full;
        }
      );
    }

    if (colors.stroke) {
      let replacedFirstStroke = false;
      updatedXml = updatedXml.replace(
        /\bstroke\s*=\s*"(#[0-9a-fA-F]{3,8}|[a-zA-Z]+)"/gi,
        (full, val: string) => {
          if (val.toLowerCase() === 'none') return full;
          if (!replacedFirstStroke) {
            replacedFirstStroke = true;
            return `stroke="${escapeXmlText(colors.stroke!)}"`;
          }
          return full;
        }
      );
    }

    return {
      ...layer,
      primaryFill: colors.fill || layer.primaryFill,
      primaryStroke: colors.stroke || layer.primaryStroke,
      rawOuterXml: updatedXml,
    };
  });
}

export function serializeSvgLayers(doc: ParsedSvgDocument): string {
  const body = doc.layers.map((l) => l.rawOuterXml).join('\n  ');
  return `${doc.svgOpenTag}\n  ${doc.preamble ? `${doc.preamble.trim()}\n  ` : ''}${body}${
    doc.epilogue ? `\n  ${doc.epilogue.trim()}` : ''
  }\n</svg>`;
}
