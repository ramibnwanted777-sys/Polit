import React, { useMemo, useState } from 'react';
import { Download, HelpCircle, Plus, Search, Trash2 } from 'lucide-react';
import type { Customer, Language, NavSectionId, OrderChannel } from '../shared/types';
import type { WorkspaceState } from '../data/demoSeed';
import { escapeCsvCell } from '../shared/security';
import { getTranslations } from '../shared/i18n';
import { saveCustomerToFirestore, deleteCustomerFromFirestore } from '../services/firebaseClient';
import { Button, Card, InputField, Modal, SelectField } from './ui/Primitives';

interface CustomersPageProps {
  workspace: WorkspaceState;
  language: Language;
  isCloudAuth?: boolean;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const CustomersPage: React.FC<CustomersPageProps> = ({
  workspace,
  language,
  isCloudAuth = false,
  onUpdateWorkspace,
  onStartTour,
  onToast,
}) => {
  const t = getTranslations(language);
  const [search, setSearch] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [channel, setChannel] = useState<OrderChannel>('whatsapp');
  const [notes, setNotes] = useState('');

  const duplicatePhones = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of workspace.customers) {
      if (c.phone) counts.set(c.phone, (counts.get(c.phone) || 0) + 1);
    }
    return counts;
  }, [workspace.customers]);

  const filtered = useMemo(() => {
    return workspace.customers.filter(
      (c) =>
        !search.trim() ||
        c.fullName.toLowerCase().includes(search.toLowerCase()) ||
        c.phone.includes(search.trim())
    );
  }, [workspace.customers, search]);

  const handleAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) return;
    const customer: Customer = {
      id: `cust_${Date.now()}`,
      businessId: workspace.business.id,
      fullName: fullName.trim(),
      phone: phone.trim(),
      channel,
      tags: ['جديد'],
      notes: notes.trim(),
      totalOrders: 0,
      confirmedSpending: 0,
      lastInteraction: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    if (isCloudAuth && !workspace.business.isDemo) {
      try {
        await saveCustomerToFirestore(workspace.business.id, customer);
      } catch (err) {
        onToast(
          err instanceof Error
            ? err.message
            : language === 'ar'
            ? 'تعذر حفظ بيانات العميل في السحابة.'
            : 'Failed to save customer to cloud database.',
          'error'
        );
        return;
      }
    }
    onUpdateWorkspace((prev) => ({
      ...prev,
      customers: [customer, ...prev.customers],
    }));
    setCreateOpen(false);
    setFullName('');
    setPhone('');
    setNotes('');
    onToast(language === 'ar' ? 'تمت إضافة وحفظ العميل.' : 'Customer added and saved.', 'success');
  };

  const handleExportCsv = () => {
    const rows = [
      ['Name', 'Phone', 'Channel', 'Total Orders', 'Confirmed Spending', 'Notes'],
      ...filtered.map((c) => [
        c.fullName,
        c.phone,
        c.channel,
        c.totalOrders,
        c.confirmedSpending,
        c.notes,
      ]),
    ];
    const csv = rows.map((r) => r.map(escapeCsvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `customers-${workspace.business.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#172033] dark:text-[#F8FAFC]">
            {t.nav.customers}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'سجل العملاء الموحد، كشف التكرار، وملاحظات الفريق'
              : 'Unified Customer CRM, duplicate detection, and confirmed spending records'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" icon={<Download className="w-4 h-4" />} onClick={handleExportCsv}>
            {t.common.exportCsv}
          </Button>
          <Button size="sm" variant="outline" icon={<HelpCircle className="w-4 h-4" />} onClick={() => onStartTour('customers')}>
            {t.common.showMeHow}
          </Button>
          <Button size="sm" variant="primary" icon={<Plus className="w-4 h-4" />} onClick={() => setCreateOpen(true)}>
            {language === 'ar' ? 'إضافة عميل' : 'Add Customer'}
          </Button>
        </div>
      </div>

      <div className="relative w-full sm:w-80">
        <Search className="w-4 h-4 text-[#667085] absolute top-3.5 ltr:left-3 rtl:right-3" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t.common.search}
          aria-label={t.common.search}
          className="w-full h-11 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111C2E] ltr:pl-9 ltr:pr-3 rtl:pr-9 rtl:pl-3 text-sm"
        />
      </div>

      {/* Mobile Customer Cards */}
      <div className="md:hidden space-y-3">
        {filtered.map((c) => {
          const isDup = (duplicatePhones.get(c.phone) || 0) > 1;
          return (
            <Card key={c.id} padding="md" className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-[#172033] dark:text-[#F8FAFC]">
                    {c.fullName}
                  </div>
                  <div className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-0.5">
                    {c.tags.join(' · ')}
                    {isDup && (
                      <span className="text-[#F5A623] font-semibold ms-2">
                        · {language === 'ar' ? 'رقم مكرر' : 'Duplicate phone'}
                      </span>
                    )}
                  </div>
                </div>
                <span className="text-xs font-medium text-[#667085] dark:text-[#A8B3C7] shrink-0">
                  {t.channels[c.channel]}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#667085] dark:text-[#A8B3C7]">
                <span className="font-mono-num">{c.phone || '—'}</span>
                <span className="font-mono-num">
                  {c.totalOrders} {language === 'ar' ? 'طلبات' : 'orders'}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-[#E5E7EB] dark:border-[#263247]">
                <div className="font-mono-num text-sm font-bold text-[#16A36A]">
                  {c.confirmedSpending.toLocaleString()} {workspace.business.currency}
                </div>
                <Button size="sm" variant="outline" onClick={() => setSelectedCustomer(c)}>
                  {language === 'ar' ? 'ملف العميل' : 'Details'}
                </Button>
              </div>
            </Card>
          );
        })}
      </div>

      <Card padding="none" className="hidden md:block overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-start">
            <thead className="bg-[#F8FAFC] dark:bg-[#0B1220] border-b border-[#E5E7EB] dark:border-[#263247] text-xs text-[#667085] dark:text-[#A8B3C7]">
              <tr>
                <th className="py-3 px-4 text-start font-semibold">{language === 'ar' ? 'العميل' : 'Customer'}</th>
                <th className="py-3 px-4 text-start font-semibold">{language === 'ar' ? 'الهاتف' : 'Phone'}</th>
                <th className="py-3 px-4 text-start font-semibold">{t.common.channel}</th>
                <th className="py-3 px-4 text-start font-semibold">{language === 'ar' ? 'الطلبات' : 'Orders'}</th>
                <th className="py-3 px-4 text-start font-semibold">{language === 'ar' ? 'الإنفاق المؤكد' : 'Confirmed Spend'}</th>
                <th className="py-3 px-4 text-end font-semibold">{t.common.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB] dark:divide-[#263247]">
              {filtered.map((c) => {
                const isDup = (duplicatePhones.get(c.phone) || 0) > 1;
                return (
                  <tr key={c.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#18243A]">
                    <td className="py-3 px-4">
                      <div className="font-semibold">{c.fullName}</div>
                      <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                        {c.tags.join(' · ')}
                        {isDup && (
                          <span className="text-[#F5A623] font-semibold ms-2">
                            · {language === 'ar' ? 'رقم مكرر' : 'Duplicate phone'}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono-num text-xs">{c.phone || '—'}</td>
                    <td className="py-3 px-4 text-xs">{t.channels[c.channel]}</td>
                    <td className="py-3 px-4 font-mono-num">{c.totalOrders}</td>
                    <td className="py-3 px-4 font-mono-num font-bold text-[#16A36A]">
                      {c.confirmedSpending.toLocaleString()} {workspace.business.currency}
                    </td>
                    <td className="py-3 px-4 text-end">
                      <Button size="sm" variant="outline" onClick={() => setSelectedCustomer(c)}>
                        {language === 'ar' ? 'ملف العميل' : 'Details'}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Customer Detail Modal */}
      <Modal
        open={Boolean(selectedCustomer)}
        onClose={() => setSelectedCustomer(null)}
        title={selectedCustomer?.fullName || ''}
      >
        {selectedCustomer && (
          <div className="space-y-4 text-sm">
            <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {t.channels[selectedCustomer.channel]} ·{' '}
              <span className="font-mono-num">{selectedCustomer.phone}</span>
            </div>
            <div>
              <label className="text-xs font-medium">{language === 'ar' ? 'ملاحظات الفريق' : 'Team Notes'}</label>
              <textarea
                rows={3}
                value={selectedCustomer.notes}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedCustomer({ ...selectedCustomer, notes: val });
                  onUpdateWorkspace((prev) => ({
                    ...prev,
                    customers: prev.customers.map((c) =>
                      c.id === selectedCustomer.id ? { ...c, notes: val } : c
                    ),
                  }));
                }}
                className="mt-1.5 w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-3 text-xs"
              />
            </div>
            <div className="flex flex-wrap justify-between items-center gap-2 pt-3 border-t border-[#E5E7EB] dark:border-[#263247]">
              <Button
                size="sm"
                variant="danger"
                icon={<Trash2 className="w-3.5 h-3.5" />}
                onClick={async () => {
                  const targetId = selectedCustomer.id;
                  if (isCloudAuth && !workspace.business.isDemo) {
                    try {
                      await deleteCustomerFromFirestore(workspace.business.id, targetId);
                    } catch (err) {
                      onToast(
                        err instanceof Error ? err.message : 'Failed to delete customer from database.',
                        'error'
                      );
                      return;
                    }
                  }
                  onUpdateWorkspace((prev) => ({
                    ...prev,
                    customers: prev.customers.filter((c) => c.id !== targetId),
                  }));
                  setSelectedCustomer(null);
                  onToast(
                    language === 'ar'
                      ? 'تم حذف بيانات العميل استجابةً لطلب الخصوصية.'
                      : 'Customer data deleted.',
                    'info'
                  );
                }}
              >
                {language === 'ar' ? 'حذف بيانات العميل' : 'Delete Customer Data'}
              </Button>
              <Button
                size="sm"
                variant="primary"
                onClick={async () => {
                  const updatedCustomer: Customer = {
                    ...selectedCustomer,
                    updatedAt: new Date().toISOString(),
                  };
                  if (isCloudAuth && !workspace.business.isDemo) {
                    try {
                      await saveCustomerToFirestore(workspace.business.id, updatedCustomer);
                      onToast(
                        language === 'ar' ? 'تم حفظ ملاحظات العميل.' : 'Customer notes saved.',
                        'success'
                      );
                    } catch (err) {
                      onToast(
                        err instanceof Error ? err.message : 'Failed to save customer notes.',
                        'error'
                      );
                      return;
                    }
                  }
                  setSelectedCustomer(null);
                }}
              >
                {language === 'ar' ? 'حفظ وإغلاق' : 'Save & Close'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Add Customer Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={language === 'ar' ? 'إضافة عميل جديد' : 'Add Customer'}
      >
        <form onSubmit={handleAddCustomer} className="space-y-3.5">
          <InputField
            label={language === 'ar' ? 'الاسم الكامل' : 'Full Name'}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            required
          />
          <InputField
            label={language === 'ar' ? 'رقم الهاتف' : 'Phone'}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
          <SelectField
            label={t.common.channel}
            value={channel}
            onChange={(e) => setChannel(e.target.value as OrderChannel)}
          >
            <option value="whatsapp">WhatsApp</option>
            <option value="instagram">Instagram</option>
            <option value="messenger">Messenger</option>
            <option value="manual">Manual</option>
          </SelectField>
          <InputField
            label={language === 'ar' ? 'ملاحظات' : 'Notes'}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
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
