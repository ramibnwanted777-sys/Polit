import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  HelpCircle,
  Plus,
  ShieldCheck,
  Truck,
  XCircle,
} from 'lucide-react';
import type { Language, NavSectionId, Order, OrderStatus } from '../shared/types';
import type { WorkspaceState } from '../data/workspaceTemplates';
import {
  buildValidatedOrderItems,
  canTransitionOrderStatus,
  validateAndComputeOrder,
} from '../shared/orderLogic';
import { escapeCsvCell } from '../shared/security';
import { getTranslations } from '../shared/i18n';
import {
  isSupabaseConfigured,
  upsertOrderInSupabase,
  upsertProductInSupabase,
} from '../services/supabaseClient';
import { saveOrderToFirestore, saveProductToFirestore } from '../services/firebaseClient';
import { saveOfflineOrderDraft } from '../services/localDb';
import { createStockAlertEventKey, reportLowStockAfterChange } from '../services/stockAlerts';
import { Button, Card, InputField, Modal, SelectField, StatusLabel } from './ui/Primitives';

interface OrdersPageProps {
  workspace: WorkspaceState;
  language: Language;
  isCloudAuth?: boolean;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const OrdersPage: React.FC<OrdersPageProps> = ({
  workspace,
  language,
  isCloudAuth = false,
  onUpdateWorkspace,
  onStartTour,
  onToast,
}) => {
  const t = getTranslations(language);
  const [statusFilter, setStatusFilter] = useState<OrderStatus | 'all'>('all');
  const [reviewOrder, setReviewOrder] = useState<Order | null>(null);
  const [editDraft, setEditDraft] = useState<{
    customerName: string;
    phone: string;
    address: string;
    wilaya: string;
    productId: string;
    quantity: number;
  } | null>(null);
  const [confirmTransition, setConfirmTransition] = useState<{
    nextStatus: OrderStatus;
    tracking?: string;
  } | null>(null);
  const [trackingInput, setTrackingInput] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  // Manual Order Form State
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custAddress, setCustAddress] = useState('');
  const [selectedAreaId, setSelectedAreaId] = useState(
    workspace.business.deliveryAreas[0]?.id || ''
  );
  const [selectedProductId, setSelectedProductId] = useState(
    workspace.products[0]?.id || ''
  );
  const [quantity, setQuantity] = useState(1);

  const openReviewModal = (order: Order) => {
    setTrackingInput(order.deliveryTrackingRef || '');
    setConfirmTransition(null);
    setReviewOrder(order);
    setEditDraft({
      customerName: order.customerName,
      phone: order.phone,
      address: order.address,
      wilaya: order.wilaya,
      productId: order.items[0]?.productId || workspace.products[0]?.id || '',
      quantity: order.items[0]?.quantity || 1,
    });
  };

