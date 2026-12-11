import React, { useState } from 'react';
import { Award, BookOpen, CheckCircle2, Compass, PlayCircle, Send } from 'lucide-react';
import type { Language, NavSectionId } from '../shared/types';
import type { WorkspaceState } from '../data/workspaceTemplates';
import { getTranslations } from '../shared/i18n';
import { getFirebaseAuthHeaders } from '../services/firebaseClient';
import { Button, Card, InputField } from './ui/Primitives';

interface AcademyPageProps {
  workspace: WorkspaceState;
  language: Language;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const TOUR_SECTIONS: NavSectionId[] = [
  'overview',
  'inbox',
  'ai_employee',
  'products',
  'orders',
  'customers',
  'automations',
  'analytics',
  'integrations',
  'ai_providers',
  'support',
  'settings',
];

export const AcademyPage: React.FC<AcademyPageProps> = ({
  workspace,
  language,
  onUpdateWorkspace,
  onStartTour,
  onToast,
}) => {
  const t = getTranslations(language);
  const [practicePrompt, setPracticePrompt] = useState(
    language === 'ar'
      ? 'السلام عليكم، شحال السعر والتوصيل لولاية الجزائر؟'
      : 'Bonjour, quels sont vos prix et la livraison vers Alger ?'
  );
  const [practiceReplies, setPracticeReplies] = useState<
    { sender: 'customer' | 'ai'; text: string }[]
  >([]);
  const [practiceBusy, setPracticeBusy] = useState(false);
  const [editingLessonId, setEditingLessonId] = useState<string | null>(null);
  const [videoUrlInput, setVideoUrlInput] = useState('');

  const { academyProgress, videoLessons } = workspace;
  const totalItems = TOUR_SECTIONS.length + videoLessons.length;
  const completedCount =
    academyProgress.completedTours.length + academyProgress.completedLessons.length;
  const pct = Math.min(100, Math.round((completedCount / Math.max(1, totalItems)) * 100));

  const levelLabel =
    pct >= 80
      ? language === 'ar'
        ? 'خبير تشغيل'
        : 'Operations Master'
      : pct >= 40
      ? language === 'ar'
        ? 'متقدّم'
        : 'Intermediate'
      : language === 'ar'
      ? 'مبتدئ'
      : 'Starter';

  const handlePracticeSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!practicePrompt.trim() || practiceBusy) return;
    const msg = practicePrompt.trim();
    setPracticeReplies((prev) => [...prev, { sender: 'customer', text: msg }]);
    setPracticePrompt('');

    if (workspace.products.length === 0) {
      setPracticeReplies((prev) => [
        ...prev,
        {
          sender: 'ai',
          text:
            language === 'ar'
              ? 'أضف منتجاً واحداً على الأقل في صفحة المنتجات أولاً ليتمكن المساعد من اختبار الإجابات على كتالوج متجرك الفعلي.'
              : 'Add at least one real product in Products first so the sandbox tests replies against your actual store catalog.',
        },
      ]);
      return;
    }

