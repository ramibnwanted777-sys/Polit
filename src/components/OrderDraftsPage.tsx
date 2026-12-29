import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  HelpCircle,
  MessageSquare,
  XCircle,
} from 'lucide-react';
import type { Language, NavSectionId, Order } from '../shared/types';
import type { WorkspaceState } from '../data/workspaceTemplates';
import { buildValidatedOrderItems } from '../shared/orderLogic';
import { getTranslations } from '../shared/i18n';
import { isSupabaseConfigured, upsertOrderInSupabase, upsertProductInSupabase } from '../services/supabaseClient';
import { saveOrderToFirestore, saveProductToFirestore } from '../services/firebaseClient';
import { Button, Card, InputField, Modal, SelectField, StatusLabel } from './ui/Primitives';

const DRAFT_STATUSES = new Set(['new', 'collecting_info', 'awaiting_confirmation', 'ready_for_approval']);

interface OrderDraftsPageProps {
  workspace: WorkspaceState;
  language: Language;
  isCloudAuth?: boolean;
  getIdToken?: () => Promise<string | null>;
  focusOrderId?: string;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onOpenConversation: (conversationId: string) => void;
  onNavigateOrders: () => void;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

function missingOrderFields(order: Order): string[] {
  const missing: string[] = [];
  if (!order.items?.length) missing.push('product');
  if (!order.items?.some((i) => Number(i.quantity) > 0)) missing.push('quantity');
  const name = (order.customerName || '').trim();
  if (!name || name === 'Customer' || name === 'عميل') missing.push('name');
  if ((order.phone || '').trim().length < 6) missing.push('phone');
  if (!(order.wilaya || '').trim()) missing.push('wilaya');
  if (!(order.address || '').trim()) missing.push('address');
  return missing;
}

export const OrderDraftsPage: React.FC<OrderDraftsPageProps> = ({
  workspace,
  language,
  isCloudAuth = false,
  getIdToken,
  focusOrderId,
  onUpdateWorkspace,
  onOpenConversation,
  onNavigateOrders,
  onStartTour,
  onToast,
}) => {
  const t = getTranslations(language);
  const tx = (ar: string, fr: string, en: string) =>
    language === 'ar' ? ar : language === 'fr' ? fr : en;
  const [editing, setEditing] = useState<Order | null>(null);
  const [editForm, setEditForm] = useState({
    customerName: '',
    phone: '',
    wilaya: '',
    address: '',
    productId: '',
    quantity: 1,
  });
  const [busyId, setBusyId] = useState<string | null>(null);

  const drafts = useMemo(
    () =>
      workspace.orders
        .filter((o) => DRAFT_STATUSES.has(o.status))
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)),
    [workspace.orders]
  );

  const fieldLabels: Record<string, string> = {
    product: tx('المنتج', 'Produit', 'Product'),
    quantity: tx('الكمية', 'Quantité', 'Quantity'),
    name: tx('الاسم', 'Nom', 'Name'),
    phone: tx('الهاتف', 'Téléphone', 'Phone'),
    wilaya: tx('الولاية', 'Wilaya', 'Wilaya'),
    address: tx('العنوان', 'Adresse', 'Address'),
  };

  const authHeaders = async (): Promise<Record<string, string>> => {
    const token = getIdToken ? await getIdToken() : null;
    return token ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' };
  };

  const persistOrder = (order: Order, changedProducts: typeof workspace.products = []) => {
    if (isSupabaseConfigured()) {
      void upsertOrderInSupabase(workspace.business.id, order).catch(() => {});
      for (const p of changedProducts) void upsertProductInSupabase(workspace.business.id, p).catch(() => {});
    } else if (isCloudAuth) {
      void saveOrderToFirestore(workspace.business.id, order).catch(() => {});
      for (const p of changedProducts) void saveProductToFirestore(workspace.business.id, p, false).catch(() => {});
    }
  };

  const openEdit = (order: Order) => {
    setEditing(order);
    setEditForm({
      customerName: order.customerName || '',
      phone: order.phone || '',
      wilaya: order.wilaya || '',
      address: order.address || '',
      productId: order.items[0]?.productId || workspace.products[0]?.id || '',
      quantity: order.items[0]?.quantity || 1,
    });
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const matchedArea = workspace.business.deliveryAreas.find((a) => a.name === editForm.wilaya);
    const fee = matchedArea ? matchedArea.fee : editing.deliveryFee;
    const reqItems = editForm.productId
      ? [{ productId: editForm.productId, quantity: Math.max(1, editForm.quantity) }]
      : [];
    const items =
      reqItems.length > 0 && workspace.products.some((p) => p.id === editForm.productId)
        ? buildValidatedOrderItems(reqItems, workspace.products)
        : editing.items;
    const subtotal = items.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);
    const updated: Order = {
      ...editing,
      customerName: editForm.customerName.trim() || editing.customerName,
      phone: editForm.phone.trim(),
      wilaya: editForm.wilaya,
      address: editForm.address.trim(),
      items,
      subtotal,
      deliveryFee: fee,
      total: subtotal + fee,
      updatedAt: new Date().toISOString(),
    };
    onUpdateWorkspace((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === updated.id ? updated : o)),
    }));
    persistOrder(updated);
    setEditing(null);
    onToast(tx('تم حفظ تعديلات المسودة.', 'Brouillon enregistré.', 'Draft changes saved.'), 'success');
  };

  const handleConfirm = async (order: Order) => {
    if (!DRAFT_STATUSES.has(order.status)) return;
    setBusyId(order.id);
    try {
      if (isCloudAuth) {
        const res = await fetch(`/api/orders/${encodeURIComponent(order.id)}/confirm`, {
          method: 'POST',
          headers: await authHeaders(),
          credentials: 'include',
          body: JSON.stringify({ businessId: workspace.business.id }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          order?: Order;
          products?: typeof workspace.products;
          alreadyConfirmed?: boolean;
          stockReduced?: boolean;
        };
        if (!res.ok || !data.ok || !data.order) {
          onToast(data.error || tx('تعذر تأكيد الطلب.', 'Impossible de confirmer.', 'Could not confirm order.'), 'error');
          return;
        }
        onUpdateWorkspace((prev) => ({
          ...prev,
          orders: prev.orders.map((o) => (o.id === data.order!.id ? data.order! : o)),
          products: prev.products.map((p) => {
            const updated = (data.products || []).find((x) => x.id === p.id);
            return updated || p;
          }),
        }));
        onToast(
          data.alreadyConfirmed
            ? tx('هذا الطلب مؤكد مسبقاً؛ لم يتغير المخزون.', 'Commande déjà confirmée ; stock inchangé.', 'Order was already confirmed; stock unchanged.')
            : tx('تم تأكيد الطلب ونقله إلى الطلبات، وتم خصم المخزون مرة واحدة.', 'Commande confirmée et déplacée vers Commandes ; stock déduit une seule fois.', 'Order confirmed and moved to Orders; stock reduced once.'),
          'success'
        );
        return;
      }
      // Local-demo fallback: guard with the same state check before touching stock.
      const now = new Date().toISOString();
      const updatedOrder: Order = { ...order, status: 'confirmed', updatedAt: now };
      const updatedProducts = workspace.products.map((p) => {
        const item = order.items.find((i) => i.productId === p.id);
        if (!item) return p;
        const nextStock = Math.max(0, p.stockQuantity - item.quantity);
        return { ...p, stockQuantity: nextStock, available: nextStock > 0, updatedAt: now };
      });
      onUpdateWorkspace((prev) => ({
        ...prev,
        orders: prev.orders.map((o) => (o.id === order.id ? updatedOrder : o)),
        products: prev.products.map((p) => updatedProducts.find((x) => x.id === p.id) || p),
      }));
      persistOrder(updatedOrder, updatedProducts);
      onToast(tx('تم تأكيد الطلب ونقله إلى الطلبات.', 'Commande confirmée et déplacée.', 'Order confirmed and moved.'), 'success');
    } catch {
      onToast(tx('تعذر الاتصال بالخادم لتأكيد الطلب.', 'Connexion au serveur impossible.', 'Could not reach server to confirm order.'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (order: Order) => {
    if (!DRAFT_STATUSES.has(order.status)) return;
    setBusyId(order.id);
    try {
      if (isCloudAuth) {
        const res = await fetch(`/api/orders/${encodeURIComponent(order.id)}/reject`, {
          method: 'POST',
          headers: await authHeaders(),
          credentials: 'include',
          body: JSON.stringify({ businessId: workspace.business.id }),
        });
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; order?: Order };
        if (!res.ok || !data.ok) {
          onToast(data.error || tx('تعذر رفض المسودة.', 'Impossible de rejeter.', 'Could not reject draft.'), 'error');
          return;
        }
        if (data.order) {
          onUpdateWorkspace((prev) => ({
            ...prev,
            orders: prev.orders.map((o) => (o.id === data.order!.id ? data.order! : o)),
          }));
        }
      } else {
        const rejected: Order = { ...order, status: 'rejected', updatedAt: new Date().toISOString() };
        onUpdateWorkspace((prev) => ({
          ...prev,
          orders: prev.orders.map((o) => (o.id === order.id ? rejected : o)),
        }));
        persistOrder(rejected);
      }
      onToast(tx('تم رفض المسودة.', 'Brouillon rejeté.', 'Draft rejected.'), 'info');
    } catch {
      onToast(tx('تعذر الاتصال بالخادم.', 'Serveur inaccessible.', 'Could not reach server.'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#121A2D] dark:text-[#F8FAFC]">
            {tx('مسودات الطلبات', 'Brouillons de commandes', 'Order Drafts')}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {tx(
              'راجع مسودات المحادثات، صحح النواقص، ثم أكد أو ارفض. التأكيد ينقل الطلب إلى صفحة الطلبات ويخصم المخزون مرة واحدة.',
              'Vérifiez les brouillons, complétez les champs manquants, puis confirmez ou rejetez. La confirmation déplace la commande et déduit le stock une seule fois.',
              'Review conversation drafts, fix missing fields, then confirm or reject. Confirming moves the order to Orders and reduces stock exactly once.'
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StatusLabel label={`${drafts.length} ${tx('مسودة', 'brouillons', 'drafts')}`} tone={drafts.length > 0 ? 'warning' : 'neutral'} />
          <Button size="sm" variant="outline" icon={<HelpCircle className="w-4 h-4" />} onClick={() => onStartTour('order_drafts')}>
            {t.common.showMeHow}
          </Button>
        </div>
      </div>

      {drafts.length === 0 ? (
        <Card padding="lg" className="text-center text-xs text-[#667085] dark:text-[#A8B3C7]">
          {tx('لا توجد مسودات طلبات حالياً.', 'Aucun brouillon pour le moment.', 'No order drafts right now.')}
        </Card>
      ) : (
        <div className="space-y-3" data-tour-id="order-drafts-list">
          {drafts.map((order) => {
            const missing = missingOrderFields(order);
            const isFocused = focusOrderId === order.id;
            return (
              <Card
                key={order.id}
                padding="md"
                className={`space-y-3 ${isFocused ? 'ring-2 ring-[#214FD8]' : ''}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono-num text-sm font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                        {order.orderCode}
                      </span>
                      <StatusLabel label={t.statuses[order.status] || order.status} tone="warning" />
                    </div>
                    <div className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-1">
                      {new Date(order.updatedAt).toLocaleString()}
                    </div>
                  </div>
                  <div className="font-mono-num text-base font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                    {order.total.toLocaleString()} {workspace.business.currency}
                  </div>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                  <div>
                    <div className="text-[#667085] dark:text-[#A8B3C7]">{tx('اسم العميل', 'Client', 'Customer')}</div>
                    <div className="font-semibold text-[#121A2D] dark:text-[#F8FAFC]">{order.customerName || '—'}</div>
                  </div>
                  <div>
                    <div className="text-[#667085] dark:text-[#A8B3C7]">{tx('الهاتف', 'Téléphone', 'Phone')}</div>
                    <div className="font-mono-num text-[#121A2D] dark:text-[#F8FAFC]">{order.phone || '—'}</div>
                  </div>
                  <div>
                    <div className="text-[#667085] dark:text-[#A8B3C7]">{tx('الولاية', 'Wilaya', 'Wilaya')}</div>
                    <div className="text-[#121A2D] dark:text-[#F8FAFC]">{order.wilaya || '—'}</div>
                  </div>
                  <div>
                    <div className="text-[#667085] dark:text-[#A8B3C7]">{tx('المنتج والكمية', 'Produit & quantité', 'Product & quantity')}</div>
                    <div className="text-[#121A2D] dark:text-[#F8FAFC]">
                      {order.items.length
                        ? order.items.map((i) => `${i.productName} × ${i.quantity}`).join('، ')
                        : '—'}
                    </div>
                  </div>
                </div>

                <div className="text-xs">
                  <span className="text-[#667085] dark:text-[#A8B3C7]">{tx('الحقول الناقصة:', 'Champs manquants :', 'Missing fields:')}</span>{' '}
                  {missing.length === 0 ? (
                    <span className="text-[#15803D] dark:text-[#4ADE80] font-semibold">
                      {tx('مكتملة', 'Complet', 'Complete')}
                    </span>
                  ) : (
                    <span className="text-[#B54708] dark:text-[#FDB022] font-semibold">
                      {missing.map((f) => fieldLabels[f] || f).join('، ')}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E5E7EB] dark:border-[#263247]">
                  {order.conversationId && (
                    <Button
                      size="sm"
                      variant="outline"
                      icon={<MessageSquare className="w-3.5 h-3.5" />}
                      onClick={() => onOpenConversation(order.conversationId!)}
                    >
                      {tx('فتح المحادثة', 'Ouvrir la conversation', 'Open conversation')}
                    </Button>
                  )}
                  <Button size="sm" variant="outline" icon={<Edit3 className="w-3.5 h-3.5" />} onClick={() => openEdit(order)}>
                    {tx('تعديل', 'Modifier', 'Edit')}
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    loading={busyId === order.id}
                    icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                    onClick={() => void handleConfirm(order)}
                  >
                    {tx('تأكيد', 'Confirmer', 'Confirm')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={busyId === order.id}
                    icon={<XCircle className="w-3.5 h-3.5" />}
                    onClick={() => void handleReject(order)}
                  >
                    {tx('رفض', 'Rejeter', 'Reject')}
                  </Button>
                  <button
                    type="button"
                    className="text-[11px] text-[#214FD8] underline ms-auto cursor-pointer"
                    onClick={onNavigateOrders}
                  >
                    {tx('عرض الطلبات المؤكدة', 'Voir les commandes', 'View confirmed orders')}
                  </button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title={tx('تعديل مسودة الطلب', 'Modifier le brouillon', 'Edit order draft')}>
        {editing && (
          <form onSubmit={handleSaveEdit} className="space-y-3.5">
            <InputField
              label={tx('اسم العميل', 'Nom du client', 'Customer name')}
              value={editForm.customerName}
              onChange={(e) => setEditForm({ ...editForm, customerName: e.target.value })}
            />
            <InputField
              label={tx('الهاتف', 'Téléphone', 'Phone')}
              value={editForm.phone}
              onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
            />
            <SelectField
              label={tx('الولاية', 'Wilaya', 'Wilaya')}
              value={editForm.wilaya}
              onChange={(e) => setEditForm({ ...editForm, wilaya: e.target.value })}
            >
              <option value="">—</option>
              {workspace.business.deliveryAreas.map((a) => (
                <option key={a.id} value={a.name}>{a.name}</option>
              ))}
              {editForm.wilaya && !workspace.business.deliveryAreas.some((a) => a.name === editForm.wilaya) && (
                <option value={editForm.wilaya}>{editForm.wilaya}</option>
              )}
            </SelectField>
            <InputField
              label={tx('العنوان', 'Adresse', 'Address')}
              value={editForm.address}
              onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
            />
            <SelectField
              label={tx('المنتج', 'Produit', 'Product')}
              value={editForm.productId}
              onChange={(e) => setEditForm({ ...editForm, productId: e.target.value })}
            >
              {workspace.products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({(p.salePrice || p.price).toLocaleString()} {workspace.business.currency})
                </option>
              ))}
            </SelectField>
            <InputField
              label={tx('الكمية', 'Quantité', 'Quantity')}
              type="number"
              min={1}
              value={editForm.quantity}
              onChange={(e) => setEditForm({ ...editForm, quantity: Math.max(1, Number(e.target.value) || 1) })}
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="ghost" onClick={() => setEditing(null)}>
                {t.common.cancel}
              </Button>
              <Button type="submit" variant="primary">
                {t.common.save}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
