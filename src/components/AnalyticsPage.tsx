import React, { useMemo, useState } from 'react';
import { Download, HelpCircle } from 'lucide-react';
import type { Language, NavSectionId } from '../shared/types';
import type { WorkspaceState } from '../data/workspaceTemplates';
import { calculateRevenueBreakdown, CONFIRMED_REVENUE_STATUSES } from '../shared/orderLogic';
import { escapeCsvCell } from '../shared/security';
import { getTranslations } from '../shared/i18n';
import { Button, Card } from './ui/Primitives';

interface AnalyticsPageProps {
  workspace: WorkspaceState;
  language: Language;
  onStartTour: (section: NavSectionId) => void;
}

export const AnalyticsPage: React.FC<AnalyticsPageProps> = ({
  workspace,
  language,
  onStartTour,
}) => {
  const t = getTranslations(language);
  const [range, setRange] = useState<'7d' | '30d' | 'all'>('30d');

  const analytics = useMemo(() => {
    const cutoffMs =
      range === '7d'
        ? Date.now() - 7 * 86_400_000
        : range === '30d'
        ? Date.now() - 30 * 86_400_000
        : 0;
    const inRange = (iso?: string) => {
      if (!cutoffMs || !iso) return true;
      const ms = new Date(iso).getTime();
      return Number.isFinite(ms) ? ms >= cutoffMs : true;
    };

    const rangeOrders = workspace.orders.filter((o) => inRange(o.createdAt));
    const rangeConvs = workspace.conversations.filter((c) => inRange(c.updatedAt || c.createdAt));

    const rev = calculateRevenueBreakdown(rangeOrders);
    const confirmedOrders = rangeOrders.filter((o) =>
      CONFIRMED_REVENUE_STATUSES.has(o.status)
    );
    const aov =
      confirmedOrders.length > 0
        ? Math.round(rev.confirmedRevenue / confirmedOrders.length)
        : 0;
    const convCount = rangeConvs.length;
    const conversionRate =
      convCount > 0 ? Math.round((confirmedOrders.length / convCount) * 100) : 0;

    const allMsgs = rangeConvs.flatMap((c) => c.messages).filter((m) => inRange(m.createdAt));
    const aiCount = allMsgs.filter((m) => m.senderType === 'ai').length;
    const humanCount = allMsgs.filter((m) => m.senderType === 'human').length;
    const totalReplies = Math.max(1, aiCount + humanCount);
    const humanTakeoverRate = Math.round((humanCount / totalReplies) * 100);

    const productSales = new Map<string, { name: string; qty: number; revenue: number }>();
    for (const o of confirmedOrders) {
      for (const item of o.items) {
        const prev = productSales.get(item.productId) || {
          name: item.productName,
          qty: 0,
          revenue: 0,
        };
        prev.qty += item.quantity;
        prev.revenue += item.unitPrice * item.quantity;
        productSales.set(item.productId, prev);
      }
    }

    return {
      ...rev,
      aov,
      conversionRate,
      humanTakeoverRate,
      totalMessages: allMsgs.length,
      topProducts: Array.from(productSales.values()).sort((a, b) => b.revenue - a.revenue),
    };
  }, [workspace, range]);

  const handleExportCsv = () => {
    const rows = [
      ['Metric', 'Value', 'Definition'],
      ['Confirmed Revenue', analytics.confirmedRevenue, 'Approved/Preparing/Shipped/Delivered orders only'],
      ['Estimated Revenue', analytics.estimatedRevenue, 'Unapproved order drafts awaiting review'],
      ['Approved Orders', analytics.approvedCount, 'Orders approved by store owner'],
      ['Average Order Value', analytics.aov, 'Confirmed revenue divided by approved orders'],
      ['Conversion Rate %', analytics.conversionRate, 'Confirmed orders / total conversations'],
      ['Human Takeover Rate %', analytics.humanTakeoverRate, 'Human replies / total outbound replies'],
    ];
    const csv = rows.map((r) => r.map(escapeCsvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `analytics-${workspace.business.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#172033] dark:text-[#F8FAFC]">
            {t.nav.analytics}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'تحليلات دقيقة تفصل بين الإيرادات المؤكدة ومسودات الطلبات غير المعتمدة'
              : 'Verified analytics strictly separating confirmed revenue from unapproved order drafts'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1 p-1 rounded-xl bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247]">
            {(['7d', '30d', 'all'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                  range === r ? 'bg-[#101828] text-white dark:bg-[#FF7A36]' : 'text-[#667085]'
                }`}
              >
                {r.toUpperCase()}
              </button>
            ))}
          </div>
          <Button size="sm" variant="outline" icon={<Download className="w-4 h-4" />} onClick={handleExportCsv}>
            {t.common.exportCsv}
          </Button>
          <Button size="sm" variant="outline" icon={<HelpCircle className="w-4 h-4" />} onClick={() => onStartTour('analytics')}>
            {t.common.showMeHow}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card padding="md">
          <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar' ? 'الإيرادات المؤكدة' : 'Confirmed Revenue'}
          </div>
          <div className="font-mono-num text-2xl font-bold text-[#16A36A] mt-2">
            {analytics.confirmedRevenue.toLocaleString()} {workspace.business.currency}
          </div>
          <p className="text-[11px] text-[#667085] mt-2">
            {language === 'ar' ? 'الطلبات المعتمدة والمُسلّمة فقط' : 'Approved & delivered orders only'}
          </p>
        </Card>
        <Card padding="md">
          <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar' ? 'متوسط قيمة الطلب (AOV)' : 'Average Order Value'}
          </div>
          <div className="font-mono-num text-2xl font-bold mt-2">
            {analytics.aov.toLocaleString()} {workspace.business.currency}
          </div>
          <p className="text-[11px] text-[#667085] mt-2">
            {language === 'ar' ? 'محسوب من الطلبات المؤكدة' : 'Based on confirmed orders'}
          </p>
        </Card>
        <Card padding="md">
          <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar' ? 'معدل التحويل' : 'Conversion Rate'}
          </div>
          <div className="font-mono-num text-2xl font-bold text-[#FF7A36] mt-2">
            {analytics.conversionRate}%
          </div>
          <p className="text-[11px] text-[#667085] mt-2">
            {language === 'ar' ? 'نسبة المحادثات التي تحولت لطلبات مؤكدة' : 'Conversations converted to approved orders'}
          </p>
        </Card>
        <Card padding="md">
          <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar' ? 'نسبة التدخل البشري' : 'Human Takeover Rate'}
          </div>
          <div className="font-mono-num text-2xl font-bold mt-2">
            {analytics.humanTakeoverRate}%
          </div>
          <p className="text-[11px] text-[#667085] mt-2">
            {language === 'ar' ? 'نسبة الردود اليدوية من إجمالي الردود' : 'Manual replies out of outbound messages'}
          </p>
        </Card>
      </div>

      <Card padding="lg">
        <h2 className="text-base font-bold mb-4">
          {language === 'ar' ? 'أداء المنتجات (من المبيعات المؤكدة)' : 'Top Performing Products (Confirmed Orders)'}
        </h2>
        {analytics.topProducts.length === 0 ? (
          <p className="text-xs text-[#667085]">{t.common.empty}</p>
        ) : (
          <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] text-sm">
            {analytics.topProducts.map((item) => (
              <div key={item.name} className="py-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold">{item.name}</div>
                  <div className="text-xs text-[#667085]">
                    {item.qty} {language === 'ar' ? 'وحدة مباعة' : 'units sold'}
                  </div>
                </div>
                <div className="font-mono-num font-bold">
                  {item.revenue.toLocaleString()} {workspace.business.currency}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
};