    setPracticeBusy(true);
    try {
      const headers = await getFirebaseAuthHeaders();
      const res = await fetch('/api/ai/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          businessId: workspace.business.id,
          customerMessage: msg,
          language,
          products: workspace.products,
          knowledge: workspace.knowledge,
          aiSettings: workspace.aiSettings,
          providers: workspace.aiProviders,
          deliveryAreas: workspace.business.deliveryAreas,
          useCustomStoreProvider: Boolean(workspace.business.customAiOverrideEnabled),
        }),
      });
      const data = await res.json().catch(() => ({}));
      const replyText =
        (data.text as string) ||
        (data.error as string) ||
        (language === 'ar'
          ? 'تعذر توليد الرد الآن. تحقق من حالة خدمة الذكاء.'
          : 'Could not generate a live training reply right now.');
      setPracticeReplies((prev) => [...prev, { sender: 'ai', text: replyText }]);
    } catch {
      setPracticeReplies((prev) => [
        ...prev,
        {
          sender: 'ai',
          text:
            language === 'ar'
              ? 'تعذر الوصول للخادم لاختبار الرد.'
              : 'Network error reaching AI sandbox endpoint.',
        },
      ]);
    } finally {
      setPracticeBusy(false);
    }
  };

  const toggleLessonComplete = (lessonId: string) => {
    onUpdateWorkspace((prev) => {
      const exists = prev.academyProgress.completedLessons.includes(lessonId);
      const nextLessons = exists
        ? prev.academyProgress.completedLessons.filter((id) => id !== lessonId)
        : [...prev.academyProgress.completedLessons, lessonId];
      return {
        ...prev,
        academyProgress: {
          ...prev.academyProgress,
          completedLessons: nextLessons,
          lastLessonId: lessonId,
        },
      };
    });
  };

  const handleSaveVideoUrl = (lessonId: string) => {
    const clean = videoUrlInput.trim();
    if (clean && !clean.startsWith('https://')) {
      onToast(
        language === 'ar'
          ? 'يرجى إدخال رابط فيديو يبدأ بـ https://'
          : 'Please enter a valid https:// video URL.',
        'error'
      );
      return;
    }
    onUpdateWorkspace((prev) => ({
      ...prev,
      videoLessons: prev.videoLessons.map((l) =>
        l.id === lessonId ? { ...l, videoUrl: clean } : l
      ),
    }));
    setEditingLessonId(null);
    setVideoUrlInput('');
    onToast(language === 'ar' ? 'تم تحديث رابط الفيديو.' : 'Video URL saved.', 'success');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#172033] dark:text-[#F8FAFC]">
            {t.nav.academy}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'مركز التعلم المتكامل: جولات تفاعلية موجهة، اختبار تدريب حي بدون إرسال رسائل، و10 دروس تدريبية'
              : 'Interactive guided tours, safe live training chat, and 10 comprehensive platform lessons'}
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs font-semibold">
          <Award className="w-4 h-4 text-[#FF7A36]" />
          <span>{levelLabel}</span>
          <span className="font-mono-num text-[#FF7A36]">{pct}%</span>
        </div>
      </div>

      {/* Learning Progress */}
      <Card padding="md" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold">
            {language === 'ar'
              ? `التقدم العام: ${completedCount} من ${totalItems} (جولات: ${academyProgress.completedTours.length}/${TOUR_SECTIONS.length} · دروس: ${academyProgress.completedLessons.length}/${videoLessons.length})`
              : `Progress: ${completedCount}/${totalItems} (Tours: ${academyProgress.completedTours.length}/${TOUR_SECTIONS.length} · Lessons: ${academyProgress.completedLessons.length}/${videoLessons.length})`}
          </span>
          <span className="font-mono-num font-bold">{pct}%</span>
        </div>
        <div className="h-2.5 w-full rounded-full bg-[#F1F5F9] dark:bg-[#0B1220] overflow-hidden">
          <div className="h-full bg-[#FF7A36] transition-all" style={{ width: `${pct}%` }} />
        </div>
      </Card>

      {/* Guided Tours Launcher */}
      <Card padding="lg" className="space-y-4">
        <div className="flex items-center gap-2">
          <Compass className="w-5 h-5 text-[#FF7A36]" />
          <h2 className="text-base font-bold">
            {language === 'ar' ? 'الجولات التفاعلية حسب القسم' : 'Interactive Guided Tours'}
          </h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {TOUR_SECTIONS.map((sec) => {
            const done = academyProgress.completedTours.includes(sec);
            return (
              <div
                key={sec}
                className="flex items-center justify-between p-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220]"
              >
                <div>
                  <div className="text-xs font-semibold text-[#172033] dark:text-[#F8FAFC]">
                    {t.nav[sec]}
                  </div>
                  <div className="text-[11px] text-[#667085] mt-0.5">
                    {done
                      ? language === 'ar'
                        ? 'مكتملة ✓'
                        : 'Completed ✓'
                      : language === 'ar'
                      ? 'جاهزة للبدء'
                      : 'Ready'}
                  </div>
                </div>
                <Button size="sm" variant={done ? 'outline' : 'primary'} onClick={() => onStartTour(sec)}>
                  {language === 'ar' ? 'ابدأ الجولة' : 'Start Tour'}
                </Button>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Live Safe Training Sandbox (No external messages sent) */}
      <Card padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold">
              {language === 'ar'
                ? 'مختبر التدريب الآمن على كتالوج متجرك'
                : 'Safe Catalog Training Sandbox'}
            </h2>
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar'
                ? 'اختبر ردود الموظف الذكي على منتجاتك الحقيقية بدون إرسال أي رسالة خارجية للعملاء.'
                : 'Test AI replies against your real catalog without sending external messages or altering live orders.'}
            </p>
          </div>
          <span className="text-xs font-semibold text-[#16A36A]">
            {language === 'ar' ? 'لا يُرسل رسائل خارجية' : 'No External Delivery'}
          </span>
        </div>

        <div className="space-y-2 max-h-56 overflow-y-auto p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247]">
          {practiceReplies.length === 0 ? (
            <div className="text-xs text-[#667085] text-center py-6">
              {language === 'ar'
                ? 'أرسل سؤالاً تجريبياً أدناه لاختبار فهم الدارجة والأسعار.'
                : 'Send a sample customer question below to test real catalog grounding.'}
            </div>
          ) : (
            practiceReplies.map((r, i) => (
              <div
                key={i}
                className={`p-2.5 rounded-xl text-xs ${
                  r.sender === 'customer'
                    ? 'bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247]'
                    : 'bg-[#101828] dark:bg-[#FF7A36] text-white'
                }`}
              >
                {r.text}
              </div>
            ))
          )}
        </div>

        <form onSubmit={handlePracticeSend} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={practicePrompt}
            onChange={(e) => setPracticePrompt(e.target.value)}
            className="flex-1 h-11 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] px-3.5 text-sm"
          />
          <Button type="submit" loading={practiceBusy} className="w-full sm:w-auto" icon={<Send className="w-4 h-4" />}>
            {language === 'ar' ? 'تجربة' : 'Test'}
          </Button>
        </form>
      </Card>

      {/* Video Lessons Library */}
      <Card padding="lg" className="space-y-4">
        <div className="flex items-center gap-2">
          <BookOpen className="w-5 h-5 text-[#FF7A36]" />
          <h2 className="text-base font-bold">
            {language === 'ar'
              ? `مكتبة الدروس التدريبية (${videoLessons.length})`
              : `Video Academy Library (${videoLessons.length})`}
          </h2>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {videoLessons.map((lesson) => {
            const done = academyProgress.completedLessons.includes(lesson.id);
            return (
              <Card key={lesson.id} padding="md" className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-semibold text-[#FF7A36]">
                      {lesson.category} · {lesson.duration}
                    </div>
                    <h3 className="text-sm font-bold mt-0.5">{lesson.title[language]}</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleLessonComplete(lesson.id)}
                    className={`p-1.5 rounded-lg cursor-pointer ${
                      done ? 'text-[#16A36A]' : 'text-[#667085]'
                    }`}
                    aria-label={`Mark ${lesson.title[language]} complete`}
                  >
                    <CheckCircle2 className="w-5 h-5" />
                  </button>
                </div>
                <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                  {lesson.summary[language]}
                </p>

                {lesson.videoUrl ? (
                  <a
                    href={lesson.videoUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#FF7A36] hover:underline"
                  >
                    <PlayCircle className="w-4 h-4" />
                    {language === 'ar' ? 'مشاهدة الفيديو' : 'Watch Lesson Video'}
                  </a>
                ) : (
                  <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                    {language === 'ar'
                      ? 'لم يضف المسؤول رابط فيديو بعد (لا توجد روابط وهمية).'
                      : 'No video URL configured yet by administrator.'}
                  </div>
                )}

                {editingLessonId === lesson.id ? (
                  <div className="flex flex-col sm:flex-row gap-2 pt-1">
                    <InputField
                      value={videoUrlInput}
                      onChange={(e) => setVideoUrlInput(e.target.value)}
                      placeholder="https://..."
                    />
                    <Button size="sm" className="w-full sm:w-auto" onClick={() => handleSaveVideoUrl(lesson.id)}>
                      {t.common.save}
                    </Button>
                  </div>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setEditingLessonId(lesson.id);
                      setVideoUrlInput(lesson.videoUrl);
                    }}
                  >
                    {language === 'ar' ? 'إضافة / تعديل رابط الفيديو' : 'Set Video URL'}
                  </Button>
                )}
              </Card>
            );
          })}
        </div>
      </Card>
    </div>
  );
};