  const computeEditedOrder = (baseOrder: Order): Order => {
    if (!editDraft) return baseOrder;
    const matchedArea = workspace.business.deliveryAreas.find(
      (a) => a.name === editDraft.wilaya
    );
    const fee = matchedArea ? matchedArea.fee : baseOrder.deliveryFee;
    const reqItems = editDraft.productId
      ? [{ productId: editDraft.productId, quantity: Math.max(1, editDraft.quantity) }]
      : [];
    const items =
      reqItems.length > 0 && workspace.products.some((p) => p.id === editDraft.productId)
        ? buildValidatedOrderItems(reqItems, workspace.products)
        : baseOrder.items;
    const subtotal = items.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);
    return {
      ...baseOrder,
      customerName: editDraft.customerName.trim() || baseOrder.customerName,
      phone: editDraft.phone.trim(),
      address: editDraft.address.trim(),
      wilaya: editDraft.wilaya,
      items,
      subtotal,
      deliveryFee: fee,
      total: subtotal + fee,
    };
  };

  const filteredOrders = useMemo(() => {
    return workspace.orders.filter(
      (o) => statusFilter === 'all' || o.status === statusFilter
    );
  }, [workspace.orders, statusFilter]);

  const handleTransition = (order: Order, nextStatus: OrderStatus, tracking?: string) => {
    const check = canTransitionOrderStatus(order.status, nextStatus, true);
    if (!check.allowed) {
      onToast(check.reason || 'Transition not allowed.', 'error');
      return;
    }

    const updatedOrder =
      order.status === 'ready_for_approval' || order.status === 'awaiting_confirmation'
        ? computeEditedOrder(order)
        : order;
    if ((nextStatus === 'approved' || nextStatus === 'confirmed') && updatedOrder.items.length === 0) {
      onToast(
        language === 'ar'
          ? 'اختر منتجاً واحداً على الأقل قبل اعتماد الطلب.'
          : 'Select at least one product before approving this order.',
        'error'
      );
      return;
    }

    const nextUpdatedOrder: Order = {
      ...updatedOrder,
      status: nextStatus,
      deliveryTrackingRef: tracking || updatedOrder.deliveryTrackingRef,
      updatedAt: new Date().toISOString(),
    };

    const wasStockReserved =
      order.status === 'approved' ||
      order.status === 'confirmed' ||
      order.status === 'preparing' ||
      order.status === 'ready' ||
      order.status === 'submitted_to_delivery' ||
      order.status === 'shipped';
    const isNowApproving =
      !wasStockReserved && (nextStatus === 'approved' || nextStatus === 'confirmed');
    const isNowCancellingReserved =
      wasStockReserved && (nextStatus === 'cancelled' || nextStatus === 'rejected');

    const qtyDeltas = new Map<string, number>();
    if (isNowApproving) {
      for (const item of updatedOrder.items) {
        qtyDeltas.set(item.productId, (qtyDeltas.get(item.productId) || 0) - item.quantity);
      }
    } else if (isNowCancellingReserved) {
      for (const item of updatedOrder.items) {
        qtyDeltas.set(item.productId, (qtyDeltas.get(item.productId) || 0) + item.quantity);
      }
    }

    const updatedProducts = workspace.products.map((p) => {
      const delta = qtyDeltas.get(p.id);
      if (!delta) return p;
      const nextStock = Math.max(0, p.stockQuantity + delta);
      return {
        ...p,
        stockQuantity: nextStock,
        available: nextStock > 0,
        updatedAt: new Date().toISOString(),
      };
    });

    onUpdateWorkspace((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === updatedOrder.id ? nextUpdatedOrder : o)),
      products: prev.products.map((p) => {
        const delta = qtyDeltas.get(p.id);
        if (!delta) return p;
        const nextStock = Math.max(0, p.stockQuantity + delta);
        return {
          ...p,
          stockQuantity: nextStock,
          available: nextStock > 0,
          updatedAt: new Date().toISOString(),
        };
      }),
      academyProgress:
        nextStatus === 'approved' || nextStatus === 'confirmed' || nextStatus === 'delivered'
          ? { ...prev.academyProgress, orderWorkflowTested: true }
          : prev.academyProgress,
      auditLogs: [
        {
          id: `log_${Date.now()}`,
          businessId: prev.business.id,
          actorName: language === 'ar' ? 'المالك (مراجعة يدوية)' : 'Store Owner',
          action: `${updatedOrder.orderCode} -> ${nextStatus}`,
          target: `${updatedOrder.total} ${prev.business.currency}`,
          createdAt: new Date().toISOString(),
        },
        ...prev.auditLogs,
      ],
    }));

    if (isSupabaseConfigured()) {
      void upsertOrderInSupabase(workspace.business.id, nextUpdatedOrder).then((res) => {
        if (!res.ok) {
          void saveOfflineOrderDraft(workspace.business.id, nextUpdatedOrder);
        }
      });
      for (const p of updatedProducts) {
        if (qtyDeltas.has(p.id)) {
          const previousStock = workspace.products.find((item) => item.id === p.id)?.stockQuantity;
          const eventKey = createStockAlertEventKey({
            productId: p.id,
            previousStock,
            stockQuantity: p.stockQuantity,
          });
          void upsertProductInSupabase(workspace.business.id, p)
            .then((res) => {
              if (!res.ok) return;
              return reportLowStockAfterChange({
                businessId: workspace.business.id,
                productId: p.id,
                previousStock,
                stockQuantity: p.stockQuantity,
                eventKey,
              });
            })
            .catch(() => {});
        }
      }
    } else if (isCloudAuth) {
      void saveOrderToFirestore(workspace.business.id, nextUpdatedOrder).catch(() => {});
      for (const p of updatedProducts) {
        if (qtyDeltas.has(p.id)) {
          const previousStock = workspace.products.find((item) => item.id === p.id)?.stockQuantity;
          const eventKey = createStockAlertEventKey({
            productId: p.id,
            previousStock,
            stockQuantity: p.stockQuantity,
          });
          void saveProductToFirestore(workspace.business.id, p, false)
            .then(() =>
              reportLowStockAfterChange({
                businessId: workspace.business.id,
                productId: p.id,
                previousStock,
                stockQuantity: p.stockQuantity,
                eventKey,
              })
            )
            .catch(() => {});
        }
      }
    }

    setReviewOrder(null);
    setEditDraft(null);
    setConfirmTransition(null);
    setTrackingInput('');
    onToast(
      language === 'ar'
        ? `تم تحديث حالة الطلب ${updatedOrder.orderCode} إلى ${t.statuses[nextStatus]}.`
        : `Order ${updatedOrder.orderCode} updated to ${t.statuses[nextStatus]}.`,
      'success'
    );
  };

  const handleCreateOrder = (e: React.FormEvent) => {
    e.preventDefault();
    const area = workspace.business.deliveryAreas.find((a) => a.id === selectedAreaId);
    const fee = area?.fee ?? 0;
    const reqItems = [{ productId: selectedProductId, quantity }];
    const validation = validateAndComputeOrder(reqItems, workspace.products, fee);
    if (!validation.valid) {
      onToast(validation.errors[0], 'error');
      return;
    }
    const items = buildValidatedOrderItems(reqItems, workspace.products);
    const code = `OP-${1044 + workspace.orders.length}`;
    const newOrder: Order = {
      id: `ord_${Date.now()}`,
      businessId: workspace.business.id,
      orderCode: code,
      customerName: custName.trim(),
      phone: custPhone.trim(),
      address: custAddress.trim(),
      wilaya: area?.name || '',
      channel: 'manual',
      items,
      subtotal: validation.subtotal,
      deliveryFee: fee,
      total: validation.total,
      status: 'ready_for_approval',
      aiExtracted: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    onUpdateWorkspace((prev) => ({
      ...prev,
      orders: [newOrder, ...prev.orders],
    }));
    if (isSupabaseConfigured()) {
      void upsertOrderInSupabase(workspace.business.id, newOrder).then((res) => {
        if (!res.ok) {
          void saveOfflineOrderDraft(workspace.business.id, newOrder);
        }
      });
    } else if (isCloudAuth) {
      void saveOrderToFirestore(workspace.business.id, newOrder).catch(() => {});
    }
    setCreateOpen(false);
    setCustName('');
    setCustPhone('');
    setCustAddress('');
    onToast(
      language === 'ar' ? `تم إنشاء الطلب ${code} للمراجعة.` : `Order ${code} created.`,
      'success'
    );
  };

  const handleExportCsv = () => {
    const rows = [
      ['Order Code', 'Customer', 'Phone', 'Wilaya', 'Channel', 'Total', 'Status', 'Created At'],
      ...filteredOrders.map((o) => [
        o.orderCode,
        o.customerName,
        o.phone,
        o.wilaya,
        o.channel,
        o.total,
        o.status,
        o.createdAt,
      ]),
    ];
    const csv = rows.map((r) => r.map(escapeCsvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `orders-${workspace.business.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#121A2D] dark:text-[#F8FAFC]">
            {t.nav.orders}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'مراجعة واعتماد مسودات الطلبات يدوياً — المنصة لا ترسل أي طلب لشركات التوصيل تلقائياً'
              : 'Human-controlled order approval workflow — orders are never auto-submitted to delivery'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" icon={<Download className="w-4 h-4" />} onClick={handleExportCsv}>
            {t.common.exportCsv}
          </Button>
          <Button size="sm" variant="outline" icon={<HelpCircle className="w-4 h-4" />} onClick={() => onStartTour('orders')}>
            {t.common.showMeHow}
          </Button>
          <Button size="sm" variant="primary" icon={<Plus className="w-4 h-4" />} onClick={() => setCreateOpen(true)}>
            {language === 'ar' ? 'طلب جديد' : 'New Order'}
          </Button>
        </div>
      </div>

      {/* Status Filter */}
      <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247] w-full md:w-fit" data-tour-id="orders-filters">
        {(
          ['all', 'new', 'awaiting_confirmation', 'ready_for_approval', 'confirmed', 'approved', 'preparing', 'ready', 'submitted_to_delivery', 'shipped', 'delivered', 'cancelled'] as const
        ).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
              statusFilter === st
                ? 'bg-[#121A2D] text-white dark:bg-[#214FD8]'
                : 'text-[#667085] dark:text-[#A8B3C7]'
            }`}
          >
            {st === 'all' ? t.common.all : t.statuses[st] || st}
          </button>
        ))}
      </div>

      {filteredOrders.length === 0 && (
        <Card padding="lg" className="text-center text-xs text-[#667085] dark:text-[#A8B3C7]">
          {language === 'ar'
            ? 'لا توجد طلبات مطابقة لهذا التصنيف حالياً.'
            : 'No orders found for this status filter.'}
        </Card>
      )}

      {/* Mobile Orders Cards */}
      <div className="md:hidden space-y-3">
        {filteredOrders.map((order) => (
          <Card key={order.id} padding="md" className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-mono-num text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                  {order.orderCode}
                </div>
                <div className="text-sm font-semibold text-[#121A2D] dark:text-[#F8FAFC] mt-0.5">
                  {order.customerName}
                </div>
                <div className="font-mono-num text-xs text-[#667085] dark:text-[#A8B3C7]">
                  {order.phone}
                </div>
              </div>
              <StatusLabel
                label={t.statuses[order.status] || order.status}
                tone={
                  order.status === 'approved' || order.status === 'delivered'
                    ? 'success'
                    : order.status === 'ready_for_approval'
                    ? 'warning'
                    : order.status === 'rejected' || order.status === 'cancelled'
                    ? 'danger'
                    : 'info'
                }
              />
            </div>

            <div className="text-xs text-[#667085] dark:text-[#A8B3C7] space-y-1">
              <div>
                {order.wilaya} · {t.channels[order.channel]}
              </div>
              <div className="truncate">
                {order.items.map((i) => `${i.productName} × ${i.quantity}`).join('، ')}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-[#E5E7EB] dark:border-[#263247]">
              <div className="font-mono-num text-base font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                {order.total.toLocaleString()} {workspace.business.currency}
              </div>
              <Button
                size="sm"
                variant={order.status === 'ready_for_approval' ? 'primary' : 'outline'}
                onClick={() => openReviewModal(order)}
              >
                {order.status === 'ready_for_approval'
                  ? language === 'ar'
                    ? 'مراجعة واعتماد'
                    : 'Review & Approve'
                  : language === 'ar'
                  ? 'التفاصيل'
                  : 'Manage'}
              </Button>
            </div>
          </Card>
        ))}
      </div>

      {/* Desktop Orders Table */}
      <Card padding="none" className="hidden md:block overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-start">
            <thead className="bg-[#F8FAFC] dark:bg-[#0B1220] border-b border-[#E5E7EB] dark:border-[#263247] text-xs text-[#667085] dark:text-[#A8B3C7]">
              <tr>
                <th className="py-3 px-4 font-semibold text-start">#</th>
                <th className="py-3 px-4 font-semibold text-start">{language === 'ar' ? 'العميل' : 'Customer'}</th>
                <th className="py-3 px-4 font-semibold text-start">{language === 'ar' ? 'الولاية' : 'Area'}</th>
                <th className="py-3 px-4 font-semibold text-start">{t.common.channel}</th>
                <th className="py-3 px-4 font-semibold text-start">{t.common.total}</th>
                <th className="py-3 px-4 font-semibold text-start">{t.common.status}</th>
                <th className="py-3 px-4 font-semibold text-end">{t.common.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB] dark:divide-[#263247]">
              {filteredOrders.map((order) => (
                <tr key={order.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#18243A]">
                  <td className="py-3 px-4 font-mono-num font-semibold">{order.orderCode}</td>
                  <td className="py-3 px-4">
                    <div className="font-medium">{order.customerName}</div>
                    <div className="font-mono-num text-xs text-[#667085] dark:text-[#A8B3C7]">{order.phone}</div>
                  </td>
                  <td className="py-3 px-4 text-xs">{order.wilaya}</td>
                  <td className="py-3 px-4 text-xs">{t.channels[order.channel]}</td>
                  <td className="py-3 px-4 font-mono-num font-bold">
                    {order.total.toLocaleString()} {workspace.business.currency}
                  </td>
                  <td className="py-3 px-4">
                    <StatusLabel
                      label={t.statuses[order.status] || order.status}
                      tone={
                        order.status === 'approved' || order.status === 'delivered'
                          ? 'success'
                          : order.status === 'ready_for_approval'
                          ? 'warning'
                          : order.status === 'rejected' || order.status === 'cancelled'
                          ? 'danger'
                          : 'info'
                      }
                    />
                  </td>
                  <td className="py-3 px-4 text-end">
                    <Button
                      size="sm"
                      variant={order.status === 'ready_for_approval' ? 'primary' : 'outline'}
                      onClick={() => openReviewModal(order)}
                    >
                      {order.status === 'ready_for_approval'
                        ? language === 'ar'
                          ? 'مراجعة واعتماد'
                          : 'Review & Approve'
                        : language === 'ar'
                        ? 'التفاصيل'
                        : 'Manage'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Order Confirmation & Delivery Modal */}
      <Modal
        open={Boolean(reviewOrder)}
        onClose={() => {
          setReviewOrder(null);
          setEditDraft(null);
          setConfirmTransition(null);
        }}
        title={reviewOrder ? `${reviewOrder.orderCode} — ${reviewOrder.customerName}` : ''}
      >
        {reviewOrder && (() => {
          const previewOrder =
            reviewOrder.status === 'ready_for_approval' || reviewOrder.status === 'awaiting_confirmation'
              ? computeEditedOrder(reviewOrder)
              : reviewOrder;
          return (
          <div className="space-y-4 text-sm">
            {(reviewOrder.status === 'ready_for_approval' || reviewOrder.status === 'awaiting_confirmation') && editDraft ? (
              <div className="p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-3 text-xs">
                <div className="font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                  {language === 'ar'
                    ? 'تعديل تفاصيل المسودة قبل الاعتماد'
                    : 'Edit Draft Details Before Approval'}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <InputField
                    label={language === 'ar' ? 'اسم العميل' : 'Customer Name'}
                    value={editDraft.customerName}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, customerName: e.target.value })
                    }
                  />
                  <InputField
                    label={language === 'ar' ? 'الهاتف' : 'Phone'}
                    value={editDraft.phone}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, phone: e.target.value })
                    }
                  />
                  <SelectField
                    label={language === 'ar' ? 'الولاية / التوصيل' : 'Delivery Area'}
                    value={editDraft.wilaya}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, wilaya: e.target.value })
                    }
                  >
                    <option value="">—</option>
                    {workspace.business.deliveryAreas.map((a) => (
                      <option key={a.id} value={a.name}>
                        {a.name} ({a.fee} {workspace.business.currency})
                      </option>
                    ))}
                  </SelectField>
                  <InputField
                    label={language === 'ar' ? 'العنوان' : 'Address'}
                    value={editDraft.address}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, address: e.target.value })
                    }
                  />
                  <SelectField
                    label={language === 'ar' ? 'المنتج' : 'Product'}
                    value={editDraft.productId}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, productId: e.target.value })
                    }
                  >
                    {workspace.products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({(p.salePrice || p.price).toLocaleString()} {workspace.business.currency})
                      </option>
                    ))}
                  </SelectField>
                  <InputField
                    label={language === 'ar' ? 'الكمية' : 'Quantity'}
                    type="number"
                    min={1}
                    value={editDraft.quantity}
                    onChange={(e) =>
                      setEditDraft({
                        ...editDraft,
                        quantity: Math.max(1, Number(e.target.value) || 1),
                      })
                    }
                  />
                </div>
                {reviewOrder.aiConfidenceNote && (
                  <div className="text-[#214FD8] pt-1">{reviewOrder.aiConfidenceNote}</div>
                )}
              </div>
            ) : (
              <div className="p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-1.5 text-xs">
                <div>
                  <strong>{language === 'ar' ? 'الهاتف:' : 'Phone:'}</strong>{' '}
                  <span className="font-mono-num">{previewOrder.phone || '—'}</span>
                </div>
                <div>
                  <strong>{language === 'ar' ? 'العنوان:' : 'Address:'}</strong>{' '}
                  {previewOrder.address || '—'} ({previewOrder.wilaya || '—'})
                </div>
                {previewOrder.aiConfidenceNote && (
                  <div className="text-[#214FD8] pt-1">{previewOrder.aiConfidenceNote}</div>
                )}
              </div>
            )}

            <div className="divide-y divide-[#E5E7EB] dark:divide-[#263247] text-xs">
              {previewOrder.items.map((item, i) => (
                <div key={i} className="py-2 flex justify-between">
                  <span>
                    {item.productName} × {item.quantity} {item.variant ? `(${item.variant})` : ''}
                  </span>
                  <span className="font-mono-num font-semibold">
                    {(item.unitPrice * item.quantity).toLocaleString()} {workspace.business.currency}
                  </span>
                </div>
              ))}
              <div className="py-2 flex justify-between text-[#667085]">
                <span>{language === 'ar' ? 'رسوم التوصيل' : 'Delivery Fee'}</span>
                <span className="font-mono-num">
                  {previewOrder.deliveryFee.toLocaleString()} {workspace.business.currency}
                </span>
              </div>
              <div className="py-2 flex justify-between font-bold text-sm">
                <span>{t.common.total}</span>
                <span className="font-mono-num">
                  {previewOrder.total.toLocaleString()} {workspace.business.currency}
                </span>
              </div>
            </div>

            {confirmTransition ? (
              <div className="p-3.5 rounded-xl bg-[#EEF3FF] dark:bg-[#214FD8]/15 border border-[#214FD8]/30 space-y-2.5 text-xs">
                <div className="font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                  {language === 'ar'
                    ? `تأكيد الإجراء: تحديث ${previewOrder.orderCode} إلى "${t.statuses[confirmTransition.nextStatus]}"؟`
                    : `Confirm action: Update ${previewOrder.orderCode} to "${t.statuses[confirmTransition.nextStatus]}"?`}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant={confirmTransition.nextStatus === 'rejected' ? 'danger' : 'primary'}
                    onClick={() =>
                      handleTransition(
                        reviewOrder,
                        confirmTransition.nextStatus,
                        confirmTransition.tracking
                      )
                    }
                  >
                    {language === 'ar' ? 'نعم، تأكيد وتنفيذ' : 'Confirm & Apply'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setConfirmTransition(null)}
                  >
                    {t.common.cancel}
                  </Button>
                </div>
              </div>
            ) : (
              <>
                {(reviewOrder.status === 'ready_for_approval' || reviewOrder.status === 'awaiting_confirmation') && (
                  <div className="flex flex-wrap gap-2 pt-2">
                    <Button
                      variant="primary"
                      icon={<ShieldCheck className="w-4 h-4" />}
                      onClick={() => setConfirmTransition({ nextStatus: 'approved' })}
                    >
                      {t.common.approve}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => {
                        const saved = computeEditedOrder(reviewOrder);
                        onUpdateWorkspace((prev) => ({
                          ...prev,
                          orders: prev.orders.map((o) => (o.id === saved.id ? saved : o)),
                        }));
                        setReviewOrder(saved);
                        onToast(
                          language === 'ar' ? 'تم حفظ تعديلات المسودة.' : 'Draft edits saved.',
                          'success'
                        );
                      }}
                    >
                      {language === 'ar' ? 'حفظ التعديلات فقط' : 'Save Edits'}
                    </Button>
                    <Button
                      variant="danger"
                      icon={<XCircle className="w-4 h-4" />}
                      onClick={() => setConfirmTransition({ nextStatus: 'rejected' })}
                    >
                      {t.common.reject}
                    </Button>
                  </div>
                )}

                {(reviewOrder.status === 'approved' || reviewOrder.status === 'confirmed' || reviewOrder.status === 'preparing' || reviewOrder.status === 'ready') && (
                  <div className="space-y-3 pt-2 border-t border-[#E5E7EB] dark:border-[#263247]">
                    <InputField
                      label={
                        language === 'ar'
                          ? 'رقم تتبع شركة التوصيل (إرسال يدوي من المالك)'
                          : 'Delivery Tracking Reference (Manual Owner Submission)'
                      }
                      value={trackingInput}
                      onChange={(e) => setTrackingInput(e.target.value)}
                      placeholder="YAL-902114"
                    />
                    <div className="flex flex-wrap gap-2">
                      {reviewOrder.status !== 'ready' && (
                        <Button
                          variant="outline"
                          onClick={() => setConfirmTransition({ nextStatus: 'ready' })}
                        >
                          {language === 'ar' ? 'تجهيز الطلب (Ready)' : 'Mark Ready'}
                        </Button>
                      )}
                      <Button
                        variant="primary"
                        icon={<Truck className="w-4 h-4" />}
                        onClick={() =>
                          setConfirmTransition({
                            nextStatus: 'submitted_to_delivery',
                            tracking: trackingInput,
                          })
                        }
                      >
                        {language === 'ar' ? 'تأكيد الإرسال اليدوي للتوصيل' : 'Mark Submitted to Delivery'}
                      </Button>
                    </div>
                  </div>
                )}

                {(reviewOrder.status === 'submitted_to_delivery' || reviewOrder.status === 'shipped') && (
                  <div className="pt-2">
                    <Button
                      variant="primary"
                      icon={<CheckCircle2 className="w-4 h-4" />}
                      onClick={() => setConfirmTransition({ nextStatus: 'delivered' })}
                    >
                      {language === 'ar' ? 'تأكيد تسليم الطلب للعميل' : 'Mark as Delivered'}
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
          );
        })()}
      </Modal>

      {/* New Order Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={language === 'ar' ? 'إنشاء طلب جديد (يتطلب الاعتماد)' : 'Create New Order Draft'}
      >
        <form onSubmit={handleCreateOrder} className="space-y-3.5">
          <InputField
            label={language === 'ar' ? 'اسم العميل' : 'Customer Name'}
            value={custName}
            onChange={(e) => setCustName(e.target.value)}
            required
          />
          <InputField
            label={language === 'ar' ? 'رقم الهاتف' : 'Phone'}
            value={custPhone}
            onChange={(e) => setCustPhone(e.target.value)}
            required
          />
          <InputField
            label={language === 'ar' ? 'العنوان' : 'Address'}
            value={custAddress}
            onChange={(e) => setCustAddress(e.target.value)}
          />
          <SelectField
            label={language === 'ar' ? 'منطقة التوصيل' : 'Delivery Area'}
            value={selectedAreaId}
            onChange={(e) => setSelectedAreaId(e.target.value)}
          >
            {workspace.business.deliveryAreas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.fee} {workspace.business.currency})
              </option>
            ))}
          </SelectField>
          <SelectField
            label={language === 'ar' ? 'المنتج' : 'Product'}
            value={selectedProductId}
            onChange={(e) => setSelectedProductId(e.target.value)}
          >
            {workspace.products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} — {(p.salePrice || p.price).toLocaleString()} {workspace.business.currency} (Stock: {p.stockQuantity})
              </option>
            ))}
          </SelectField>
          <InputField
            label={language === 'ar' ? 'الكمية' : 'Quantity'}
            type="number"
            min={1}
            value={quantity}
            onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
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
