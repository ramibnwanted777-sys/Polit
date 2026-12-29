import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Edit3,
  FileSpreadsheet,
  HelpCircle,
  ImagePlus,
  Package,
  Plus,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { Language, NavSectionId, Product } from '../shared/types';
import type { WorkspaceState } from '../data/workspaceTemplates';
import { escapeCsvCell } from '../shared/security';
import {
  autoDetectImportColumns,
  generateSampleCatalogCsv,
  parseProductImportText,
  type ImportColumnField,
  type ImportColumnMap,
} from '../shared/autopilot';
import { getTranslations } from '../shared/i18n';
import { validateProductMeasurements } from '../shared/productMeasurements';
import {
  saveProductToFirestore,
  deleteProductFromFirestore,
  getFirebaseAuthHeaders,
} from '../services/firebaseClient';
import {
  deleteProductFromSupabase,
  isSupabaseConfigured,
  upsertProductInSupabase,
} from '../services/supabaseClient';
import { cacheProductsLocally } from '../services/localDb';
import { createStockAlertEventKey, reportLowStockAfterChange } from '../services/stockAlerts';
import { Button, Card, InputField, Modal, StatusLabel, ToggleSwitch } from './ui/Primitives';

interface ProductsPageProps {
  workspace: WorkspaceState;
  language: Language;
  isCloudAuth: boolean;
  isSuspended?: boolean;
  isExpired?: boolean;
  focusProductId?: string;
  focusNonce?: number;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const IMPORT_FIELDS: { id: ImportColumnField; label: Record<Language, string> }[] = [
  { id: 'name', label: { ar: 'اسم المنتج *', fr: 'Nom produit *', en: 'Product Name *' } },
  { id: 'price', label: { ar: 'السعر *', fr: 'Prix *', en: 'Price *' } },
  { id: 'salePrice', label: { ar: 'سعر التخفيض', fr: 'Prix promo', en: 'Sale Price' } },
  { id: 'stockQuantity', label: { ar: 'المخزون', fr: 'Stock', en: 'Stock' } },
  { id: 'sku', label: { ar: 'SKU / الرمز', fr: 'SKU / Code', en: 'SKU / Code' } },
  { id: 'category', label: { ar: 'الفئة', fr: 'Catégorie', en: 'Category' } },
  { id: 'sizes', label: { ar: 'المقاسات', fr: 'Tailles', en: 'Sizes' } },
  { id: 'colors', label: { ar: 'الألوان', fr: 'Couleurs', en: 'Colors' } },
  { id: 'description', label: { ar: 'الوصف', fr: 'Description', en: 'Description' } },
];

async function resizeImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 320;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.78));
      };
      img.onerror = reject;
      img.src = String(reader.result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function sanitizeProductImageUrl(url?: string): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim();
  if (!trimmed) return undefined;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Reject invalid URLs
  }
  return undefined;
}

