import type { Language } from './types';

export interface TranslationBundle {
  appName: string;
  tagline: string;
  nav: {
    overview: string;
    inbox: string;
    ai_employee: string;
    orders: string;
    products: string;
    customers: string;
    automations: string;
    analytics: string;
    integrations: string;
    subscriptions: string;
    ai_providers: string;
    admin_ai_control: string;
    academy: string;
    notifications: string;
    settings: string;
    setup_assistant: string;
    super_admin: string;
  };
  topbar: {
    searchPlaceholder: string;
    helpTour: string;
    notifications: string;
    language: string;
    theme: string;
    light: string;
    dark: string;
    logout: string;
    onboarding: string;
  };
  auth: {
    title: string;
    subtitle: string;
    signInGoogle: string;
    googleNotice: string;
  };
  common: {
    save: string;
    cancel: string;
    reset: string;
    delete: string;
    edit: string;
    add: string;
    search: string;
    filter: string;
    exportCsv: string;
    showMeHow: string;
    approve: string;
    reject: string;
    testConnection: string;
    refreshModels: string;
    loading: string;
    empty: string;
    all: string;
    actions: string;
    status: string;
    channel: string;
    total: string;
    date: string;
    close: string;
    back: string;
    next: string;
    skip: string;
    finish: string;
  };
  statuses: Record<string, string>;
  channels: Record<'instagram' | 'whatsapp' | 'messenger' | 'manual', string>;
}

const AR: TranslationBundle = {
  appName: 'OrderPilot AI',
  tagline: 'موظفك الذكي لمحادثات العملاء والطلبات',
  nav: {
    overview: 'نظرة عامة',
    inbox: 'صندوق الرسائل الموحّد',
    ai_employee: 'الموظف الذكي',
    orders: 'الطلبات',
    products: 'المنتجات والمخزون',
    customers: 'العملاء (CRM)',
    automations: 'الأتمتة',
    analytics: 'التحليلات',
    integrations: 'ربط القنوات وإعدادات Meta',
    subscriptions: 'الاشتراكات والباقات',
    ai_providers: 'مزود ذكاء مخصص',
    admin_ai_control: 'إدارة مزودي الذكاء (Admin)',
    academy: 'الأكاديمية التفاعلية',
    notifications: 'الإشعارات',
    settings: 'الإعدادات',
    setup_assistant: 'مساعد الإعداد',
    super_admin: 'لوحة الإدارة الشاملة (Super Admin)',
  },
  topbar: {
    searchPlaceholder: 'ابحث في المحادثات، الطلبات، المنتجات، العملاء...',
    helpTour: 'أرني كيف',
    notifications: 'الإشعارات',
    language: 'اللغة',
    theme: 'المظهر',
    light: 'فاتح',
    dark: 'داكن',
    logout: 'تسجيل الخروج',
    onboarding: 'إعداد المتجر السريع',
  },
  auth: {
    title: 'منصة أتمتة المبيعات ومحادثات العملاء لمتجرك',
    subtitle:
      'وحّد رسائل فيسبوك مسنجر وواتساب وإنستغرام في صندوق واحد، وأدر طلباتك وموظفك الذكي واشتراكات متجرك باحترافية وأمان.',
    signInGoogle: 'المتابعة بحساب Google',
    googleNotice: 'تسجيل دخول موثوق ومحمي بالكامل عبر Google Identity و Firebase Auth.',
  },
  common: {
    save: 'حفظ التغييرات',
    cancel: 'إلغاء',
    reset: 'إعادة تعيين',
    delete: 'حذف',
    edit: 'تعديل',
    add: 'إضافة',
    search: 'بحث',
    filter: 'تصفية',
    exportCsv: 'تصدير CSV',
    showMeHow: 'أرني كيف',
    approve: 'اعتماد الطلب',
    reject: 'رفض',
    testConnection: 'اختبار الاتصال',
    refreshModels: 'تحديث النماذج',
    loading: 'جاري التحميل...',
    empty: 'لا توجد عناصر مطابقة حالياً.',
    all: 'الكل',
    actions: 'الإجراءات',
    status: 'الحالة',
    channel: 'القناة',
    total: 'الإجمالي',
    date: 'التاريخ',
    close: 'إغلاق',
    back: 'السابق',
    next: 'التالي',
    skip: 'تخطي',
    finish: 'إنهاء',
  },
  statuses: {
    new: 'جديد',
    collecting_info: 'جمع المعلومات',
    ready_for_approval: 'بانتظار الموافقة',
    approved: 'معتمد',
    rejected: 'مرفوض',
    preparing: 'قيد التحضير',
    submitted_to_delivery: 'تم الإرسال للتوصيل',
    delivered: 'تم التسليم',
    cancelled: 'ملغى',
    open: 'مفتوحة',
    pending_human: 'تحتاج تدخل بشري',
    resolved: 'محلولة',
    connected: 'متصل',
    not_configured: 'غير مُعد',
    rate_limited: 'تجاوز حد الطلبات',
    quota_exhausted: 'نفدت الحصة الشهرية',
    error: 'خطأ في الاتصال',
    paused: 'متوقف مؤقتاً',
  },
  channels: {
    instagram: 'إنستغرام',
    whatsapp: 'واتساب',
    messenger: 'مسنجر',
    manual: 'يدوي',
  },
};

