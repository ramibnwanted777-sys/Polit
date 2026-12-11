import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Circle,
  HelpCircle,
  Link2,
  MessageSquare,
  PackagePlus,
  ShoppingBag,
  Sparkles,
  Wand2,
} from 'lucide-react';
import type { Language, NavSectionId, PlatformAiStatusSummary } from '../shared/types';
import type { WorkspaceState } from '../data/workspaceTemplates';
import { calculateRevenueBreakdown } from '../shared/orderLogic';
import {
  applySmartAutoPilot,
  computeSetupChecklist,
  generateDailyAssistantItems,
} from '../shared/autopilot';
import { getTranslations } from '../shared/i18n';
import { getFirebaseAuthHeaders } from '../services/firebaseClient';
import { Button, Card, Modal, StatusLabel } from './ui/Primitives';

interface OverviewPageProps {
  workspace: WorkspaceState;
  language: Language;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onNavigate: (section: NavSectionId) => void;
  onOpenOnboarding: () => void;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const OverviewPage: React.FC<OverviewPageProps> = ({
  workspace,
  language,
  onUpdateWorkspace,
  onNavigate,
  onOpenOnboarding,
  onStartTour,
  onToast,
}) => {
  const t = getTranslations(language);
  const [autoPilotConfirmOpen, setAutoPilotConfirmOpen] = useState(false);
  const [platformStatus, setPlatformStatus] = useState<PlatformAiStatusSummary | null>(null);
  const [autoPilotResult, setAutoPilotResult] = useState<{
    configuredActions: string[];
    pendingItems: string[];
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getFirebaseAuthHeaders()
      .then((authHeaders) =>
        fetch(`/api/ai/service-status/${encodeURIComponent(workspace.business.id)}`, {
          headers: authHeaders,
        })
      )
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data) setPlatformStatus(data as PlatformAiStatusSummary);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [workspace.business.id]);

  const uiMode = workspace.business.uiMode || 'simple';

  const stats = useMemo(() => {
    const rev = calculateRevenueBreakdown(workspace.orders);
    const totalConversations = workspace.conversations.length;
    const unreadMessages = workspace.conversations.reduce((s, c) => s + c.unreadCount, 0);
    const allMessages = workspace.conversations.flatMap((c) => c.messages);
    const aiReplies = allMessages.filter((m) => m.senderType === 'ai').length;
    const humanReplies = allMessages.filter((m) => m.senderType === 'human').length;
    const lowStockProducts = workspace.products.filter((p) => p.stockQuantity <= 5);
    const connectedChannels = workspace.integrations.filter((i) => i.status === 'connected').length;
    const connectedAi = workspace.aiProviders.filter((p) => p.enabled && p.status === 'connected').length;
    const aiActivated = Boolean(workspace.business.aiActivatedAt || workspace.academyProgress.aiActivated);

    return {
      ...rev,
      totalConversations,
      unreadMessages,
      aiReplies,
      humanReplies,
      lowStockProducts,
      totalOrders: workspace.orders.length,
      connectedChannels,
      connectedAi,
      aiActivated,
    };
  }, [workspace]);

  const checklist = useMemo(
    () => computeSetupChecklist(workspace, language),
    [workspace, language]
  );

  const assistantItems = useMemo(
    () => generateDailyAssistantItems(workspace, language),
    [workspace, language]
  );

  const currency = workspace.business.currency;
  const formatMoney = (n: number) => `${n.toLocaleString()} ${currency}`;

  const handleRunAutoPilot = () => {
    const result = applySmartAutoPilot(workspace, language);
    onUpdateWorkspace(() => result.workspace);
    setAutoPilotConfirmOpen(false);
    setAutoPilotResult({
      configuredActions: result.configuredActions,
      pendingItems: result.pendingItems,
    });
    onToast(
      language === 'ar'
        ? 'تم تشغيل التهيئة التلقائية الذكية للمتجر بنجاح!'
        : 'Smart Auto-Pilot setup applied safely!',
      'success'
    );
  };

