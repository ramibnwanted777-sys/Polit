import React, { useState } from 'react';
import { HelpCircle, Plus, ShieldCheck, Trash2, Zap } from 'lucide-react';
import type { AutomationRule, ChannelType, Language, NavSectionId } from '../shared/types';
import type { WorkspaceState } from '../data/demoSeed';
import { getTranslations } from '../shared/i18n';
import { saveAutomationToFirestore, deleteAutomationFromFirestore } from '../services/firebaseClient';
import { Button, Card, InputField, Modal, SelectField, ToggleSwitch } from './ui/Primitives';

interface AutomationsPageProps {
  workspace: WorkspaceState;
  language: Language;
  isCloudAuth?: boolean;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const AutomationsPage: React.FC<AutomationsPageProps> = ({
  workspace,
  language,
  isCloudAuth = false,
  onUpdateWorkspace,
  onStartTour,
  onToast,
}) => {
  const t = getTranslations(language);
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [trigger, setTrigger] = useState<AutomationRule['trigger']>('new_message');
  const [conditionChannel, setConditionChannel] = useState<ChannelType | 'all'>('all');
  const [conditionDetail, setConditionDetail] = useState('');
  const [action, setAction] = useState<AutomationRule['action']>('create_order_draft');
  const [requiresHumanApproval, setRequiresHumanApproval] = useState(true);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const rule: AutomationRule = {
      id: `auto_${Date.now()}`,
      businessId: workspace.business.id,
      name: name.trim(),
      trigger,
      conditionChannel,
      conditionDetail: conditionDetail.trim() || 'Always',
      action,
      enabled: true,
      requiresHumanApproval,
      executionsCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    if (isCloudAuth && !workspace.business.isDemo) {
      try {
        await saveAutomationToFirestore(workspace.business.id, rule);
      } catch (err) {
        onToast(
          err instanceof Error
            ? err.message
            : language === 'ar'
            ? 'تعذر حفظ قاعدة الأتمتة في قاعدة البيانات.'
            : 'Failed to save automation rule.',
          'error'
        );
        return;
      }
    }
    onUpdateWorkspace((prev) => ({
      ...prev,
      automations: [rule, ...prev.automations],
    }));
    setModalOpen(false);
    setName('');
    setConditionDetail('');
    onToast(language === 'ar' ? 'تم إنشاء وحفظ قاعدة الأتمتة.' : 'Automation rule created and saved.', 'success');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#172033] dark:text-[#F8FAFC]">
            {t.nav.automations}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'منشئ قواعد الأتمتة: المشغّل ← الشرط ← الإجراء مع فرض الموافقة البشرية للإجراءات الحساسة'
              : 'Visual Trigger -> Condition -> Action builder with human-approval safeguards'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" icon={<HelpCircle className="w-4 h-4" />} onClick={() => onStartTour('automations')}>
            {t.common.showMeHow}
          </Button>
          <Button size="sm" variant="primary" icon={<Plus className="w-4 h-4" />} onClick={() => setModalOpen(true)}>
            {language === 'ar' ? 'قاعدة أتمتة جديدة' : 'New Automation'}
          </Button>
        </div>
      </div>

      <div className="space-y-4">
        {workspace.automations.map((rule) => (
          <Card key={rule.id} padding="md">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Zap className="w-4 h-4 text-[#FF7A36]" />
                  <span className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
                    {rule.name}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#667085] dark:text-[#A8B3C7]">
                  <span>
                    <strong className="text-[#172033] dark:text-[#F8FAFC]">
                      {language === 'ar' ? 'المشغّل:' : 'Trigger:'}
                    </strong>{' '}
                    {rule.trigger}
                  </span>
                  <span aria-hidden="true">→</span>
                  <span>
                    <strong className="text-[#172033] dark:text-[#F8FAFC]">
                      {language === 'ar' ? 'الشرط:' : 'Condition:'}
                    </strong>{' '}
                    {rule.conditionDetail}
                  </span>
                  <span aria-hidden="true">→</span>
                  <span>
                    <strong className="text-[#172033] dark:text-[#F8FAFC]">
                      {language === 'ar' ? 'الإجراء:' : 'Action:'}
                    </strong>{' '}
                    {rule.action}
                  </span>
                </div>
                {rule.requiresHumanApproval && (
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#16A36A]">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {language === 'ar'
                      ? 'يتطلب موافقة بشرية قبل التنفيذ النهائي'
                      : 'Requires human approval before execution'}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-4">
                <span className="font-mono-num text-xs text-[#667085]">
                  {rule.executionsCount} {language === 'ar' ? 'تنفيذ' : 'runs'}
                </span>
                <ToggleSwitch
                  checked={rule.enabled}
                  onChange={async (enabled) => {
                    const updatedRule: AutomationRule = {
                      ...rule,
                      enabled,
                      updatedAt: new Date().toISOString(),
                    };
                    if (isCloudAuth && !workspace.business.isDemo) {
                      try {
                        await saveAutomationToFirestore(workspace.business.id, updatedRule);
                      } catch (err) {
                        onToast(
                          err instanceof Error ? err.message : 'Failed to update automation rule.',
                          'error'
                        );
                        return;
                      }
                    }
                    onUpdateWorkspace((prev) => ({
                      ...prev,
                      automations: prev.automations.map((r) =>
                        r.id === rule.id ? updatedRule : r
                      ),
                    }));
                  }}
                  label={rule.enabled ? (language === 'ar' ? 'نشط' : 'Active') : (language === 'ar' ? 'متوقف' : 'Paused')}
                />
                <button
                  type="button"
                  aria-label={`Delete ${rule.name}`}
                  onClick={async () => {
                    if (isCloudAuth && !workspace.business.isDemo) {
                      try {
                        await deleteAutomationFromFirestore(workspace.business.id, rule.id);
                      } catch (err) {
                        onToast(
                          err instanceof Error ? err.message : 'Failed to delete automation rule.',
                          'error'
                        );
                        return;
                      }
                    }
                    onUpdateWorkspace((prev) => ({
                      ...prev,
                      automations: prev.automations.filter((r) => r.id !== rule.id),
                    }));
                  }}
                  className="p-2 text-[#667085] hover:text-[#E5484D] cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          </Card>
        ))}
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={language === 'ar' ? 'إنشاء قاعدة أتمتة' : 'Create Automation Rule'}
      >
        <form onSubmit={handleCreate} className="space-y-3.5">
          <InputField
            label={language === 'ar' ? 'اسم القاعدة' : 'Rule Name'}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <SelectField
            label={language === 'ar' ? 'المشغّل (Trigger)' : 'Trigger'}
            value={trigger}
            onChange={(e) => setTrigger(e.target.value as AutomationRule['trigger'])}
          >
            <option value="new_message">New Message / رسالة جديدة</option>
            <option value="new_customer">New Customer / عميل جديد</option>
            <option value="order_created">Order Created / إنشاء طلب</option>
            <option value="order_approved">Order Approved / اعتماد طلب</option>
            <option value="order_cancelled">Order Cancelled / إلغاء طلب</option>
            <option value="low_stock">Low Stock / انخفاض المخزون</option>
            <option value="conversation_inactive">Conversation Inactive / خمول محادثة</option>
          </SelectField>
          <SelectField
            label={t.common.channel}
            value={conditionChannel}
            onChange={(e) => setConditionChannel(e.target.value as ChannelType | 'all')}
          >
            <option value="all">{t.common.all}</option>
            <option value="instagram">Instagram</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="messenger">Messenger</option>
          </SelectField>
          <InputField
            label={language === 'ar' ? 'تفصيل الشرط' : 'Condition Detail'}
            value={conditionDetail}
            onChange={(e) => setConditionDetail(e.target.value)}
            placeholder={language === 'ar' ? 'مثال: خارج ساعات العمل' : 'e.g. Outside business hours'}
          />
          <SelectField
            label={language === 'ar' ? 'الإجراء (Action)' : 'Action'}
            value={action}
            onChange={(e) => setAction(e.target.value as AutomationRule['action'])}
          >
            <option value="send_reply">Send Reply / إرسال رد</option>
            <option value="notify_owner">Notify Owner / تنبيه المالك</option>
            <option value="assign_conversation">Assign Conversation / تعيين موظف</option>
            <option value="add_tag">Add Tag / إضافة وسم</option>
            <option value="create_order_draft">Create Order Draft / مسودة طلب</option>
            <option value="pause_ai">Pause AI / إيقاف الذكاء</option>
            <option value="escalate_human">Escalate to Human / تصعيد لبشري</option>
          </SelectField>
          <ToggleSwitch
            checked={requiresHumanApproval}
            onChange={setRequiresHumanApproval}
            label={language === 'ar' ? 'يتطلب موافقة بشرية' : 'Require Human Approval'}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setModalOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit" variant="primary">
              {t.common.save}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