const FR: TranslationBundle = {
  appName: 'OrderPilot AI',
  tagline: 'Votre employé IA pour les conversations clients et commandes',
  nav: {
    overview: 'Vue d’ensemble',
    inbox: 'Boîte unifiée',
    ai_employee: 'Employé IA',
    orders: 'Commandes',
    products: 'Produits & Stock',
    customers: 'Clients (CRM)',
    automations: 'Automatisations',
    analytics: 'Analytique',
    integrations: 'Canaux & Config Meta',
    subscriptions: 'Abonnements',
    ai_providers: 'Fournisseur IA personnalisé',
    admin_ai_control: 'Centre contrôle IA (Admin)',
    academy: 'Académie',
    notifications: 'Notifications',
    settings: 'Paramètres',
    setup_assistant: 'Assistant Config',
    super_admin: 'Super Administration SaaS',
  },
  topbar: {
    searchPlaceholder: 'Rechercher conversations, commandes, produits...',
    helpTour: 'Guide',
    notifications: 'Notifications',
    language: 'Langue',
    theme: 'Thème',
    light: 'Clair',
    dark: 'Sombre',
    logout: 'Déconnexion',
    onboarding: 'Assistant rapide',
  },
  auth: {
    title: 'Pilotez vos ventes et messages clients sur une plateforme unifiée',
    subtitle:
      'Centralisez Facebook Messenger, WhatsApp et Instagram, automatisez vos réponses et maîtrisez la validation des commandes.',
    signInGoogle: 'Continuer avec Google',
    googleNotice: 'Authentification sécurisée directement via Google Identity et Firebase Auth.',
  },
  common: {
    save: 'Enregistrer',
    cancel: 'Annuler',
    reset: 'Réinitialiser',
    delete: 'Supprimer',
    edit: 'Modifier',
    add: 'Ajouter',
    search: 'Rechercher',
    filter: 'Filtrer',
    exportCsv: 'Exporter CSV',
    showMeHow: 'Montrez-moi',
    approve: 'Approuver',
    reject: 'Rejeter',
    testConnection: 'Tester la connexion',
    refreshModels: 'Actualiser modèles',
    loading: 'Chargement...',
    empty: 'Aucun élément correspondant.',
    all: 'Tout',
    actions: 'Actions',
    status: 'Statut',
    channel: 'Canal',
    total: 'Total',
    date: 'Date',
    close: 'Fermer',
    back: 'Précédent',
    next: 'Suivant',
    skip: 'Passer',
    finish: 'Terminer',
  },
  statuses: {
    new: 'Nouveau',
    collecting_info: 'Collecte infos',
    ready_for_approval: 'À approuver',
    approved: 'Approuvée',
    rejected: 'Rejetée',
    preparing: 'En préparation',
    submitted_to_delivery: 'Remise livreur',
    delivered: 'Livrée',
    cancelled: 'Annulée',
    open: 'Ouverte',
    pending_human: 'Escalade humaine',
    resolved: 'Résolue',
    connected: 'Connecté',
    not_configured: 'Non configuré',
    rate_limited: 'Limite atteinte',
    quota_exhausted: 'Quota mensuel atteint',
    error: 'Erreur',
    paused: 'En pause',
  },
  channels: {
    instagram: 'Instagram',
    whatsapp: 'WhatsApp',
    messenger: 'Messenger',
    manual: 'Manuel',
  },
};