  const labels = {
    ar: {
      title: 'لوحة تحكم متجرك',
      subtitle: 'متابعة مبسطة لحالة المتجر، الموظف الذكي، والطلبات من مكان واحد',
      autoPilotBadge: 'SMART AUTO-PILOT · الإعداد الذكي التلقائي',
      autoPilotTitle: workspace.business.autoPilotConfiguredAt
        ? 'متجرك مهيّأ بالإعداد الذكي التلقائي'
        : 'جهّز متجرك وموظفك الذكي بضغطة زر',
      autoPilotDesc:
        'يضبط النظام إعدادات العملة، اللغة، ساعات العمل، قواعد الطلبات، وتعليمات الذكاء من معلوماتك الفعلية دون اختلاق أي أسعار أو بيانات.',
      autoPilotBtn: 'تهيئة متجري تلقائياً',
      readiness: 'جاهزية المتجر',
      aiStatus: 'حالة الذكاء',
      channelsLabel: 'القنوات',
      productsLabel: 'المنتجات',
      bizInfoLabel: 'معلومات المتجر',
      pendingTasks: 'مهام متبقية',
      areaA: 'أولاً: حالة المتجر الآن',
      areaB: 'ثانياً: إجراءات سريعة',
      areaC: 'ثالثاً: أداء المبيعات والرسائل',
      assistantTitle: 'مساعدك اليومي للمتجر (YOUR BUSINESS ASSISTANT)',
      checklistTitle: 'قائمة التفعيل التلقائية',
      confirmedRev: 'الإيرادات المؤكدة',
      estimatedRev: 'طلبات بانتظار الاعتماد',
      msgsHandled: 'الرسائل المعالجة',
      pendingOrdersList: 'طلبات تحتاج موافقتك',
      recentConvs: 'أحدث المحادثات',
      lowStock: 'منتجات قاربت على النفاد',
      viewAnalytics: 'عرض التحليلات التفصيلية',
      quickSetupWizard: 'معالج الدقيقة الواحدة',
      addProductsAction: 'إضافة / استيراد منتجات',
      testAiAction: 'تهيئة واختبار الذكاء',
      connectChannelsAction: 'ربط واتساب وإنستغرام',
      reviewOrdersAction: 'مراجعة الطلبات',
    },
    fr: {
      title: 'Tableau de bord boutique',
      subtitle: 'Statut en direct, assistant IA et commandes au même endroit',
      autoPilotBadge: 'SMART AUTO-PILOT',
      autoPilotTitle: workspace.business.autoPilotConfiguredAt
        ? 'Boutique configurée avec Smart Auto-Pilot'
        : 'Préparez votre boutique automatiquement',
      autoPilotDesc:
        'Configure langue, devise, workflows commandes et instructions IA à partir de vos données réelles sans jamais inventer de prix.',
      autoPilotBtn: 'CONFIGURER MA BOUTIQUE AUTOMATIQUEMENT',
      readiness: 'Préparation globale',
      aiStatus: 'Statut IA',
      channelsLabel: 'Canaux',
      productsLabel: 'Produits',
      bizInfoLabel: 'Infos boutique',
      pendingTasks: 'Tâches restantes',
      areaA: 'ZONE A · STATUT BOUTIQUE',
      areaB: 'ZONE B · ACTIONS RAPIDES',
      areaC: 'ZONE C · PERFORMANCE COMMERCIALE',
      assistantTitle: 'VOTRE ASSISTANT BUSINESS',
      checklistTitle: 'CHECKLIST DE CONFIGURATION',
      confirmedRev: 'Revenus confirmés',
      estimatedRev: 'Brouillons en attente',
      msgsHandled: 'Messages traités',
      pendingOrdersList: 'Commandes à approuver',
      recentConvs: 'Conversations récentes',
      lowStock: 'Alertes stock faible',
      viewAnalytics: 'Analytique détaillée',
      quickSetupWizard: 'Assistant 1 minute',
      addProductsAction: 'Ajouter / Importer produits',
      testAiAction: 'Configurer & Tester l’IA',
      connectChannelsAction: 'Connecter WhatsApp / IG',
      reviewOrdersAction: 'Valider commandes',
    },
    en: {
      title: 'Store Dashboard',
      subtitle: 'Clear real-time view of your business status, AI employee, and pending orders',
      autoPilotBadge: 'SMART AUTO-PILOT',
      autoPilotTitle: workspace.business.autoPilotConfiguredAt
        ? 'Your Store is Configured with Smart Auto-Pilot'
        : 'Get Your Store & AI Employee Ready Automatically',
      autoPilotDesc:
        'Automatically prepares safe store defaults, workflows, free-AI priorities, and catalog-grounded AI instructions without inventing fake prices or policies.',
      autoPilotBtn: 'SET UP MY STORE AUTOMATICALLY',
      readiness: 'Overall Readiness',
      aiStatus: 'AI Status',
      channelsLabel: 'Channels',
      productsLabel: 'Products',
      bizInfoLabel: 'Business Info',
      pendingTasks: 'Pending Tasks',
      areaA: 'AREA A · BUSINESS STATUS',
      areaB: 'AREA B · QUICK ACTIONS',
      areaC: 'AREA C · BUSINESS PERFORMANCE',
      assistantTitle: 'YOUR BUSINESS ASSISTANT',
      checklistTitle: 'AUTOMATIC TASK CHECKLIST',
      confirmedRev: 'Confirmed Revenue',
      estimatedRev: 'Awaiting Approval',
      msgsHandled: 'AI / Human Replies',
      pendingOrdersList: 'Orders Waiting for Approval',
      recentConvs: 'Recent Conversations',
      lowStock: 'Low-Stock Alerts',
      viewAnalytics: 'Open Detailed Analytics',
      quickSetupWizard: '1-Minute Setup Wizard',
      addProductsAction: 'Add / Import Products',
      testAiAction: 'Configure & Test AI',
      connectChannelsAction: 'Connect Channels',
      reviewOrdersAction: 'Review Orders',
    },
  }[language];