export const ProductsPage: React.FC<ProductsPageProps> = ({
  workspace,
  language,
  isCloudAuth,
  isSuspended,
  isExpired,
  focusProductId,
  focusNonce,
  onUpdateWorkspace,
  onStartTour,
  onToast,
}) => {
  const t = getTranslations(language);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  // Add/Edit Product Form State
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [sku, setSku] = useState('');
  const [category, setCategory] = useState('');
  const [price, setPrice] = useState('0');
  const [salePrice, setSalePrice] = useState('');
  const [stockQuantity, setStockQuantity] = useState('10');
  const [sizes, setSizes] = useState('');
  const [colors, setColors] = useState('');
  const [lengthValue, setLengthValue] = useState('');
  const [widthValue, setWidthValue] = useState('');
  const [heightValue, setHeightValue] = useState('');
  const [depthValue, setDepthValue] = useState('');
  const [weightValue, setWeightValue] = useState('');
  const [dimensionUnit, setDimensionUnit] = useState<'mm' | 'cm' | 'm' | 'in'>('cm');
  const [weightUnit, setWeightUnit] = useState<'g' | 'kg'>('g');
  const [productImages, setProductImages] = useState<string[]>([]);
  const [available, setAvailable] = useState(true);

  // Import Assistant Modal State
  const [importOpen, setImportOpen] = useState(false);
  const [rawImportText, setRawImportText] = useState('');
  const [customColumnMap, setCustomColumnMap] = useState<ImportColumnMap | undefined>(undefined);
  const [importImages, setImportImages] = useState<Record<string, string>>({});

  const parsedImport = useMemo(() => {
    if (!rawImportText.trim()) return null;
    return parseProductImportText(rawImportText, workspace.products, customColumnMap);
  }, [rawImportText, workspace.products, customColumnMap]);

  const categories = useMemo(
    () => Array.from(new Set(workspace.products.map((p) => p.category).filter(Boolean))),
    [workspace.products]
  );

  useEffect(() => {
    if (!focusProductId) return;
    // Make sure the notified product is visible even if a search/filter was open.
    setSearch('');
    setCategoryFilter('all');
    setModalOpen(false);
    const frame = window.requestAnimationFrame(() => {
      const target = Array.from(document.querySelectorAll('[data-product-id]')).find(
        (el) =>
          el.getAttribute('data-product-id') === focusProductId &&
          el.getClientRects().length > 0
      );
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusProductId, focusNonce]);

  const filtered = useMemo(() => {
    return workspace.products.filter((p) => {
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (
        search.trim() &&
        !p.name.toLowerCase().includes(search.toLowerCase()) &&
        !p.sku.toLowerCase().includes(search.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [workspace.products, categoryFilter, search]);

  const openModal = (p?: Product) => {
    if (p) {
      setEditingProduct(p);
      setName(p.name);
      setDescription(p.description);
      setSku(p.sku);
      setCategory(p.category);
      setPrice(String(p.price));
      setSalePrice(p.salePrice ? String(p.salePrice) : '');
      setStockQuantity(String(p.stockQuantity));
      setSizes(p.sizes.join(', '));
      setColors(p.colors.join(', '));
      setLengthValue(typeof p.length === 'number' ? String(p.length) : '');
      setWidthValue(typeof p.width === 'number' ? String(p.width) : '');
      setHeightValue(typeof p.height === 'number' ? String(p.height) : '');
      setDepthValue(typeof p.depth === 'number' ? String(p.depth) : '');
      setWeightValue(typeof p.weight === 'number' ? String(p.weight) : '');
      setDimensionUnit((p.dimensionUnit as 'mm' | 'cm' | 'm' | 'in') || 'cm');
      setWeightUnit((p.weightUnit as 'g' | 'kg') || 'g');
      const initialImgs = [
        ...(p.imageUrl ? [p.imageUrl] : []),
        ...(Array.isArray(p.images) ? p.images : []),
      ]
        .map((u) => sanitizeProductImageUrl(u))
        .filter((u): u is string => Boolean(u));
      setProductImages(Array.from(new Set(initialImgs)).slice(0, 4));
      setAvailable(p.available);
    } else {
      if (isSuspended) {
        onToast(
          language === 'ar'
            ? 'المتجر موقوف مؤقتاً من قبل الإدارة. لا يمكن إضافة منتجات جديدة.'
            : 'Store is temporarily suspended. Cannot add new products.',
          'error'
        );
        return;
      }
      if (isExpired) {
        onToast(
          language === 'ar'
            ? 'انتهت صلاحية اشتراكك. يرجى تجديد الاشتراك لإضافة منتجات جديدة.'
            : 'Your subscription has expired. Please renew to add new products.',
          'error'
        );
        return;
      }
      setEditingProduct(null);
      setName('');
      setDescription('');
      setSku(`ATL-${workspace.products.length + 10}`);
      setCategory(categories[0] || 'عام');
      setPrice('');
      setSalePrice('');
      setStockQuantity('10');
      setSizes('');
      setColors('');
      setLengthValue('');
      setWidthValue('');
      setHeightValue('');
      setDepthValue('');
      setWeightValue('');
      setDimensionUnit('cm');
      setWeightUnit('g');
      setProductImages([]);
      setAvailable(true);
    }
    setModalOpen(true);
  };

  const handleImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const remainingSlots = Math.max(0, 4 - productImages.length);
    if (remainingSlots === 0) {
      onToast(
        language === 'ar'
          ? 'الحد الأقصى هو 4 صور لكل منتج.'
          : 'Maximum of 4 images per product reached.',
        'info'
      );
      return;
    }

    const uploaded: string[] = [];
    for (const file of files.slice(0, remainingSlots)) {
      try {
        const dataUrl = await resizeImageToDataUrl(file);
        const safe = sanitizeProductImageUrl(dataUrl);
        if (!safe) {
          onToast(
            language === 'ar' ? 'صيغة إحدى الصور غير مدعومة.' : 'Unsupported image format.',
            'error'
          );
          continue;
        }
        uploaded.push(safe);
      } catch {
        onToast(language === 'ar' ? 'تعذر قراءة الصورة.' : 'Could not load image.', 'error');
      }
    }

    if (uploaded.length > 0) {
      setProductImages((prev) => Array.from(new Set([...prev, ...uploaded])).slice(0, 4));
    }
  };

  const handleSetPrimaryImage = (idx: number) => {
    setProductImages((prev) => {
      if (idx <= 0 || idx >= prev.length) return prev;
      const target = prev[idx];
      return [target, ...prev.filter((_, i) => i !== idx)];
    });
  };

  const handleRemoveImage = (idx: number) => {
    setProductImages((prev) => prev.filter((_, i) => i !== idx));
  };

  const checkProductQuota = async (targetCountIfAdded: number): Promise<boolean> => {
    if (!isCloudAuth) return true;
    try {
      const headers = await getFirebaseAuthHeaders();
      if (!headers.Authorization) return true;
      const res = await fetch(
        `/api/subscriptions/${encodeURIComponent(workspace.business.id)}/check-quota`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({
            feature: 'add_product',
            currentProductCount: Math.max(0, targetCountIfAdded - 1),
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        allowed?: boolean;
        errorMessage?: string;
        error?: string;
      };
      if (res.ok && data.ok !== false && data.allowed !== false) {
        return true;
      }
      onToast(
        data.errorMessage ||
          data.error ||
          (language === 'ar'
            ? 'وصلت إلى الحد الأقصى للمنتجات في باقتك الحالية.'
            : 'Product limit reached for your current subscription plan.'),
        'error'
      );
      return false;
    } catch {
      return true;
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !sku.trim()) return;
    const numericPrice = Number(price);
    if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
      onToast(
        language === 'ar' ? 'يرجى إدخال سعر حقيقي أكبر من صفر.' : 'Please enter a valid price > 0.',
        'error'
      );
      return;
    }

    const isNew = !editingProduct;
    if (isNew && (isSuspended || isExpired)) {
      onToast(
        language === 'ar'
          ? 'لا يمكن إضافة منتجات جديدة أثناء إيقاف المتجر أو انتهاء الاشتراك.'
          : 'Cannot add new products while store is suspended or subscription is expired.',
        'error'
      );
      return;
    }
    if (isNew) {
      const allowed = await checkProductQuota(workspace.products.length + 1);
      if (!allowed) return;
    }
    const parseOptionalNumber = (raw: string): number | undefined => {
      const trimmed = raw.trim();
      if (!trimmed) return undefined;
      const n = Number(trimmed);
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    };
    const measurementInput = {
      length: parseOptionalNumber(lengthValue),
      width: parseOptionalNumber(widthValue),
      height: parseOptionalNumber(heightValue),
      depth: parseOptionalNumber(depthValue),
      weight: parseOptionalNumber(weightValue),
      dimensionUnit,
      weightUnit,
    };
    const measurementCheck = validateProductMeasurements(measurementInput);
    if (!measurementCheck.valid) {
      onToast(measurementCheck.errors[0] || 'Invalid product measurements.', 'error');
      return;
    }
    const sanitizedGallery = productImages
      .map((u) => sanitizeProductImageUrl(u))
      .filter((u): u is string => Boolean(u))
      .slice(0, 4);
    const safeImage = sanitizedGallery[0];
    const product: Product = {
      id: editingProduct?.id || `prod_${Date.now()}`,
      businessId: workspace.business.id,
      name: name.trim(),
      description: description.trim(),
      sku: sku.trim(),
      category: category.trim() || 'عام',
      price: numericPrice,
      salePrice: salePrice.trim() ? Math.max(0, Number(salePrice) || 0) : undefined,
      stockQuantity: Math.max(0, Number(stockQuantity) || 0),
      available,
      sizes: sizes.split(',').map((s) => s.trim()).filter(Boolean),
      colors: colors.split(',').map((c) => c.trim()).filter(Boolean),
      ...measurementInput,
      imageUrl: safeImage,
      images: sanitizedGallery,
      createdAt: editingProduct?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const previousStock = editingProduct?.stockQuantity;
    const stockChanged = isNew || previousStock !== product.stockQuantity;
    const stockAlertEventKey = stockChanged
      ? createStockAlertEventKey({
          productId: product.id,
          previousStock,
          stockQuantity: product.stockQuantity,
        })
      : '';

    onUpdateWorkspace((prev) => ({
      ...prev,
      products: isNew
        ? [product, ...prev.products]
        : prev.products.map((item) => (item.id === product.id ? product : item)),
    }));

    if (isCloudAuth) {
      if (isSupabaseConfigured()) {
        try {
          const res = await upsertProductInSupabase(workspace.business.id, product);
          if (!res.ok) {
            onToast(res.error || 'Supabase sync error', 'error');
          } else {
            if (res.product) {
              onUpdateWorkspace((prev) => ({
                ...prev,
                products: prev.products.map((item) => (item.id === product.id ? res.product! : item)),
              }));
            }
            if (stockChanged) {
              await reportLowStockAfterChange({
                businessId: workspace.business.id,
                productId: product.id,
                previousStock,
                stockQuantity: product.stockQuantity,
                eventKey: stockAlertEventKey,
              });
            }
          }
        } catch (err) {
          onToast(err instanceof Error ? err.message : 'Supabase sync error', 'error');
        }
        void cacheProductsLocally([product]);
      } else {
        try {
          await saveProductToFirestore(workspace.business.id, product, isNew);
          if (stockChanged) {
            await reportLowStockAfterChange({
              businessId: workspace.business.id,
              productId: product.id,
              previousStock,
              stockQuantity: product.stockQuantity,
              eventKey: stockAlertEventKey,
            });
          }
        } catch (err) {
          onToast(err instanceof Error ? err.message : 'Firestore sync error', 'error');
        }
      }
    }

    setModalOpen(false);
    onToast(
      language === 'ar'
        ? isNew
          ? 'تمت إضافة المنتج بنجاح.'
          : 'تم تحديث بيانات المنتج.'
        : isNew
        ? 'Product added.'
        : 'Product updated.',
      'success'
    );
  };

  const handleDelete = async (p: Product) => {
    onUpdateWorkspace((prev) => ({
      ...prev,
      products: prev.products.filter((item) => item.id !== p.id),
    }));
    if (isCloudAuth) {
      if (isSupabaseConfigured()) {
        await deleteProductFromSupabase(workspace.business.id, p.id);
      } else {
        await deleteProductFromFirestore(workspace.business.id, p.id);
      }
    }
    onToast(language === 'ar' ? 'تم حذف المنتج.' : 'Product removed.', 'info');
  };

  const handleExportCsv = () => {
    const rows = [
      ['SKU', 'Name', 'Category', 'Price', 'Sale Price', 'Stock', 'Available'],
      ...filtered.map((p) => [
        p.sku,
        p.name,
        p.category,
        p.price,
        p.salePrice ?? '',
        p.stockQuantity,
        p.available ? 'Yes' : 'No',
      ]),
    ];
    const csv = rows.map((r) => r.map(escapeCsvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `products-${workspace.business.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadSampleCsv = () => {
    const csv = generateSampleCatalogCsv();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sample-products-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      setRawImportText(content);
      const firstLine = content.split(/\r?\n/)[0] || '';
      const delim = firstLine.includes('\t') ? '\t' : firstLine.includes(';') ? ';' : ',';
      setCustomColumnMap(autoDetectImportColumns(firstLine.split(delim)));
    };
    reader.readAsText(file);
  };

  const handleImportImagesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    const next: Record<string, string> = {};
    for (const file of files) {
      try {
        const dataUrl = await resizeImageToDataUrl(file);
        const safe = sanitizeProductImageUrl(dataUrl);
        if (!safe) continue;
        const base = file.name.replace(/\.[^.]+$/, '').trim().toLowerCase();
        if (base) next[base] = safe;
      } catch {
        // Skip unreadable files
      }
    }
    setImportImages((prev) => ({ ...prev, ...next }));
    if (Object.keys(next).length > 0) {
      onToast(
        language === 'ar'
          ? `تم تجهيز ${Object.keys(next).length} صورة من جهازك. سمِّ الملف باسم SKU أو اسم المنتج لربطها تلقائياً.`
          : `${Object.keys(next).length} device photos prepared. Name each file with the SKU or product name to link it.`,
        'success'
      );
    }
  };

  const handleConfirmImport = async () => {
    if (!parsedImport) return;
    const validRows = parsedImport.rows.filter((r) => r.valid && r.price !== null);
    if (validRows.length === 0) {
      onToast(
        language === 'ar' ? 'لا توجد صفوف صالحة للاستيراد.' : 'No valid non-duplicate rows to import.',
        'error'
      );
      return;
    }
    if (isSuspended || isExpired) {
      onToast(
        language === 'ar'
          ? 'لا يمكن استيراد منتجات جديدة أثناء إيقاف المتجر أو انتهاء الاشتراك.'
          : 'Cannot import products while store is suspended or subscription is expired.',
        'error'
      );
      return;
    }
    const allowed = await checkProductQuota(workspace.products.length + validRows.length);
    if (!allowed) return;

    const now = new Date().toISOString();
    const newProducts: Product[] = validRows.map((r, idx) => {
      const matchedImage =
        sanitizeProductImageUrl(r.imageUrl) ||
        importImages[r.sku.trim().toLowerCase()] ||
        importImages[r.name.trim().toLowerCase()];
      return {
        id: `prod_imp_${Date.now()}_${idx}`,
        businessId: workspace.business.id,
        name: r.name,
        description: r.description,
        sku: r.sku,
        category: r.category,
        price: r.price!,
        salePrice: r.salePrice,
        stockQuantity: r.stockQuantity ?? 0,
        available: (r.stockQuantity ?? 0) > 0 || r.stockQuantity === null,
        sizes: r.sizes,
        colors: r.colors,
        ...(matchedImage ? { imageUrl: matchedImage, images: [matchedImage] } : {}),
        createdAt: now,
        updatedAt: now,
      };
    });

    onUpdateWorkspace((prev) => ({
      ...prev,
      products: [...newProducts, ...prev.products],
    }));

    if (isCloudAuth) {
      for (const prod of newProducts) {
        try {
          await saveProductToFirestore(workspace.business.id, prod, true);
          await reportLowStockAfterChange({
            businessId: workspace.business.id,
            productId: prod.id,
            stockQuantity: prod.stockQuantity,
            eventKey: createStockAlertEventKey({
              productId: prod.id,
              stockQuantity: prod.stockQuantity,
            }),
          });
        } catch {
          // Non-blocking per item
        }
      }
    }

    setImportOpen(false);
    setRawImportText('');
    setCustomColumnMap(undefined);
    setImportImages({});
    onToast(
      language === 'ar'
        ? `تم استيراد ${newProducts.length} منتج بنجاح!`
        : `Successfully imported ${newProducts.length} products!`,
      'success'
    );
  };

  return (
    <div className="space-y-6" data-tour-id="products-table">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#121A2D] dark:text-[#F8FAFC]">
            {t.nav.products}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'يعتمد الموظف الذكي على هذه الأسعار والكميات الحقيقية في الردود'
              : 'Real catalog inventory & prices used directly by the AI Employee'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            icon={<FileSpreadsheet className="w-4 h-4 text-[#214FD8]" />}
            onClick={() => setImportOpen(true)}
          >
            {language === 'ar' ? 'استيراد CSV / جدول' : 'Import CSV / Sheet'}
          </Button>
          <Button size="sm" variant="outline" icon={<Download className="w-4 h-4" />} onClick={handleExportCsv}>
            {t.common.exportCsv}
          </Button>
          <Button size="sm" variant="outline" icon={<HelpCircle className="w-4 h-4" />} onClick={() => onStartTour('products')}>
            {t.common.showMeHow}
          </Button>
          <Button size="sm" variant="primary" icon={<Plus className="w-4 h-4" />} onClick={() => openModal()}>
            {language === 'ar' ? 'إضافة منتج' : 'Add Product'}
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-72">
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
        <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-white dark:bg-[#111C2E] border border-[#E5E7EB] dark:border-[#263247] w-full md:w-fit">
          <button
            type="button"
            onClick={() => setCategoryFilter('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
              categoryFilter === 'all' ? 'bg-[#121A2D] text-white dark:bg-[#214FD8]' : 'text-[#667085]'
            }`}
          >
            {t.common.all}
          </button>
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                categoryFilter === cat ? 'bg-[#121A2D] text-white dark:bg-[#214FD8]' : 'text-[#667085]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Mobile Product Cards */}
      <div className="md:hidden space-y-3">
        {filtered.map((p) => {
          const isFocused = focusProductId === p.id;
          return (
          <Card
            key={p.id}
            padding="md"
            data-product-id={p.id}
            className={`space-y-3 ${
              isFocused
                ? 'ring-2 ring-[#E5484D] ring-offset-2 ring-offset-white dark:ring-offset-[#0B1220]'
                : ''
            }`}
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-3 min-w-0">
                <div className="relative w-12 h-12 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] flex items-center justify-center overflow-hidden shrink-0">
                  {sanitizeProductImageUrl(p.imageUrl || p.images?.[0]) ? (
                    <img
                      src={sanitizeProductImageUrl(p.imageUrl || p.images?.[0])}
                      alt={p.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Package className="w-5 h-5 text-[#98A2B3]" />
                  )}
                  {(p.images?.length || 0) > 1 && (
                    <span className="absolute bottom-0.5 end-0.5 px-1 rounded bg-[#121A2D]/80 text-white text-[9px] font-mono-num">
                      {p.images?.length}
                    </span>
                  )}
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-[#121A2D] dark:text-[#F8FAFC]">
                    {p.name}
                  </div>
                  <div className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-0.5">
                    <span className="font-mono-num">{p.sku}</span> · {p.category}
                  </div>
                  {(p.sizes.length > 0 || p.colors.length > 0) && (
                    <div className="text-xs text-[#667085] dark:text-[#A8B3C7] mt-0.5">
                      {p.sizes.join(' / ')} {p.colors.length ? `· ${p.colors.join(', ')}` : ''}
                    </div>
                  )}
                </div>
              </div>
              <StatusLabel
                label={
                  p.available
                    ? p.stockQuantity <= 5
                      ? language === 'ar'
                        ? 'مخزون منخفض'
                        : 'Low Stock'
                      : language === 'ar'
                      ? 'متوفر'
                      : 'In Stock'
                    : language === 'ar'
                    ? 'غير متوفر'
                    : 'Unavailable'
                }
                tone={p.available ? (p.stockQuantity <= 5 ? 'warning' : 'success') : 'danger'}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-[#E5E7EB] dark:border-[#263247]">
              <div className="space-y-0.5">
                <div className="font-mono-num text-sm flex flex-wrap items-baseline gap-2">
                  {p.salePrice && p.salePrice > 0 ? (
                    <>
                      <span className="font-bold text-[#214FD8]">
                        {p.salePrice.toLocaleString()} {workspace.business.currency}
                      </span>
                      <span className="text-xs line-through text-[#667085]">
                        {p.price.toLocaleString()}
                      </span>
                    </>
                  ) : (
                    <span className="font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                      {p.price.toLocaleString()} {workspace.business.currency}
                    </span>
                  )}
                </div>
                <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                  {language === 'ar' ? 'المخزون:' : 'Stock:'}{' '}
                  <span className={`font-mono-num font-bold ${p.stockQuantity <= 5 ? 'text-[#E5484D]' : ''}`}>
                    {p.stockQuantity}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  icon={<Edit3 className="w-3.5 h-3.5" />}
                  onClick={() => openModal(p)}
                >
                  {language === 'ar' ? 'تعديل' : 'Edit'}
                </Button>
                <button
                  type="button"
                  aria-label={`Delete ${p.name}`}
                  onClick={() => handleDelete(p)}
                  className="h-9 px-2.5 rounded-xl border border-[#E5E7EB] dark:border-[#263247] text-[#667085] hover:text-[#E5484D] hover:bg-[#FEF2F2] cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          </Card>
          );
        })}
      </div>

      {/* Desktop Products Table */}
      <Card padding="none" className="hidden md:block overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-start">
            <thead className="bg-[#F8FAFC] dark:bg-[#0B1220] border-b border-[#E5E7EB] dark:border-[#263247] text-xs text-[#667085] dark:text-[#A8B3C7]">
              <tr>
                <th className="py-3 px-4 text-start font-semibold">{language === 'ar' ? 'المنتج' : 'Product'}</th>
                <th className="py-3 px-4 text-start font-semibold">SKU</th>
                <th className="py-3 px-4 text-start font-semibold">{language === 'ar' ? 'الفئة' : 'Category'}</th>
                <th className="py-3 px-4 text-start font-semibold">{language === 'ar' ? 'السعر' : 'Price'}</th>
                <th className="py-3 px-4 text-start font-semibold">{language === 'ar' ? 'المخزون' : 'Stock'}</th>
                <th className="py-3 px-4 text-start font-semibold">{t.common.status}</th>
                <th className="py-3 px-4 text-end font-semibold">{t.common.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB] dark:divide-[#263247]">
              {filtered.map((p) => {
                const isFocused = focusProductId === p.id;
                return (
                <tr
                  key={p.id}
                  data-product-id={p.id}
                  className={`hover:bg-[#F8FAFC] dark:hover:bg-[#18243A] ${
                    isFocused
                      ? 'bg-[#FEF2F2] dark:bg-[#2A1215] ring-2 ring-inset ring-[#E5484D]'
                      : ''
                  }`}
                >
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-3">
                      <div className="relative w-10 h-10 rounded-lg border border-[#E5E7EB] dark:border-[#263247] bg-[#F8FAFC] dark:bg-[#0B1220] flex items-center justify-center overflow-hidden shrink-0">
                        {sanitizeProductImageUrl(p.imageUrl || p.images?.[0]) ? (
                          <img
                            src={sanitizeProductImageUrl(p.imageUrl || p.images?.[0])}
                            alt={p.name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Package className="w-4 h-4 text-[#98A2B3]" />
                        )}
                        {(p.images?.length || 0) > 1 && (
                          <span className="absolute bottom-0.5 end-0.5 px-1 rounded bg-[#121A2D]/80 text-white text-[9px] font-mono-num">
                            {p.images?.length}
                          </span>
                        )}
                      </div>
                      <div>
                        <div className="font-semibold text-[#121A2D] dark:text-[#F8FAFC]">{p.name}</div>
                        <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                          {p.sizes.join(' / ')} {p.colors.length ? `· ${p.colors.join(', ')}` : ''}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="py-3 px-4 font-mono-num text-xs">{p.sku}</td>
                  <td className="py-3 px-4 text-xs">{p.category}</td>
                  <td className="py-3 px-4 font-mono-num">
                    {p.salePrice && p.salePrice > 0 ? (
                      <div>
                        <span className="font-bold text-[#214FD8]">
                          {p.salePrice.toLocaleString()} {workspace.business.currency}
                        </span>
                        <span className="text-xs line-through text-[#667085] ms-1.5">
                          {p.price.toLocaleString()}
                        </span>
                      </div>
                    ) : (
                      <span className="font-bold">
                        {p.price.toLocaleString()} {workspace.business.currency}
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-4 font-mono-num font-semibold">
                    <span className={p.stockQuantity <= 5 ? 'text-[#E5484D]' : ''}>
                      {p.stockQuantity}
                    </span>
                  </td>
                  <td className="py-3 px-4">
                    <StatusLabel
                      label={
                        p.available
                          ? p.stockQuantity <= 5
                            ? language === 'ar'
                              ? 'مخزون منخفض'
                              : 'Low Stock'
                            : language === 'ar'
                            ? 'متوفر'
                            : 'In Stock'
                          : language === 'ar'
                          ? 'غير متوفر'
                          : 'Unavailable'
                      }
                      tone={p.available ? (p.stockQuantity <= 5 ? 'warning' : 'success') : 'danger'}
                    />
                  </td>
                  <td className="py-3 px-4 text-end">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Edit ${p.name}`}
                        onClick={() => openModal(p)}
                        className="p-2 rounded-lg text-[#667085] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] cursor-pointer"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${p.name}`}
                        onClick={() => handleDelete(p)}
                        className="p-2 rounded-lg text-[#667085] hover:text-[#E5484D] hover:bg-[#FEF2F2] cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Add/Edit Product Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          editingProduct
            ? language === 'ar'
              ? 'تعديل المنتج'
              : 'Edit Product'
            : language === 'ar'
            ? 'إضافة منتج جديد'
            : 'Add New Product'
        }
      >
        <form onSubmit={handleSave} className="space-y-3.5">
          {/* Product Multi-Image Upload (Up to 4 photos, primary image selection & delete) */}
          <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-[#121A2D] dark:text-[#F8FAFC]">
                  {language === 'ar'
                    ? `صور المنتج (${productImages.length}/4)`
                    : `Product Photos (${productImages.length}/4)`}
                </div>
                <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7]">
                  {language === 'ar'
                    ? 'يستخدمها الموظف الذكي في البحث البصري والتعرف على صور العملاء.'
                    : 'Used by visual AI search to match incoming customer photos.'}
                </div>
              </div>
              {productImages.length < 4 && (
                <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#214FD8]/15 text-[#214FD8] text-xs font-semibold cursor-pointer hover:bg-[#214FD8]/25 transition-colors">
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>{language === 'ar' ? 'إضافة صور' : 'Add Photos'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleImageFile}
                    className="hidden"
                  />
                </label>
              )}
            </div>

            {productImages.length > 0 && (
              <div className="grid grid-cols-4 gap-2">
                {productImages.map((imgUrl, idx) => (
                  <div
                    key={`${idx}-${imgUrl.slice(0, 24)}`}
                    className={`relative aspect-square rounded-xl overflow-hidden border bg-white dark:bg-[#111C2E] ${
                      idx === 0
                        ? 'border-[#214FD8] ring-2 ring-[#214FD8]/30'
                        : 'border-[#E5E7EB] dark:border-[#263247]'
                    }`}
                  >
                    <img src={imgUrl} alt={`Product ${idx + 1}`} className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() => handleSetPrimaryImage(idx)}
                      title={
                        idx === 0
                          ? language === 'ar'
                            ? 'الصورة الرئيسية'
                            : 'Primary photo'
                          : language === 'ar'
                          ? 'تعيين كرئيسية'
                          : 'Set as primary'
                      }
                      className={`absolute top-1 start-1 p-1 rounded-md text-[10px] cursor-pointer ${
                        idx === 0
                          ? 'bg-[#214FD8] text-white'
                          : 'bg-black/60 text-white hover:bg-[#214FD8]'
                      }`}
                    >
                      <Star className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveImage(idx)}
                      aria-label={language === 'ar' ? 'حذف الصورة' : 'Remove photo'}
                      className="absolute top-1 end-1 p-1 rounded-md bg-black/65 text-white hover:bg-[#E5484D] cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                    {idx === 0 && (
                      <span className="absolute bottom-1 start-1 px-1.5 py-0.5 rounded bg-[#121A2D]/80 text-white text-[9px] font-semibold">
                        {language === 'ar' ? 'رئيسية' : 'Primary'}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <InputField
            label={language === 'ar' ? 'اسم المنتج' : 'Product Name'}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <InputField label="SKU" value={sku} onChange={(e) => setSku(e.target.value)} required />
            <InputField
              label={language === 'ar' ? 'الفئة' : 'Category'}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <InputField
              label={language === 'ar' ? 'السعر الأصلي' : 'Price'}
              type="number"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              placeholder="4500"
              required
            />
            <InputField
              label={language === 'ar' ? 'سعر التخفيض' : 'Sale Price'}
              type="number"
              value={salePrice}
              onChange={(e) => setSalePrice(e.target.value)}
            />
            <InputField
              label={language === 'ar' ? 'المخزون' : 'Stock'}
              type="number"
              value={stockQuantity}
              onChange={(e) => setStockQuantity(e.target.value)}
              required
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <InputField
              label={language === 'ar' ? 'المقاسات (مفصولة بفاصلة)' : 'Sizes (comma-separated)'}
              value={sizes}
              onChange={(e) => setSizes(e.target.value)}
            />
            <InputField
              label={language === 'ar' ? 'الألوان (مفصولة بفاصلة)' : 'Colors (comma-separated)'}
              value={colors}
              onChange={(e) => setColors(e.target.value)}
            />
          </div>
          <div className="rounded-xl border border-[#E5E7EB] dark:border-[#263247] p-3 space-y-3">
            <div className="text-xs font-semibold text-[#121A2D] dark:text-[#F8FAFC]">
              {language === 'ar'
                ? 'القياسات الفيزيائية (اختياري — لا تُستنتج من دقة الصورة)'
                : 'Physical measurements (optional — never derived from image resolution)'}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <InputField
                label={language === 'ar' ? 'الطول' : 'Length'}
                type="number"
                value={lengthValue}
                onChange={(e) => setLengthValue(e.target.value)}
                placeholder="—"
              />
              <InputField
                label={language === 'ar' ? 'العرض' : 'Width'}
                type="number"
                value={widthValue}
                onChange={(e) => setWidthValue(e.target.value)}
                placeholder="—"
              />
              <InputField
                label={language === 'ar' ? 'الارتفاع' : 'Height'}
                type="number"
                value={heightValue}
                onChange={(e) => setHeightValue(e.target.value)}
                placeholder="—"
              />
              <InputField
                label={language === 'ar' ? 'العمق' : 'Depth'}
                type="number"
                value={depthValue}
                onChange={(e) => setDepthValue(e.target.value)}
                placeholder="—"
              />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#667085] dark:text-[#A8B3C7]">
                  {language === 'ar' ? 'وحدة الأبعاد' : 'Dimension unit'}
                </label>
                <select
                  value={dimensionUnit}
                  onChange={(e) => setDimensionUnit(e.target.value as 'mm' | 'cm' | 'm' | 'in')}
                  className="h-11 w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] px-3.5 text-sm"
                >
                  <option value="mm">mm</option>
                  <option value="cm">cm</option>
                  <option value="m">m</option>
                  <option value="in">in</option>
                </select>
              </div>
              <InputField
                label={language === 'ar' ? 'الوزن' : 'Weight'}
                type="number"
                value={weightValue}
                onChange={(e) => setWeightValue(e.target.value)}
                placeholder="—"
              />
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#667085] dark:text-[#A8B3C7]">
                  {language === 'ar' ? 'وحدة الوزن' : 'Weight unit'}
                </label>
                <select
                  value={weightUnit}
                  onChange={(e) => setWeightUnit(e.target.value as 'g' | 'kg')}
                  className="h-11 w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] px-3.5 text-sm"
                >
                  <option value="g">g</option>
                  <option value="kg">kg</option>
                </select>
              </div>
            </div>
          </div>
          <InputField
            label={language === 'ar' ? 'الوصف' : 'Description'}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <ToggleSwitch
            checked={available}
            onChange={setAvailable}
            label={language === 'ar' ? 'متاح للبيع' : 'Available for sale'}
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

      {/* Automatic Product Import Assistant Modal */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title={language === 'ar' ? 'مساعد استيراد المنتجات (CSV / جدول)' : 'Automatic Product Import Assistant'}
      >
        <div className="space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247]">
            <div>
              <div className="font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                {language === 'ar' ? 'ارفع ملف CSV أو الصق بيانات الجدول' : 'Upload CSV/TSV or Paste Spreadsheet Rows'}
              </div>
              <div className="text-[#667085] dark:text-[#A8B3C7] mt-0.5">
                {language === 'ar'
                  ? 'نكتشف الأعمدة والمكررات والأسعار الناقصة تلقائياً بدون اختلاق أي أرقام.'
                  : 'Auto-detects columns, duplicates, and missing prices — never invents values.'}
              </div>
            </div>
            <Button size="sm" variant="outline" icon={<Download className="w-3.5 h-3.5" />} onClick={handleDownloadSampleCsv}>
              {language === 'ar' ? 'نموذج CSV' : 'Sample CSV'}
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 h-9 px-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111C2E] font-semibold cursor-pointer">
              <Upload className="w-4 h-4 text-[#214FD8]" />
              <span>{language === 'ar' ? 'اختر ملف CSV / TSV من جهازك' : 'Choose CSV / TSV File from Device'}</span>
              <input type="file" accept=".csv,.tsv,.txt" className="hidden" onChange={handleImportFileUpload} />
            </label>
            <label className="inline-flex items-center gap-2 h-9 px-3 rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111C2E] font-semibold cursor-pointer">
              <ImagePlus className="w-4 h-4 text-[#214FD8]" />
              <span>
                {language === 'ar'
                  ? `صور المنتجات من جهازك (${Object.keys(importImages).length})`
                  : `Product Photos from Device (${Object.keys(importImages).length})`}
              </span>
              <input
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => void handleImportImagesSelected(e)}
              />
            </label>
          </div>
          <div className="text-[11px] text-[#667085] dark:text-[#A8B3C7] leading-relaxed">
            {language === 'ar'
              ? 'يمكنك اختيار عدة صور من جهازك مع ملف CSV. سمِّ كل صورة باسم SKU أو اسم المنتج نفسه (مثال: PRK-101.jpg) وسيتم ربطها بالمنتج تلقائياً. يمكن أيضاً وضع رابط صورة في عمود Image URL داخل الملف.'
              : 'Pick several photos from your device together with the CSV file. Name each photo with the product SKU or product name (for example PRK-101.jpg) and it links automatically. You can also put an image link in an Image URL column in the file.'}
          </div>

          <textarea
            rows={4}
            value={rawImportText}
            onChange={(e) => {
              setRawImportText(e.target.value);
              setCustomColumnMap(undefined);
            }}
            placeholder={generateSampleCatalogCsv()}
            className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#0B1220] p-3 font-mono-num text-xs"
          />

          {parsedImport && parsedImport.headers.length > 0 && (
            <>
              {/* Column Mapping */}
              <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-[#E5E7EB] dark:border-[#263247] space-y-2">
                <div className="font-bold text-[#121A2D] dark:text-[#F8FAFC]">
                  {language === 'ar' ? 'مطابقة الأعمدة المكتشفة:' : 'Column Mapping:'}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {IMPORT_FIELDS.slice(0, 6).map((field) => (
                    <label key={field.id} className="space-y-1">
                      <span className="block text-[11px] text-[#667085]">{field.label[language]}</span>
                      <select
                        value={parsedImport.columnMap[field.id] ?? ''}
                        onChange={(e) => {
                          const val = e.target.value === '' ? undefined : Number(e.target.value);
                          setCustomColumnMap({ ...parsedImport.columnMap, [field.id]: val });
                        }}
                        className="w-full h-8 rounded-lg border border-[#E5E7EB] dark:border-[#263247] bg-white dark:bg-[#111C2E] px-2 text-[11px]"
                      >
                        <option value="">{language === 'ar' ? '— غير محدد —' : '— None —'}</option>
                        {parsedImport.headers.map((h, idx) => (
                          <option key={idx} value={idx}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </div>

              {/* Validation Summary */}
              <div className="flex flex-wrap items-center gap-3">
                <StatusLabel
                  label={`${parsedImport.validCount} ${language === 'ar' ? 'جاهز للاستيراد' : 'ready'}`}
                  tone="success"
                />
                {parsedImport.duplicateCount > 0 && (
                  <StatusLabel
                    label={`${parsedImport.duplicateCount} ${language === 'ar' ? 'مكرر' : 'duplicates'}`}
                    tone="warning"
                  />
                )}
                {parsedImport.errorCount > 0 && (
                  <StatusLabel
                    label={`${parsedImport.errorCount} ${language === 'ar' ? 'ناقص السعر/الاسم' : 'invalid/missing price'}`}
                    tone="danger"
                  />
                )}
              </div>

              {/* Preview Table */}
              <div className="max-h-48 overflow-auto rounded-xl border border-[#E5E7EB] dark:border-[#263247]">
                <table className="w-full min-w-[460px] text-[11px] text-start">
                  <thead className="bg-[#F8FAFC] dark:bg-[#0B1220] border-b border-[#E5E7EB] dark:border-[#263247]">
                    <tr>
                      <th className="py-2 px-2.5 text-start">{language === 'ar' ? 'المنتج' : 'Name'}</th>
                      <th className="py-2 px-2.5 text-start">SKU</th>
                      <th className="py-2 px-2.5 text-start">{language === 'ar' ? 'السعر' : 'Price'}</th>
                      <th className="py-2 px-2.5 text-start">{language === 'ar' ? 'المخزون' : 'Stock'}</th>
                      <th className="py-2 px-2.5 text-start">{language === 'ar' ? 'الملاحظات' : 'Check'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EB] dark:divide-[#263247]">
                    {parsedImport.rows.slice(0, 20).map((row) => (
                      <tr key={row.rowIndex}>
                        <td className="py-2 px-2.5 font-medium">{row.name || '—'}</td>
                        <td className="py-2 px-2.5 font-mono-num">{row.sku || '—'}</td>
                        <td className="py-2 px-2.5 font-mono-num">
                          {row.price !== null ? row.price : '—'}
                        </td>
                        <td className="py-2 px-2.5 font-mono-num">
                          {row.stockQuantity !== null ? row.stockQuantity : '—'}
                        </td>
                        <td className="py-2 px-2.5">
                          {row.errors.length > 0 ? (
                            <span className="text-[#E5484D] inline-flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" />
                              {row.errors[0]}
                            </span>
                          ) : row.isDuplicate ? (
                            <span className="text-[#F5A623]">Duplicate skipped</span>
                          ) : row.warnings.length > 0 ? (
                            <span className="text-[#F5A623]">{row.warnings[0]}</span>
                          ) : (
                            <span className="text-[#16A36A]">OK</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setImportOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button
              variant="primary"
              disabled={!parsedImport || parsedImport.validCount === 0}
              onClick={handleConfirmImport}
            >
              {language === 'ar'
                ? `تأكيد واستيراد (${parsedImport?.validCount || 0})`
                : `Confirm & Import (${parsedImport?.validCount || 0})`}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
