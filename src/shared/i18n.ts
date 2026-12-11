import type { Language } from './types';

export interface TranslationBundle {
  appName: string;
  tagline: string;
  demoBanner: string;
  resetDemo: string;
  exitDemo: string;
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
    ai_providers: string;
    admin_ai_control: string;
    subscriptions: string;
    editable_layers: string;
    gemini_chat: string;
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
    launchDemo: string;
    emailTab: string;
    registerTab: string;
    forgotTab: string;
    emailLabel: string;
    passwordLabel: string;
    nameLabel: string;
    submitSignIn: string;
    submitRegister: string;
    submitReset: string;
    googleNotice: string;
    demoNote: string;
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
    demoTag: string;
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
  demoBanner: 'وضع تجريبي تفاعلي — لا تُرسل رسائل حقيقية ولا توجد قنوات متصلة فعلياً',
  resetDemo: 'إعادة ضبط البيانات التجريبية',
  exitDemo: 'تسجيل الخروج من التجربة',
  nav: {
    overview: 'نظرة عامة',
    inbox: 'صندوق الرسائل الموحّد',
    ai_employee: 'الموظف الذكي',
    orders: 'الطلبات',
    products: 'المنتجات والمخزون',
    customers: 'العملاء (CRM)',
    automations: 'الأتمتة',
    analytics: 'التحليلات',
    integrations: 'ربط القنوات',
    ai_providers: 'مزود ذكاء مخصص',
    admin_ai_control: 'إدارة مزودي الذكاء (Admin)',
    subscriptions: 'الاشتراكات والفوترة',
    editable_layers: 'محرر طبقات التصميم',
    gemini_chat: 'مساعد Gemini الذكي',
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
    title: 'مرحباً بك في OrderPilot AI',
    subtitle: 'أتمتة محادثات إنستغرام وواتساب ومسنجر وتحصيل الطلبات بدقة وموثوقية.',
    signInGoogle: 'المتابعة بحساب Google',
    launchDemo: 'جرّب متجراً تجريبياً متكاملاً',
    emailTab: 'تسجيل الدخول',
    registerTab: 'إنشاء حساب',
    forgotTab: 'نسيت كلمة المرور',
    emailLabel: 'البريد الإلكتروني',
    passwordLabel: 'كلمة المرور',
    nameLabel: 'الاسم الكامل',
    submitSignIn: 'دخول للمنصة',
    submitRegister: 'إنشاء حساب متجر جديد',
    submitReset: 'إرسال رابط الاستعادة',
    googleNotice: 'مصادقة Google مفعّلة ومؤمنة مباشرة عبر Firebase Auth.',
    demoNote: 'يمكنك تجربة كامل المنصة فوراً بدون مفاتيح API أو ربط قنوات حقيقية.',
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
    demoTag: 'بيانات تجريبية',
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
    quota_exhausted: 'نفدت الحصة المجانية',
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
  demoBanner: 'Mode Démo Interactif — Aucun message réel envoyé, aucun canal officiel connecté',
  resetDemo: 'Réinitialiser la démo',
  exitDemo: 'Quitter la démo',
  nav: {
    overview: 'Vue d’ensemble',
    inbox: 'Boîte unifiée',
    ai_employee: 'Employé IA',
    orders: 'Commandes',
    products: 'Produits & Stock',
    customers: 'Clients (CRM)',
    automations: 'Automatisations',
    analytics: 'Analytique',
    integrations: 'Intégrations',
    ai_providers: 'Fournisseur IA personnalisé',
    admin_ai_control: 'Centre contrôle IA (Admin)',
    subscriptions: 'Abonnements',
    editable_layers: 'Éditeur de calques SVG',
    gemini_chat: 'Assistant Gemini IA',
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
    title: 'Bienvenue sur OrderPilot AI',
    subtitle: 'Centralisez Instagram, WhatsApp et Messenger et automatisez vos commandes en toute maîtrise.',
    signInGoogle: 'Continuer avec Google',
    launchDemo: 'Essayer une boutique démo complète',
    emailTab: 'Connexion',
    registerTab: 'Inscription',
    forgotTab: 'Mot de passe oublié',
    emailLabel: 'Adresse e-mail',
    passwordLabel: 'Mot de passe',
    nameLabel: 'Nom complet',
    submitSignIn: 'Se connecter',
    submitRegister: 'Créer mon espace boutique',
    submitReset: 'Envoyer le lien',
    googleNotice: 'Authentification Google sécurisée via Firebase Auth.',
    demoNote: 'Testez toutes les fonctionnalités sans clé API ni compte Meta.',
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
    demoTag: 'Données Démo',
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
    quota_exhausted: 'Quota gratuit épuisé',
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
  demoBanner: 'Interactive Demo Mode — No real messages sent, no live external channels connected',
  resetDemo: 'Reset Demo Data',
  exitDemo: 'Exit Demo',
  nav: {
    overview: 'Overview',
    inbox: 'Unified Inbox',
    ai_employee: 'AI Employee',
    orders: 'Orders',
    products: 'Products',
    customers: 'Customers',
    automations: 'Automations',
    analytics: 'Analytics',
    integrations: 'Integrations',
    ai_providers: 'Custom AI Provider',
    admin_ai_control: 'AI Control Center (Admin)',
    subscriptions: 'Subscriptions',
    editable_layers: 'SVG Layer Studio',
    gemini_chat: 'Gemini Chat Studio',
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
    title: 'Welcome to OrderPilot AI',
    subtitle: 'Manage Instagram, WhatsApp, and Messenger conversations and collect orders safely.',
    signInGoogle: 'Continue with Google',
    launchDemo: 'Try a Complete Demo Store',
    emailTab: 'Sign In',
    registerTab: 'Create Account',
    forgotTab: 'Reset Password',
    emailLabel: 'Email address',
    passwordLabel: 'Password',
    nameLabel: 'Full name',
    submitSignIn: 'Sign In',
    submitRegister: 'Create Store Workspace',
    submitReset: 'Send Reset Link',
    googleNotice: 'Google sign-in is secured directly through Firebase Auth.',
    demoNote: 'Explore every workflow immediately with zero API keys required.',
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
    demoTag: 'Demo Data',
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
    quota_exhausted: 'Free Quota Exhausted',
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