  const pendingTaskCount = checklist.totalCount - checklist.completedCount;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs text-[#667085] dark:text-[#A8B3C7]">
            <span>{workspace.business.name}</span>
            <span aria-hidden="true">·</span>
            <span>
              {uiMode === 'simple'
                ? language === 'ar'
                  ? 'الوضع المبسط'
                  : 'Simple Mode'
                : language === 'ar'
                ? 'الوضع المتقدم'
                : 'Advanced Mode'}
            </span>
          </div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#172033] dark:text-[#F8FAFC] mt-0.5">
            {labels.title}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-0.5">
            {labels.subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            icon={<Wand2 className="w-4 h-4 text-[#FF7A36]" />}
            onClick={onOpenOnboarding}
          >
            {labels.quickSetupWizard}
          </Button>
          <Button
            size="sm"
            variant="outline"
            icon={<HelpCircle className="w-4 h-4" />}
            onClick={() => onStartTour('overview')}
          >
            {t.common.showMeHow}
          </Button>
        </div>
      </div>

      {/* CENTRAL HERO CARD: SMART AUTO-PILOT */}
      <Card
        padding="lg"
        className="border-[#FF7A36]/40 bg-gradient-to-br from-white via-[#FFF8F4] to-[#FFF0E8] dark:from-[#111C2E] dark:via-[#142034] dark:to-[#1C2539]"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-3 flex-1">
            <div className="text-xs font-bold tracking-wide text-[#FF7A36]">
              {labels.autoPilotBadge}
            </div>
            <h2 className="text-xl sm:text-2xl font-bold text-[#172033] dark:text-[#F8FAFC]">
              {labels.autoPilotTitle}
            </h2>
            <p className="text-xs sm:text-sm text-[#667085] dark:text-[#A8B3C7] max-w-2xl leading-relaxed">
              {labels.autoPilotDesc}
            </p>

            {/* 6 Required Status Readouts */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-2">
              <div className="p-2.5 rounded-xl bg-white/80 dark:bg-[#0B1220]/70 border border-[#E5E7EB] dark:border-[#263247]">
                <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">{labels.readiness}</div>
                <div className="font-mono-num text-base font-bold text-[#FF7A36] mt-0.5">
                  {checklist.percentage}%
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-white/80 dark:bg-[#0B1220]/70 border border-[#E5E7EB] dark:border-[#263247]">
                <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">{labels.aiStatus}</div>
                <div className="text-xs font-bold mt-1">
                  {stats.aiActivated || stats.connectedAi > 0
                    ? language === 'ar'
                      ? 'مفعّل عبر المنصة'
                      : 'Active (Platform AI)'
                    : platformStatus?.serviceStatus === 'interrupted' ||
                      platformStatus?.serviceStatus === 'quota_exhausted'
                    ? language === 'ar'
                      ? 'متوقف مؤقتاً'
                      : 'Paused Safely'
                    : platformStatus?.aiAvailable
                    ? language === 'ar'
                      ? 'جاهز للتفعيل'
                      : 'Ready to Activate'
                    : language === 'ar'
                    ? 'جاهز للإعداد'
                    : 'Ready for Setup'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-white/80 dark:bg-[#0B1220]/70 border border-[#E5E7EB] dark:border-[#263247]">
                <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">{labels.channelsLabel}</div>
                <div className="text-xs font-bold mt-1">
                  {stats.connectedChannels > 0 ? (
                    <>
                      <span dir="ltr" className="font-mono-num">{stats.connectedChannels}</span>{' '}
                      {language === 'ar' ? 'متصلة' : 'live'}
                    </>
                  ) : language === 'ar' ? (
                    <>
                      <span dir="ltr" className="font-mono-num">0</span> متصلة
                    </>
                  ) : (
                    '0 live'
                  )}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-white/80 dark:bg-[#0B1220]/70 border border-[#E5E7EB] dark:border-[#263247]">
                <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">{labels.productsLabel}</div>
                <div className="font-mono-num text-base font-bold mt-0.5">
                  {workspace.products.length}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-white/80 dark:bg-[#0B1220]/70 border border-[#E5E7EB] dark:border-[#263247]">
                <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">{labels.bizInfoLabel}</div>
                <div className="text-xs font-bold mt-1 text-[#16A36A]">
                  {workspace.business.name.trim()
                    ? language === 'ar'
                      ? 'مكتمل ✓'
                      : 'Ready ✓'
                    : language === 'ar'
                    ? 'ناقص'
                    : 'Incomplete'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-white/80 dark:bg-[#0B1220]/70 border border-[#E5E7EB] dark:border-[#263247]">
                <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">{labels.pendingTasks}</div>
                <div className="font-mono-num text-base font-bold mt-0.5">{pendingTaskCount}</div>
              </div>
            </div>
          </div>

          <div className="flex flex-col items-stretch sm:items-end gap-2 shrink-0">
            <Button
              size="lg"
              variant="primary"
              icon={<Sparkles className="w-4 h-4" />}
              onClick={() => setAutoPilotConfirmOpen(true)}
            >
              {labels.autoPilotBtn}
            </Button>
            <span className="text-[11px] text-[#667085] dark:text-[#A8B3C7] text-center sm:text-end">
              {language === 'ar'
                ? 'آمن تماماً — لا يفعّل الرد التلقائي بدون موافقتك'
                : 'Safe defaults — never sends live replies without your toggle'}
            </span>
          </div>
        </div>
      </Card>

      {/* AREA A: BUSINESS STATUS */}
      <section className="space-y-3" data-tour-id="overview-kpis">
        <h2 className="text-xs font-bold tracking-wider text-[#667085] dark:text-[#A8B3C7]">
          {labels.areaA}
        </h2>
        {platformStatus && (
          <div className="p-3 rounded-xl bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-[#172033] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'حصة الذكاء اليومية:' : 'Daily AI Quota:'}
              </span>
              <span className="font-mono-num font-bold text-[#FF7A36]">
                {platformStatus.businessDailyUsed} / {platformStatus.businessDailyLimit}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar' ? 'حالة الاشتراك:' : 'Subscription:'}{' '}
                <strong className="text-[#172033] dark:text-[#F8FAFC]">
                  {(workspace.subscription.status || 'pending').replace(/_/g, ' ').toUpperCase()}
                </strong>
              </span>
              <Button size="sm" variant="ghost" onClick={() => onNavigate('subscriptions')}>
                {language === 'ar' ? 'إدارة الاشتراك' : 'Manage Plan'}
              </Button>
            </div>
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <Card padding="md">
            <div className="text-xs font-medium text-[#667085] dark:text-[#A8B3C7]">
              {labels.confirmedRev}
            </div>
            <div className="font-mono-num text-[26px] font-bold text-[#172033] dark:text-[#F8FAFC] mt-2 leading-none">
              {formatMoney(stats.confirmedRevenue)}
            </div>
            <div className="mt-3 pt-2.5 border-t border-[#E5E7EB] dark:border-[#263247]">
              <StatusLabel label={`${stats.approvedCount} ${t.statuses.approved}`} tone="success" />
            </div>
          </Card>

          <Card padding="md">
            <div className="text-xs font-medium text-[#667085] dark:text-[#A8B3C7]">
              {labels.estimatedRev}
            </div>
            <div className="font-mono-num text-[26px] font-bold text-[#172033] dark:text-[#F8FAFC] mt-2 leading-none">
              {stats.awaitingApprovalCount}
            </div>
            <div className="mt-3 pt-2.5 border-t border-[#E5E7EB] dark:border-[#263247]">
              <StatusLabel
                label={formatMoney(stats.estimatedRevenue)}
                tone={stats.awaitingApprovalCount > 0 ? 'warning' : 'neutral'}
              />
            </div>
          </Card>

          <Card padding="md">
            <div className="text-xs font-medium text-[#667085] dark:text-[#A8B3C7]">
              {labels.msgsHandled}
            </div>
            <div dir="ltr" className="font-mono-num text-[26px] font-bold text-[#172033] dark:text-[#F8FAFC] mt-2 leading-none inline-block">
              {stats.aiReplies} / {stats.humanReplies}
            </div>
            <div className="mt-3 pt-2.5 border-t border-[#E5E7EB] dark:border-[#263247]">
              <StatusLabel
                label={`${stats.unreadMessages} ${language === 'ar' ? 'رسائل غير مقروءة' : 'unread'}`}
                tone={stats.unreadMessages > 0 ? 'info' : 'success'}
              />
            </div>
          </Card>

          <Card padding="md">
            <div className="text-xs font-medium text-[#667085] dark:text-[#A8B3C7]">
              {labels.lowStock}
            </div>
            <div className="font-mono-num text-[26px] font-bold text-[#172033] dark:text-[#F8FAFC] mt-2 leading-none">
              {stats.lowStockProducts.length}
            </div>
            <div className="mt-3 pt-2.5 border-t border-[#E5E7EB] dark:border-[#263247]">
              <StatusLabel
                label={
                  stats.lowStockProducts.length > 0
                    ? language === 'ar'
                      ? 'تحتاج إعادة تزويد'
                      : 'Restock soon'
                    : language === 'ar'
                    ? 'المخزون سليم'
                    : 'All healthy'
                }
                tone={stats.lowStockProducts.length > 0 ? 'warning' : 'success'}
              />
            </div>
          </Card>
        </div>
      </section>

      {/* AREA B: QUICK ACTIONS */}
      <section className="space-y-3">
        <h2 className="text-xs font-bold tracking-wider text-[#667085] dark:text-[#A8B3C7]">
          {labels.areaB}
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <Button
            size="lg"
            variant="outline"
            className="justify-start"
            icon={<PackagePlus className="w-4 h-4 text-[#FF7A36]" />}
            onClick={() => onNavigate('products')}
          >
            {labels.addProductsAction}
          </Button>
          <Button
            size="lg"
            variant="outline"
            className="justify-start"
            icon={<Bot className="w-4 h-4 text-[#FF7A36]" />}
            onClick={() => onNavigate('ai_employee')}
          >
            {labels.testAiAction}
          </Button>
          <Button
            size="lg"
            variant="outline"
            className="justify-start"
            icon={<Link2 className="w-4 h-4 text-[#FF7A36]" />}
            onClick={() => onNavigate('setup_assistant')}
          >
            {labels.connectChannelsAction}
          </Button>
          <Button
            size="lg"
            variant="outline"
            className="justify-start"
            icon={<ShoppingBag className="w-4 h-4 text-[#FF7A36]" />}
            onClick={() => onNavigate('orders')}
          >
            {labels.reviewOrdersAction}
          </Button>
        </div>
      </section>

      {/* YOUR BUSINESS ASSISTANT + AUTOMATIC TASK CHECKLIST */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-6 space-y-4" padding="md">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
              {labels.assistantTitle}
            </h2>
            <span className="text-xs font-semibold text-[#FF7A36]">
              {language === 'ar' ? 'توصيات مباشرة' : 'Live Insights'}
            </span>
          </div>
          <div className="space-y-2.5">
            {assistantItems.map((item) => (
              <div
                key={item.id}
                className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  {item.tone === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-[#16A36A] shrink-0" />
                  ) : (
                    <AlertTriangle
                      className={`w-4 h-4 shrink-0 ${
                        item.tone === 'danger'
                          ? 'text-[#E5484D]'
                          : item.tone === 'warning'
                          ? 'text-[#F5A623]'
                          : 'text-[#3485E4]'
                      }`}
                    />
                  )}
                  <span className="text-xs font-medium text-[#172033] dark:text-[#F8FAFC]">
                    {item.title}
                  </span>
                </div>
                <Button size="sm" variant="secondary" onClick={() => onNavigate(item.targetSection)}>
                  {item.actionLabel}
                </Button>
              </div>
            ))}
          </div>
        </Card>

        <Card className="lg:col-span-6 space-y-4" padding="md">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
              {labels.checklistTitle}
            </h2>
            <span dir="ltr" className="font-mono-num text-sm font-bold text-[#FF7A36]">
              {checklist.completedCount}/{checklist.totalCount} · {checklist.percentage}%
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-[#F1F5F9] dark:bg-[#0B1220] overflow-hidden">
            <div
              className="h-full bg-[#16A36A] transition-all duration-300"
              style={{ width: `${checklist.percentage}%` }}
            />
          </div>
          <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247]">
            {checklist.items.map((chk) => (
              <button
                key={chk.id}
                type="button"
                onClick={() => onNavigate(chk.targetSection)}
                className="w-full py-2.5 flex items-center justify-between gap-3 text-start hover:bg-[#F8FAFC] dark:hover:bg-[#18243A] px-2 rounded-lg transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  {chk.done ? (
                    <CheckCircle2 className="w-4 h-4 text-[#16A36A] shrink-0" />
                  ) : (
                    <Circle className="w-4 h-4 text-[#98A2B3] shrink-0" />
                  )}
                  <span
                    className={`text-xs font-medium ${
                      chk.done
                        ? 'text-[#667085] dark:text-[#A8B3C7] line-through'
                        : 'text-[#172033] dark:text-[#F8FAFC]'
                    }`}
                  >
                    {chk.label}
                  </span>
                </div>
                <ArrowUpRight className="w-3.5 h-3.5 text-[#667085] shrink-0" />
              </button>
            ))}
          </div>
        </Card>
      </div>

      {/* AREA C: BUSINESS PERFORMANCE */}
      <section className="space-y-3" data-tour-id="overview-pending-orders">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold tracking-wider text-[#667085] dark:text-[#A8B3C7]">
            {labels.areaC}
          </h2>
          <Button size="sm" variant="ghost" onClick={() => onNavigate('analytics')}>
            {labels.viewAnalytics}
            <ArrowUpRight className="w-3.5 h-3.5" />
          </Button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Card className="lg:col-span-6" padding="md">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                {labels.pendingOrdersList}
              </h3>
              <Button size="sm" variant="ghost" onClick={() => onNavigate('orders')}>
                {labels.reviewOrdersAction}
              </Button>
            </div>
            {workspace.orders.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar'
                  ? 'لا توجد طلبات مسجلة بعد. عند استلام رسائل العملاء، ستظهر مسودات الطلبات هنا للموافقة اليدوية.'
                  : 'No orders yet. Customer drafts and manual orders will appear here for review.'}
              </div>
            ) : (
              <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247]">
                {workspace.orders.slice(0, 4).map((ord) => (
                  <div key={ord.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[#172033] dark:text-[#F8FAFC] flex items-center gap-2">
                        <span className="font-mono-num">{ord.orderCode}</span>
                        <span aria-hidden="true">·</span>
                        <span>{ord.customerName}</span>
                      </div>
                      <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7] mt-0.5">
                        {ord.wilaya || '—'} · {t.channels[ord.channel]}
                      </div>
                    </div>
                    <div className="text-end">
                      <div className="font-mono-num text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">
                        {formatMoney(ord.total)}
                      </div>
                      <StatusLabel
                        label={t.statuses[ord.status] || ord.status}
                        tone={
                          ord.status === 'approved' || ord.status === 'confirmed' || ord.status === 'delivered'
                            ? 'success'
                            : ord.status === 'ready_for_approval' || ord.status === 'awaiting_confirmation'
                            ? 'warning'
                            : 'info'
                        }
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="lg:col-span-6" padding="md">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                {labels.recentConvs}
              </h3>
              <Button size="sm" variant="ghost" onClick={() => onNavigate('inbox')}>
                {language === 'ar' ? 'فتح الرسائل' : 'Open Messages'}
              </Button>
            </div>
            {workspace.conversations.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#667085] dark:text-[#A8B3C7]">
                {language === 'ar'
                  ? 'لا توجد محادثات بعد. اربط صفحة Facebook Messenger لبدء استقبال الرسائل.'
                  : 'No conversations yet. Connect Facebook Messenger to start receiving messages.'}
              </div>
            ) : (
              <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247]">
                {workspace.conversations.slice(0, 4).map((c) => (
                  <div key={c.id} className="py-2.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#172033] dark:text-[#F8FAFC] flex items-center gap-2">
                        <MessageSquare className="w-3.5 h-3.5 text-[#FF7A36] shrink-0" />
                        <span className="truncate">{c.customerName}</span>
                        <span className="text-[11px] font-normal text-[#667085] dark:text-[#A8B3C7]">
                          · {t.channels[c.channel]}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#667085] dark:text-[#A8B3C7] truncate mt-1">
                        {c.lastMessage}
                      </p>
                    </div>
                    <StatusLabel
                      label={t.statuses[c.status]}
                      tone={c.status === 'pending_human' ? 'warning' : c.status === 'resolved' ? 'success' : 'info'}
                    />
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </section>

      {/* Auto-Pilot Confirmation Modal */}
      <Modal
        open={autoPilotConfirmOpen}
        onClose={() => setAutoPilotConfirmOpen(false)}
        title={labels.autoPilotBtn}
      >
        <div className="space-y-4 text-xs">
          <p className="text-[#172033] dark:text-[#F8FAFC] leading-relaxed">
            {language === 'ar'
              ? 'سيقوم النظام تلقائياً بضبط إعدادات المتجر الافتراضية الآمنة، تجهيز قوالب الأسئلة الشائعة للفئة، توليد تعليمات الموظف الذكي من منتجاتك الفعلية، وترتيب مزودي الذكاء المجاني.'
              : 'Smart Auto-Pilot will apply safe store defaults, prepare category FAQ templates, generate grounded AI instructions, and configure free AI provider fallbacks without inventing prices or enabling live auto-replies.'}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setAutoPilotConfirmOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button variant="primary" icon={<Sparkles className="w-4 h-4" />} onClick={handleRunAutoPilot}>
              {language === 'ar' ? 'بدء التهيئة التلقائية' : 'Run Auto-Pilot Setup'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Auto-Pilot Results Summary Modal */}
      <Modal
        open={Boolean(autoPilotResult)}
        onClose={() => setAutoPilotResult(null)}
        title={language === 'ar' ? 'نتيجة التهيئة التلقائية الذكية' : 'Smart Auto-Pilot Summary'}
      >
        {autoPilotResult && (
          <div className="space-y-4 text-xs">
            <div className="space-y-1.5">
              <div className="font-bold text-[#16A36A]">
                {language === 'ar' ? 'ما تم تهيئته الآن:' : 'Automatically configured:'}
              </div>
              <ul className="space-y-1 text-[#172033] dark:text-[#F8FAFC]">
                {autoPilotResult.configuredActions.map((act, i) => (
                  <li key={i}>✓ {act}</li>
                ))}
              </ul>
            </div>
            {autoPilotResult.pendingItems.length > 0 && (
              <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-1">
                <div className="font-bold text-[#FF7A36]">
                  {language === 'ar' ? 'خطوات متبقية تتطلب تدخلك:' : 'Next items for your review:'}
                </div>
                <ul className="space-y-1 text-[#667085] dark:text-[#A8B3C7]">
                  {autoPilotResult.pendingItems.map((p, i) => (
                    <li key={i}>• {p}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="primary" onClick={() => setAutoPilotResult(null)}>
                {t.common.close}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
