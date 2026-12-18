import React, { useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import {
  ArrowDown,
  ArrowUp,
  Download,
  Eye,
  EyeOff,
  HelpCircle,
  Layers,
  Palette,
  Save,
  Sparkles,
  Trash2,
  Type as TypeIcon,
  Upload,
} from 'lucide-react';
import type { EditableLayerDesign, Language, NavSectionId } from '../shared/types';
import {
  moveSvgLayer,
  parseSvgLayers,
  restyleSvgLayerColors,
  serializeSvgLayers,
  STARTER_SVG_TEMPLATES,
  toggleSvgLayerVisibility,
  updateSvgLayerText,
} from '../shared/svgLayers';
import { formatGeminiClientError } from '../shared/geminiChat';
import {
  deleteEditableDesignFromFirestore,
  getFirebaseAuthHeaders,
  loadEditableDesignsFromFirestore,
  saveEditableDesignToFirestore,
} from '../services/firebaseClient';
import { Button, Card, StatusLabel } from './ui/Primitives';

interface EditableLayersPageProps {
  language: Language;
  isCloudAuth: boolean;
  userId?: string;
  businessId?: string;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const DEMO_DESIGNS_STORAGE_KEY = 'orderpilot_editable_svg_designs_v1';

function sanitizeSvgStrict(raw: string): string {
  return DOMPurify.sanitize(raw, { USE_PROFILES: { svg: true } });
}

export const EditableLayersPage: React.FC<EditableLayersPageProps> = ({
  language,
  isCloudAuth,
  userId,
  businessId,
  onStartTour,
  onToast,
}) => {
  const [rawSvg, setRawSvg] = useState<string>(() =>
    sanitizeSvgStrict(STARTER_SVG_TEMPLATES[0].svg)
  );
  const [designTitle, setDesignTitle] = useState<string>(
    STARTER_SVG_TEMPLATES[0].label[language]
  );
  const [activeDesignId, setActiveDesignId] = useState<string | null>(null);
  const [savedDesigns, setSavedDesigns] = useState<EditableLayerDesign[]>([]);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [prompt, setPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState('16:9');
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const sanitizedSvg = useMemo(() => sanitizeSvgStrict(rawSvg), [rawSvg]);
  const parsedDoc = useMemo(() => parseSvgLayers(sanitizedSvg), [sanitizedSvg]);

  useEffect(() => {
    if (
      parsedDoc.layers.length > 0 &&
      (!selectedLayerId || !parsedDoc.layers.some((l) => l.id === selectedLayerId))
    ) {
      setSelectedLayerId(parsedDoc.layers[0].id);
    }
  }, [parsedDoc.layers, selectedLayerId]);

  useEffect(() => {
    let active = true;
    const loadSaved = async () => {
      if (isCloudAuth && userId) {
        try {
          const list = await loadEditableDesignsFromFirestore(userId);
          if (active) setSavedDesigns(list);
          return;
        } catch {
          // Non-blocking fallback
        }
      }
      try {
        const stored = localStorage.getItem(DEMO_DESIGNS_STORAGE_KEY);
        if (stored && active) {
          const parsed = JSON.parse(stored) as EditableLayerDesign[];
          if (Array.isArray(parsed)) setSavedDesigns(parsed);
        }
      } catch {
        // Ignore parse error
      }
    };
    void loadSaved();
    return () => {
      active = false;
    };
  }, [isCloudAuth, userId]);

  const selectedLayer = useMemo(
    () => parsedDoc.layers.find((l) => l.id === selectedLayerId) || parsedDoc.layers[0] || null,
    [parsedDoc.layers, selectedLayerId]
  );

  const commitLayers = (nextLayers: typeof parsedDoc.layers) => {
    const serialized = serializeSvgLayers({ ...parsedDoc, layers: nextLayers });
    setRawSvg(sanitizeSvgStrict(serialized));
  };

  const handleToggleLayer = (layerId: string) => {
    commitLayers(toggleSvgLayerVisibility(parsedDoc.layers, layerId));
  };

  const handleMoveLayer = (layerId: string, dir: 'up' | 'down') => {
    commitLayers(moveSvgLayer(parsedDoc.layers, layerId, dir));
  };

  const handleUpdateText = (layerId: string, textIndex: number, nextValue: string) => {
    commitLayers(updateSvgLayerText(parsedDoc.layers, layerId, textIndex, nextValue));
  };

  const handleUpdateColor = (layerId: string, field: 'fill' | 'stroke', color: string) => {
    commitLayers(restyleSvgLayerColors(parsedDoc.layers, layerId, { [field]: color }));
  };

  const handleLoadTemplate = (templateId: string) => {
    const tpl = STARTER_SVG_TEMPLATES.find((item) => item.id === templateId);
    if (!tpl) return;
    setActiveDesignId(null);
    setDesignTitle(tpl.label[language]);
    setRawSvg(sanitizeSvgStrict(tpl.svg));
    setErrorMsg(null);
  };

  const handleUploadSvg = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      const cleaned = sanitizeSvgStrict(content);
      if (!cleaned.includes('<svg')) {
        onToast(
          language === 'ar'
            ? 'الملف المرفوع لا يحتوي على وسم SVG صالح.'
            : 'Uploaded file does not contain valid SVG markup.',
          'error'
        );
        return;
      }
      setActiveDesignId(null);
      setDesignTitle(file.name.replace(/\.svg$/i, '') || 'Uploaded SVG');
      setRawSvg(cleaned);
      setErrorMsg(null);
      onToast(
        language === 'ar' ? 'تم استيراد الطبقات وتعقيم الملف بنجاح.' : 'SVG imported and sanitized.',
        'success'
      );
    } catch {
      onToast(
        language === 'ar' ? 'تعذر قراءة ملف SVG.' : 'Failed to read SVG file.',
        'error'
      );
    } finally {
      e.target.value = '';
    }
  };

  const handleGenerateDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || generating) return;
    setGenerating(true);
    setErrorMsg(null);
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const res = await fetch('/api/studio/svg-draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          businessId,
          prompt: prompt.trim(),
          aspectRatio,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        svg?: string;
        svgContent?: string;
        error?: string;
      };
      const returnedSvg = data.svg || data.svgContent;
      if (!res.ok || !data.ok || !returnedSvg) {
        const msg = formatGeminiClientError(res.status, data.error || '', language);
        setErrorMsg(msg);
        onToast(msg, 'error');
        return;
      }
      const safeSvg = sanitizeSvgStrict(returnedSvg);
      setActiveDesignId(null);
      setDesignTitle(prompt.trim().slice(0, 60));
      setRawSvg(safeSvg);
      onToast(
        language === 'ar'
          ? 'تم إنشاء التصميم متعدد الطبقات بنجاح.'
          : 'Layered SVG generated cleanly.',
        'success'
      );
    } catch {
      const msg =
        language === 'ar'
          ? 'تعذر الاتصال بالخادم لتوليد التصميم.'
          : 'Network error while generating SVG.';
      setErrorMsg(msg);
      onToast(msg, 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleExportSvg = () => {
    const blob = new Blob([sanitizedSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeName = (designTitle || 'orderpilot-design')
      .replace(/[^a-zA-Z0-9\u0600-\u06FF_\-\s]/g, '')
      .trim()
      .replace(/\s+/g, '-');
    link.href = url;
    link.download = `${safeName || 'orderpilot-design'}.svg`;
    link.click();
    URL.revokeObjectURL(url);
    onToast(
      language === 'ar' ? 'تم تصدير ملف SVG بنجاح.' : 'Exported .svg file successfully.',
      'success'
    );
  };

  const handleSaveDesign = async () => {
    setSaving(true);
    const now = new Date().toISOString();
    const record: EditableLayerDesign = {
      id: activeDesignId || `design_${Date.now().toString(36)}`,
      userId: userId || 'demo_user',
      title: designTitle.trim() || (language === 'ar' ? 'تصميم متجر' : 'Store SVG Design'),
      svgContent: sanitizedSvg,
      aspectRatio,
      createdAt: now,
      updatedAt: now,
    };

    try {
      const next = [record, ...savedDesigns.filter((d) => d.id !== record.id)].slice(0, 20);
      setSavedDesigns(next);
      setActiveDesignId(record.id);

      if (isCloudAuth && userId) {
        await saveEditableDesignToFirestore(record);
      } else {
        localStorage.setItem(DEMO_DESIGNS_STORAGE_KEY, JSON.stringify(next));
      }
      onToast(
        language === 'ar' ? 'تم حفظ التصميم وطبقاته.' : 'Editable SVG design saved.',
        'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save design', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteDesign = async (designId: string) => {
    const next = savedDesigns.filter((d) => d.id !== designId);
    setSavedDesigns(next);
    if (activeDesignId === designId) setActiveDesignId(null);
    if (isCloudAuth && userId) {
      await deleteEditableDesignFromFirestore(userId, designId).catch(() => {});
    } else {
      localStorage.setItem(DEMO_DESIGNS_STORAGE_KEY, JSON.stringify(next));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#172033] dark:text-[#F8FAFC] flex items-center gap-2.5">
            <Layers className="w-6 h-6 text-[#FF7A36]" />
            <span>
              {language === 'ar'
                ? 'استوديو الطبقات القابلة للتعديل (SVG)'
                : language === 'fr'
                ? 'Studio Calques SVG Éditables'
                : 'Editable SVG Layers Studio'}
            </span>
          </h1>
          <p className="text-sm text-[#667085] dark:text-[#A8B3C7] mt-1">
            {language === 'ar'
              ? 'تعديل طبقات المتجهات، ترتيبها، إخفاؤها، تحرير النصوص والألوان مباشرة، وتصديرها بصيغة SVG.'
              : language === 'fr'
              ? 'Activez/masquez les calques <g>, réordonnez-les, éditez textes et couleurs et exportez en .svg.'
              : 'Toggle and reorder SVG <g> layers, edit copy and colors live, and export clean .svg artwork.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            icon={<HelpCircle className="w-4 h-4" />}
            onClick={() => onStartTour('editable_layers')}
          >
            {language === 'ar' ? 'أرني كيف' : 'Guide'}
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".svg,image/svg+xml"
            onChange={handleUploadSvg}
            className="hidden"
          />
          <Button
            size="sm"
            variant="outline"
            icon={<Upload className="w-4 h-4" />}
            onClick={() => fileInputRef.current?.click()}
          >
            {language === 'ar' ? 'رفع ملف SVG' : 'Upload SVG'}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            loading={saving}
            icon={<Save className="w-4 h-4" />}
            onClick={handleSaveDesign}
          >
            {language === 'ar' ? 'حفظ المشروع' : 'Save Project'}
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={<Download className="w-4 h-4" />}
            onClick={handleExportSvg}
          >
            {language === 'ar' ? 'تصدير SVG' : 'Export .SVG'}
          </Button>
        </div>
      </div>

      {/* Free Vector Drafting Bar */}
      <Card padding="md">
        <form onSubmit={handleGenerateDraft} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
              <Sparkles className="w-4 h-4 text-[#FF7A36]" />
              <span>
                {language === 'ar'
                  ? 'توليد تصميم متجهي بطبقات عبر Gemini 4 Hydrogen (المجاني)'
                  : language === 'fr'
                  ? 'Générer un SVG multi-calques via Gemini 4 Hydrogen'
                  : 'Draft Layered SVG via Gemini 4 Hydrogen'}
              </span>
            </div>
            <StatusLabel tone="info" label="SVG Vector · DOMPurify Safe" />
          </div>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                language === 'ar'
                  ? 'مثال: بانر إعلاني لمتجر ساعات فاخرة مع شارة خصم 25% وزر اطلب الآن'
                  : 'e.g. Modern promo banner for handmade leather bag with 25% discount badge'
              }
              aria-label={language === 'ar' ? 'وصف التصميم المطلوب' : 'SVG Design Prompt'}
              className="flex-1 h-10 px-3.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] text-sm text-[#172033] dark:text-[#F8FAFC]"
            />
            <select
              value={aspectRatio}
              onChange={(e) => setAspectRatio(e.target.value)}
              aria-label={language === 'ar' ? 'نسبة الأبعاد' : 'Aspect Ratio'}
              className="h-10 px-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] text-sm text-[#172033] dark:text-[#F8FAFC]"
            >
              <option value="16:9">16:9 (Banner)</option>
              <option value="1:1">1:1 (Post)</option>
              <option value="4:3">4:3 (Card)</option>
              <option value="9:16">9:16 (Story)</option>
            </select>
            <Button
              type="submit"
              variant="primary"
              loading={generating}
              disabled={!prompt.trim()}
              icon={<Sparkles className="w-4 h-4" />}
            >
              {language === 'ar' ? 'توليد الطبقات' : 'Generate SVG'}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-xs font-medium text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar' ? 'قوالب جاهزة:' : 'Starter Templates:'}
            </span>
            {STARTER_SVG_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => handleLoadTemplate(tpl.id)}
                className="px-2.5 py-1 rounded-lg text-xs font-medium border border-[#E5E7EB] dark:border-[#263247] hover:border-[#FF7A36] text-[#172033] dark:text-[#F8FAFC] bg-[#F8FAFC] dark:bg-[#0B1220] cursor-pointer"
              >
                {tpl.label[language]}
              </button>
            ))}
          </div>
          {errorMsg && (
            <div className="p-3 rounded-xl bg-[#FEF2F2] dark:bg-[#E5484D]/15 border border-[#E5484D]/30 text-xs text-[#E5484D]">
              {errorMsg}
            </div>
          )}
        </form>
      </Card>

      {/* Main Studio Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Preview Canvas */}
        <Card padding="md" className="xl:col-span-7 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <input
              type="text"
              value={designTitle}
              onChange={(e) => setDesignTitle(e.target.value)}
              aria-label={language === 'ar' ? 'اسم المشروع' : 'Design Title'}
              className="flex-1 h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#263247] bg-transparent text-sm font-bold text-[#172033] dark:text-[#F8FAFC]"
            />
            <StatusLabel tone="neutral" label={parsedDoc.viewBox} />
          </div>

          <div
            data-testid="svg-preview-canvas"
            dir="ltr"
            className="min-h-[340px] rounded-2xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F1F5F9] dark:bg-[#0B1220] p-4 flex items-center justify-center overflow-hidden [&_svg]:max-w-full [&_svg]:max-h-[420px] [&_svg]:h-auto [&_svg]:w-auto"
            dangerouslySetInnerHTML={{ __html: sanitizedSvg }}
          />
        </Card>

        {/* Layer Controls & Live Property Editor */}
        <div className="xl:col-span-5 space-y-4">
          <Card padding="md" className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC] flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#FF7A36]" />
                <span>
                  {language === 'ar'
                    ? `الطبقات (${parsedDoc.layers.length})`
                    : `Layers (${parsedDoc.layers.length})`}
                </span>
              </h2>
            </div>

            {parsedDoc.layers.length === 0 ? (
              <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar'
                  ? 'لا توجد مجموعات <g> في هذا الملف.'
                  : 'No <g> layers found in this SVG.'}
              </p>
            ) : (
              <div className="space-y-2 max-h-[260px] overflow-y-auto pe-1">
                {parsedDoc.layers.map((layer, index) => {
                  const isSelected = selectedLayer?.id === layer.id;
                  return (
                    <div
                      key={layer.id}
                      className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border transition-colors ${
                        isSelected
                          ? 'border-[#FF7A36] bg-[#FFF0E8]/60 dark:bg-[#FF7A36]/10'
                          : 'border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedLayerId(layer.id)}
                        className="flex-1 text-start min-w-0 cursor-pointer"
                      >
                        <div className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC] truncate">
                          {layer.label}
                        </div>
                        <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7] font-mono-num truncate">
                          #{layer.id} · {layer.texts.length}{' '}
                          {language === 'ar' ? 'نص' : 'text'}
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleToggleLayer(layer.id)}
                          aria-label={`${layer.visible ? 'Hide' : 'Show'} ${layer.label}`}
                          className="w-7 h-7 rounded-lg flex items-center justify-center border border-[#E5E7EB] dark:border-[#263247] text-[#172033] dark:text-[#F8FAFC] hover:bg-white dark:hover:bg-[#111C2E] cursor-pointer"
                        >
                          {layer.visible ? (
                            <Eye className="w-3.5 h-3.5 text-[#16A36A]" />
                          ) : (
                            <EyeOff className="w-3.5 h-3.5 text-[#98A2B3]" />
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={index === 0}
                          onClick={() => handleMoveLayer(layer.id, 'up')}
                          aria-label={`Move ${layer.label} up`}
                          className="w-7 h-7 rounded-lg flex items-center justify-center border border-[#E5E7EB] dark:border-[#263247] text-[#172033] dark:text-[#F8FAFC] disabled:opacity-35 cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={index === parsedDoc.layers.length - 1}
                          onClick={() => handleMoveLayer(layer.id, 'down')}
                          aria-label={`Move ${layer.label} down`}
                          className="w-7 h-7 rounded-lg flex items-center justify-center border border-[#E5E7EB] dark:border-[#263247] text-[#172033] dark:text-[#F8FAFC] disabled:opacity-35 cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {selectedLayer && (
            <Card padding="md" className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                  {language === 'ar'
                    ? `خصائص الطبقة: ${selectedLayer.label}`
                    : `Inspect Layer: ${selectedLayer.label}`}
                </h3>
                <StatusLabel
                  tone={selectedLayer.visible ? 'success' : 'neutral'}
                  label={
                    selectedLayer.visible
                      ? language === 'ar'
                        ? 'ظاهرة'
                        : 'Visible'
                      : language === 'ar'
                      ? 'مخفية'
                      : 'Hidden'
                  }
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] text-xs font-medium">
                  <span className="flex items-center gap-1.5">
                    <Palette className="w-3.5 h-3.5 text-[#FF7A36]" />
                    <span>{language === 'ar' ? 'لون التعبئة' : 'Fill Color'}</span>
                  </span>
                  <input
                    type="color"
                    value={
                      /^#[0-9a-fA-F]{6}$/.test(selectedLayer.primaryFill)
                        ? selectedLayer.primaryFill
                        : '#FF7A36'
                    }
                    onChange={(e) => handleUpdateColor(selectedLayer.id, 'fill', e.target.value)}
                    className="w-8 h-7 rounded cursor-pointer border-0 bg-transparent"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] text-xs font-medium">
                  <span className="flex items-center gap-1.5">
                    <Palette className="w-3.5 h-3.5 text-[#3485E4]" />
                    <span>{language === 'ar' ? 'لون الحدود' : 'Stroke Color'}</span>
                  </span>
                  <input
                    type="color"
                    value={
                      /^#[0-9a-fA-F]{6}$/.test(selectedLayer.primaryStroke)
                        ? selectedLayer.primaryStroke
                        : '#101828'
                    }
                    onChange={(e) => handleUpdateColor(selectedLayer.id, 'stroke', e.target.value)}
                    className="w-8 h-7 rounded cursor-pointer border-0 bg-transparent"
                  />
                </label>
              </div>

              {selectedLayer.texts.length > 0 && (
                <div className="space-y-2.5">
                  <div className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC] flex items-center gap-1.5">
                    <TypeIcon className="w-3.5 h-3.5 text-[#FF7A36]" />
                    <span>{language === 'ar' ? 'تحرير النصوص مباشرة' : 'Edit Layer Text'}</span>
                  </div>
                  {selectedLayer.texts.map((txt) => (
                    <input
                      key={`${selectedLayer.id}_txt_${txt.index}`}
                      type="text"
                      value={txt.content}
                      onChange={(e) =>
                        handleUpdateText(selectedLayer.id, txt.index, e.target.value)
                      }
                      aria-label={`${selectedLayer.label} text ${txt.index + 1}`}
                      className="w-full h-9 px-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] text-xs text-[#172033] dark:text-[#F8FAFC]"
                    />
                  ))}
                </div>
              )}
            </Card>
          )}

          {savedDesigns.length > 0 && (
            <Card padding="md" className="space-y-2.5">
              <div className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'التصاميم المحفوظة' : 'Saved Projects'}
              </div>
              <div className="space-y-1.5 max-h-[160px] overflow-y-auto">
                {savedDesigns.map((d) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border border-[#E5E7EB] dark:border-[#263247] text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveDesignId(d.id);
                        setDesignTitle(d.title);
                        setRawSvg(sanitizeSvgStrict(d.svgContent));
                      }}
                      className="flex-1 text-start font-medium truncate text-[#172033] dark:text-[#F8FAFC] hover:text-[#FF7A36] cursor-pointer"
                    >
                      {d.title}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteDesign(d.id)}
                      aria-label={`Delete ${d.title}`}
                      className="text-[#E5484D] hover:opacity-80 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
};