const EN: TranslationBundle = {
  appName: 'OrderPilot AI',
  tagline: 'Your AI employee for customer conversations and orders',
  nav: {
    overview: 'Overview',
    inbox: 'Unified Inbox',
    ai_employee: 'AI Employee',
    orders: 'Orders',
    products: 'Products',
    customers: 'Customers',
    automations: 'Automations',
    analytics: 'Analytics',
    integrations: 'Channels & Meta API',
    subscriptions: 'Subscriptions',
    ai_providers: 'Custom AI Provider',
    admin_ai_control: 'AI Control Center (Admin)',
    academy: 'Academy',
    notifications: 'Notifications',
    settings: 'Settings',
    setup_assistant: 'Setup Assistant',
    super_admin: 'Super Admin Control Panel',
  },
  topbar: {
    searchPlaceholder: 'Search conversations, orders, products, customers...',
    helpTour: 'Show me how',
    notifications: 'Notifications',
    language: 'Language',
    theme: 'Theme',
    light: 'Light',
    dark: 'Dark',
    logout: 'Sign out',
    onboarding: 'Quick Store Setup',
  },
  auth: {
    title: 'Automate Customer Conversations and Orders for Your Store',
    subtitle:
      'Unify Facebook Messenger, WhatsApp, and Instagram in one reliable workspace with owner-controlled order approvals and managed AI.',
    signInGoogle: 'Continue with Google',
    googleNotice: 'Enterprise authentication secured directly via Google Identity & Firebase Auth.',
  },
  common: {
    save: 'Save Changes',
    cancel: 'Cancel',
    reset: 'Reset',
    delete: 'Delete',
    edit: 'Edit',
    add: 'Add',
    search: 'Search',
    filter: 'Filter',
    exportCsv: 'Export CSV',
    showMeHow: 'Show me how',
    approve: 'Approve Order',
    reject: 'Reject',
    testConnection: 'Test Connection',
    refreshModels: 'Refresh Models',
    loading: 'Loading...',
    empty: 'No matching items found.',
    all: 'All',
    actions: 'Actions',
    status: 'Status',
    channel: 'Channel',
    total: 'Total',
    date: 'Date',
    close: 'Close',
    back: 'Previous',
    next: 'Next',
    skip: 'Skip',
    finish: 'Finish',
  },
  statuses: {
    new: 'New',
    collecting_info: 'Collecting Info',
    ready_for_approval: 'Ready for Approval',
    approved: 'Approved',
    rejected: 'Rejected',
    preparing: 'Preparing',
    submitted_to_delivery: 'Submitted to Delivery',
    delivered: 'Delivered',
    cancelled: 'Cancelled',
    open: 'Open',
    pending_human: 'Pending Human',
    resolved: 'Resolved',
    connected: 'Connected',
    not_configured: 'Not Configured',
    rate_limited: 'Rate Limited',
    quota_exhausted: 'Quota Reached',
    error: 'Error',
    paused: 'Paused',
  },
  channels: {
    instagram: 'Instagram',
    whatsapp: 'WhatsApp',
    messenger: 'Messenger',
    manual: 'Manual',
  },
};

export function getTranslations(lang: Language): TranslationBundle {
  if (lang === 'fr') return FR;
  if (lang === 'en') return EN;
  return AR;
}
