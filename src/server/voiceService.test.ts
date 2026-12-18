import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVoiceTranscriptionResult,
  normalizeAudioMimeType,
  synthesizeSpeech,
  transcribeVoiceAudio,
  validateVoiceAudioInput,
} from './voiceService';
import { buildGroundedSystemInstruction } from './platformAiManager';
import type { AiSettings, BusinessKnowledge, Product } from '../shared/types';

describe('Voice STT/TTS & AI Recommendation Controls Suite', () => {
  it('validates allowed audio MIME types, size bounds, and strips codec parameters', () => {
    assert.equal(normalizeAudioMimeType('audio/webm;codecs=opus'), 'audio/webm');
    assert.equal(normalizeAudioMimeType('AUDIO/X-WAV'), 'audio/wav');

    const badMime = validateVoiceAudioInput({
      audioBase64: 'UklGRiQAAABXQVZFZm10IBAAAAABAAEA',
      mimeType: 'application/pdf',
    });
    assert.equal(badMime.ok, false);

    const tooSmall = validateVoiceAudioInput({
      audioBase64: 'AQID',
      mimeType: 'audio/webm',
    });
    assert.equal(tooSmall.ok, false);

    const validAudio = validateVoiceAudioInput({
      audioBase64: Buffer.from('0123456789abcdef0123456789abcdef').toString('base64'),
      mimeType: 'audio/webm;codecs=opus',
    });
    assert.equal(validAudio.ok, true);
    if (validAudio.ok) {
      assert.equal(validAudio.mimeType, 'audio/webm');
    }
  });

  it('builds Darija-aware structured transcription results and flags low-confidence short clips', () => {
    const darija = buildVoiceTranscriptionResult({
      rawTranscript: 'السلام خويا شحال سعر الفيستة توصيل لوهران',
      model: 'gemini-3.5-transcribe',
      durationMs: 420,
      languageHint: 'ar',
    });
    assert.equal(darija.ok, true);
    assert.equal(darija.detectedDialect, 'darija');
    assert.equal(darija.lowConfidence, false);

    const tiny = buildVoiceTranscriptionResult({
      rawTranscript: 'أه',
      model: 'gemini-3.5-transcribe',
      durationMs: 120,
    });
    assert.equal(tiny.ok, true);
    assert.equal(tiny.lowConfidence, true);
  });

  it('returns explicit 503 error when GEMINI_API_KEY is absent instead of fake transcription', async () => {
    const prevKey = process.env['GEMINI_API_KEY'];
    delete process.env['GEMINI_API_KEY'];
    try {
      const res = await transcribeVoiceAudio({
        businessId: 'biz_test',
        audioBase64: Buffer.from('0123456789abcdef0123456789abcdef').toString('base64'),
        mimeType: 'audio/webm',
      });
      assert.equal(res.ok, false);
      assert.equal(res.status, 503);
      assert.match(res.error || '', /GEMINI_API_KEY/i);
    } finally {
      if (prevKey !== undefined) process.env['GEMINI_API_KEY'] = prevKey;
    }
  });

  it('synthesizeSpeech honestly signals 501 fallback rather than emitting a dummy WAV header', async () => {
    const tts = await synthesizeSpeech({ text: 'مرحبا بكم في متجرنا' });
    assert.equal(tts.ok, false);
    assert.equal(tts.status, 501);
    assert.equal(tts.wavBytes, undefined);
  });

  it('buildGroundedSystemInstruction enforces all 6 AI recommendation controls', () => {
    const now = new Date().toISOString();
    const products: Product[] = [
      {
        id: 'p_oos',
        businessId: 'b1',
        name: 'OOS Boots',
        description: 'Out of stock boots',
        sku: 'BTS-0',
        category: 'Shoes',
        price: 9000,
        stockQuantity: 0,
        available: false,
        sizes: ['42'],
        colors: ['Brown'],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'p_regular',
        businessId: 'b1',
        name: 'Regular Shirt',
        description: 'Cotton shirt',
        sku: 'SHT-1',
        category: 'Shirts',
        price: 3500,
        stockQuantity: 12,
        available: true,
        sizes: ['M'],
        colors: ['White'],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'p_promo',
        businessId: 'b1',
        name: 'Promo Hoodie',
        description: 'Discounted fleece hoodie',
        sku: 'HD-2',
        category: 'Hoodies',
        price: 6000,
        salePrice: 4500,
        stockQuantity: 8,
        available: true,
        sizes: ['L'],
        colors: ['Black'],
        imageUrl: 'data:image/jpeg;base64,abc',
        createdAt: now,
        updatedAt: now,
      },
    ];

    const knowledge: BusinessKnowledge = {
      businessId: 'b1',
      businessName: 'Dz Store',
      description: 'Apparel store',
      contactPhone: '0550000000',
      contactEmail: 'dz@example.com',
      workingHours: '09:00 - 19:00',
      deliveryPolicy: 'All wilayas',
      returnsPolicy: '7 days',
      refundPolicy: 'Exchange or refund',
      customInstructions: '',
      supportedLanguages: ['ar', 'fr', 'en'],
      faqs: [],
      updatedAt: now,
    };

    const settings: AiSettings = {
      businessId: 'b1',
      enabled: true,
      autoReply: false,
      suggestedReplies: true,
      defaultLanguage: 'ar',
      tone: 'professional',
      maxResponseLength: 450,
      welcomeMessage: '',
      businessInstructions: '',
      restrictedSubjects: '',
      escalationRules: '',
      dailyMessageLimit: 500,
      maxTurns: 8,
      requireHumanApproval: true,
      recommendProducts: true,
      maxRecommendations: 2,
      showProductPrices: false,
      showProductImages: false,
      hideOutOfStockRecommendations: true,
      prioritizePromos: true,
      updatedAt: now,
    };

    const prompt = buildGroundedSystemInstruction({
      language: 'ar',
      products,
      knowledge,
      aiSettings: settings,
      visualSearchContext: 'Visual Product Search Summary: Matched Promo Hoodie (HD-2).',
    });

    // Out-of-stock excluded when hideOutOfStockRecommendations=true
    assert.equal(prompt.includes('BTS-0'), false);
    // Promo Hoodie prioritized before Regular Shirt
    assert.ok(prompt.indexOf('HD-2') < prompt.indexOf('SHT-1'));
    // Unsolicited prices hidden when showProductPrices=false
    assert.equal(prompt.includes('Price: 3500'), false);
    assert.equal(prompt.includes('Promo Price: 4500'), false);
    assert.ok(prompt.includes('recommend up to 2 relevant verified products'));
    assert.ok(prompt.includes('Visual Product Search Summary'));
  });
});
