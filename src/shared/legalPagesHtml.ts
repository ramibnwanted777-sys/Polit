// Standalone public legal pages for OrderPilot AI (privacy, terms, data deletion).
// Each page is trilingual (Arabic / French / English), RTL-aware, and works in light/dark mode.
const SUPPORT_EMAIL = 'ramineger675@gmail.com';
const LAST_UPDATED = 'December 29, 2026';

type Lang = 'ar' | 'fr' | 'en';

const NAV: Record<Lang, { privacy: string; terms: string; deletion: string }> = {
  ar: { privacy: 'سياسة الخصوصية', terms: 'شروط الاستخدام', deletion: 'حذف البيانات' },
  fr: { privacy: 'Confidentialité', terms: 'Conditions d’utilisation', deletion: 'Suppression des données' },
  en: { privacy: 'Privacy Policy', terms: 'Terms of Use', deletion: 'Data Deletion' },
};

const DOCS: Record<
  string,
  Record<Lang, { title: string; updated: string; intro: string; sections: { h: string; body: string }[] }>
> = {
  privacy: {
    en: {
      title: 'Privacy Policy',
      updated: `Last updated: ${LAST_UPDATED}`,
      intro:
        'This Privacy Policy explains how OrderPilot AI collects, uses, stores, and protects information when you use our platform and services. By using the Service you agree to this policy.',
      sections: [
        {
          h: '1. Information We Collect',
          body:
            'Account data: name, email, business name, contact details and authentication identifiers. Business data: products, orders, customers, conversations and store settings you provide. Messaging data: messages and metadata from connected channels (Facebook Page, Messenger, Instagram, WhatsApp) that you authorize. Technical data: device, browser, IP address and usage logs needed to operate and secure the Service.',
        },
        {
          h: '2. How We Use Information',
          body:
            'To provide, maintain and improve the Service; to enable AI-assisted replies and automations you configure; to send service notifications and support responses; to detect and prevent fraud, abuse or security incidents; and to comply with legal obligations.',
        },
        {
          h: '3. Meta (Facebook, Instagram, WhatsApp) Data',
          body:
            'When you connect a Meta account we access only the permissions you grant through Meta OAuth. Access tokens are stored encrypted and used only to operate the features you enable, such as receiving messages and sending replies. We do not sell Meta data or use it for advertising. You can disconnect at any time from the Integrations page, and you can ask us to delete your data as described on the Data Deletion page.',
        },
        {
          h: '4. Data Sharing',
          body:
            'We do not sell personal data. We share data only with service providers (hosting, database, AI providers) strictly to operate the Service under confidentiality obligations, or when required by law or to protect rights and safety.',
        },
        {
          h: '5. Data Retention',
          body:
            'We keep data while your account is active or as needed to provide the Service. You may request deletion at any time; some data may be retained where required by law.',
        },
        {
          h: '6. Security',
          body:
            'We use encryption in transit and at rest where applicable, access controls and monitoring. No method is fully secure; keep your credentials safe and use a strong unique password.',
        },
        {
          h: '7. Your Rights',
          body:
            'You may request access, correction, export or deletion of your personal data, and object to or restrict certain processing. Contact us to exercise these rights.',
        },
        {
          h: '8. Children',
          body:
            'The Service is not intended for children under 13 (or the applicable age in your region). We do not knowingly collect data from children.',
        },
        {
          h: '9. Changes',
          body:
            'We may update this policy. The “Last updated” date shows the latest version. Continued use after changes means you accept the updated policy.',
        },
        {
          h: '10. Contact',
          body: `For privacy questions or data requests contact ${SUPPORT_EMAIL}. See also our Terms of Use and Data Deletion instructions.`,
        },
      ],
    },
    fr: {
      title: 'Politique de confidentialité',
      updated: `Dernière mise à jour : ${LAST_UPDATED}`,
      intro:
        'Cette politique explique comment OrderPilot AI collecte, utilise, stocke et protège les informations lorsque vous utilisez notre plateforme et nos services. En utilisant le Service, vous acceptez cette politique.',
      sections: [
        {
          h: '1. Données collectées',
          body:
            'Données de compte : nom, e-mail, nom de la boutique, coordonnées et identifiants d’authentification. Données commerciales : produits, commandes, clients, conversations et réglages de la boutique. Données de messagerie : messages et métadonnées des canaux connectés (Page Facebook, Messenger, Instagram, WhatsApp) que vous autorisez. Données techniques : appareil, navigateur, adresse IP et journaux nécessaires au fonctionnement et à la sécurité du Service.',
        },
        {
          h: '2. Utilisation des données',
          body:
            'Fournir, maintenir et améliorer le Service ; activer les réponses et automatisations IA que vous configurez ; envoyer des notifications de service et des réponses au support ; détecter et prévenir la fraude, les abus ou les incidents de sécurité ; respecter nos obligations légales.',
        },
        {
          h: '3. Données Meta (Facebook, Instagram, WhatsApp)',
          body:
            'Lorsque vous connectez un compte Meta, nous accédons uniquement aux autorisations accordées via OAuth. Les jetons d’accès sont stockés chiffrés et utilisés seulement pour les fonctions que vous activez, comme recevoir des messages et envoyer des réponses. Nous ne vendons pas les données Meta et ne les utilisons pas pour la publicité. Vous pouvez déconnecter à tout moment depuis la page Intégrations et demander la suppression via la page Suppression des données.',
        },
        {
          h: '4. Partage des données',
          body:
            'Nous ne vendons pas les données personnelles. Nous partageons uniquement avec des prestataires (hébergement, base de données, fournisseurs IA) pour exploiter le Service sous obligations de confidentialité, ou si la loi l’exige ou pour protéger les droits et la sécurité.',
        },
        {
          h: '5. Conservation',
          body:
            'Nous conservons les données tant que votre compte est actif ou que cela est nécessaire au Service. Vous pouvez demander leur suppression à tout moment ; certaines données peuvent être conservées si la loi l’exige.',
        },
        {
          h: '6. Sécurité',
          body:
            'Nous utilisons le chiffrement en transit et au repos lorsque cela s’applique, des contrôles d’accès et une surveillance. Aucune méthode n’est totalement sûre ; protégez vos identifiants et utilisez un mot de passe fort et unique.',
        },
        {
          h: '7. Vos droits',
          body:
            'Vous pouvez demander l’accès, la correction, l’export ou la suppression de vos données personnelles, et vous opposer ou limiter certains traitements. Contactez-nous pour exercer ces droits.',
        },
        {
          h: '8. Enfants',
          body:
            'Le Service n’est pas destiné aux enfants de moins de 13 ans (ou l’âge applicable dans votre région). Nous ne collectons pas sciemment de données d’enfants.',
        },
        {
          h: '9. Modifications',
          body:
            'Nous pouvons mettre à jour cette politique. La date de dernière mise à jour indique la version la plus récente. Continuer à utiliser le Service après modification vaut acceptation.',
        },
        {
          h: '10. Contact',
          body: `Pour toute question sur la confidentialité ou demande de données : ${SUPPORT_EMAIL}. Consultez aussi nos Conditions d’utilisation et la page Suppression des données.`,
        },
      ],
    },
    ar: {
      title: 'سياسة الخصوصية',
      updated: `آخر تحديث: ${LAST_UPDATED}`,
      intro:
        'توضح سياسة الخصوصية هذه كيف تجمع OrderPilot AI البيانات وتستخدمها وتحفظها وتحميها عند استخدامك للمنصة والخدمات. باستخدامك الخدمة فإنك توافق على هذه السياسة.',
      sections: [
        {
          h: '1. البيانات التي نجمعها',
          body:
            'بيانات الحساب: الاسم والبريد الإلكتروني واسم المتجر وبيانات التواصل ومعرّفات تسجيل الدخول. بيانات المتجر: المنتجات والطلبات والعملاء والمحادثات وإعدادات المتجر التي تقدمها. بيانات المراسلة: الرسائل والبيانات الوصفية من القنوات المربوطة (صفحة فيسبوك، مسنجر، إنستغرام، واتساب) التي تأذن بها. بيانات تقنية: الجهاز والمتصفح وعنوان IP وسجلات الاستخدام اللازمة لتشغيل الخدمة وحمايتها.',
        },
        {
          h: '2. كيف نستخدم البيانات',
          body:
            'لتقديم الخدمة وصيانتها وتحسينها؛ وتشغيل الردود والأتمتة بالذكاء الاصطناعي التي تضبطها؛ وإرسال إشعارات الخدمة وردود الدعم؛ وكشف الاحتيال أو إساءة الاستخدام أو الحوادث الأمنية ومنعها؛ والامتثال للالتزامات القانونية.',
        },
        {
          h: '3. بيانات Meta (فيسبوك وإنستغرام وواتساب)',
          body:
            'عند ربط حساب Meta نصل فقط إلى الصلاحيات التي تمنحها عبر Meta OAuth. تُحفظ رموز الوصول مشفّرة وتُستخدم فقط لتشغيل الميزات التي تفعّلها مثل استقبال الرسائل وإرسال الردود. لا نبيع بيانات Meta ولا نستخدمها للإعلانات. يمكنك فصل الحساب في أي وقت من صفحة ربط القنوات، وطلب حذف بياناتك كما هو موضح في صفحة حذف البيانات.',
        },
        {
          h: '4. مشاركة البيانات',
          body:
            'لا نبيع البيانات الشخصية. نشاركها فقط مع مزودي الخدمات (الاستضافة، قاعدة البيانات، مزودو الذكاء الاصطناعي) لتشغيل الخدمة تحت التزامات السرية، أو عند الطلب القانوني أو لحماية الحقوق والسلامة.',
        },
        {
          h: '5. مدة الاحتفاظ',
          body:
            'نحتفظ بالبيانات طالما حسابك نشط أو حسب الحاجة لتقديم الخدمة. يمكنك طلب الحذف في أي وقت؛ وقد نحتفظ ببعض البيانات إذا تطلب القانون ذلك.',
        },
        {
          h: '6. الأمان',
          body:
            'نستخدم التشفير أثناء النقل والتخزين حيث ينطبق، وضوابط الوصول والمراقبة. لا توجد وسيلة آمنة تماماً؛ احفظ بيانات دخولك واستخدم كلمة مرور قوية وفريدة.',
        },
        {
          h: '7. حقوقك',
          body:
            'يحق لك طلب الوصول إلى بياناتك الشخصية أو تصحيحها أو تصديرها أو حذفها، والاعتراض على بعض المعالجات أو تقييدها. تواصل معنا لممارسة هذه الحقوق.',
        },
        {
          h: '8. الأطفال',
          body:
            'الخدمة غير موجهة للأطفال دون 13 سنة (أو السن المعمول به في منطقتك). ولا نجمع بيانات الأطفال عن علم.',
        },
        {
          h: '9. التغييرات',
          body:
            'قد نحدّث هذه السياسة. يوضح تاريخ آخر تحديث أحدث نسخة. استمرار استخدام الخدمة بعد التغييرات يعني موافقتك على السياسة المحدّثة.',
        },
        {
          h: '10. التواصل',
          body: `لأسئلة الخصوصية أو طلبات البيانات تواصل معنا على ${SUPPORT_EMAIL}. راجع أيضاً شروط الاستخدام وصفحة حذف البيانات.`,
        },
      ],
    },
  },
  terms: {
    en: {
      title: 'Terms of Use',
      updated: `Last updated: ${LAST_UPDATED}`,
      intro:
        'These Terms govern your access to and use of OrderPilot AI. By creating an account or using the Service you accept these Terms. If you use the Service for a business, you confirm that you are authorized to bind that business.',
      sections: [
        {
          h: '1. The Service',
          body:
            'OrderPilot AI provides tools to manage customer conversations, AI-assisted replies, orders, products, customers, notifications and analytics, including integrations with Meta messaging channels that you connect.',
        },
        {
          h: '2. Accounts and Security',
          body:
            'You must provide accurate account information, keep your password confidential, and notify us of unauthorized use. You are responsible for all activity under your account and for the accuracy of your store data and order confirmations.',
        },
        {
          h: '3. AI Replies and Merchant Responsibility',
          body:
            'AI replies are generated automatically from your store data and instructions. AI can make mistakes. You remain responsible for your products, prices, stock, delivery promises, customer service and compliance with applicable consumer and commerce laws. Review conversations and order drafts before fulfilling orders.',
        },
        {
          h: '4. Meta Platform Compliance',
          body:
            'When connecting Facebook, Messenger, Instagram or WhatsApp you must comply with Meta’s terms and platform policies. Do not send spam, prohibited content or messages outside permitted policies. Meta may change or restrict its APIs; some features may stop working as a result.',
        },
        {
          h: '5. Subscriptions and Billing',
          body:
            'Paid plans, trial periods and limits are shown in the app. Unless stated otherwise, fees are charged for the billing period you select and are non-refundable except where required by law. We may suspend paid features if payment fails or limits are exceeded.',
        },
        {
          h: '6. Acceptable Use',
          body:
            'You may not misuse the Service, attempt to access other merchants’ data, probe or bypass security, upload malicious code, send unlawful or harassing content, resell the Service without permission, or overload the platform.',
        },
        {
          h: '7. Merchant Data and Privacy',
          body:
            'You own your store data. You grant us a limited license to process it solely to operate the Service, as described in the Privacy Policy. You must have a lawful basis to process your customers’ personal data and to connect messaging accounts.',
        },
        {
          h: '8. Intellectual Property',
          body:
            'OrderPilot AI, its logo, software and documentation belong to us or our licensors. These Terms do not grant you ownership of the Service; they grant a limited, revocable right to use it.',
        },
        {
          h: '9. Availability, Disclaimers and Liability',
          body:
            'The Service is provided “as is” and “as available”. We do not guarantee uninterrupted or error-free operation or that AI output is accurate. To the maximum extent permitted by law we are not liable for indirect or consequential losses, lost profits or lost data. Our total liability is limited to the amount you paid us for the Service in the 3 months before the claim.',
        },
        {
          h: '10. Termination and Changes',
          body:
            'You may stop using the Service and delete your account at any time. We may suspend or terminate accounts that violate these Terms or expose the platform to legal or security risk. We may update these Terms; the updated date shows the current version.',
        },
        {
          h: '11. Contact',
          body: `Questions about these Terms: ${SUPPORT_EMAIL}. See also our Privacy Policy and Data Deletion page.`,
        },
      ],
    },
    fr: {
      title: 'Conditions d’utilisation',
      updated: `Dernière mise à jour : ${LAST_UPDATED}`,
      intro:
        'Les présentes Conditions régissent l’accès et l’utilisation d’OrderPilot AI. En créant un compte ou en utilisant le Service, vous acceptez ces Conditions. Si vous utilisez le Service pour une entreprise, vous confirmez être autorisé à l’engager.',
      sections: [
        {
          h: '1. Le Service',
          body:
            'OrderPilot AI fournit des outils de gestion des conversations clients, de réponses assistées par IA, de commandes, produits, clients, notifications et analyses, y compris l’intégration des canaux de messagerie Meta que vous connectez.',
        },
        {
          h: '2. Comptes et sécurité',
          body:
            'Vous devez fournir des informations exactes, garder votre mot de passe confidentiel et nous signaler toute utilisation non autorisée. Vous êtes responsable de toute activité sous votre compte et de l’exactitude de vos données et confirmations de commandes.',
        },
        {
          h: '3. Réponses IA et responsabilité du marchand',
          body:
            'Les réponses IA sont générées automatiquement à partir de vos données et instructions. L’IA peut se tromper. Vous restez responsable de vos produits, prix, stocks, délais de livraison, service client et du respect des lois applicables. Vérifiez les conversations et brouillons de commandes avant de les confirmer.',
        },
        {
          h: '4. Conformité Meta',
          body:
            'Lorsque vous connectez Facebook, Messenger, Instagram ou WhatsApp, vous devez respecter les conditions et politiques de Meta. N’envoyez pas de spam, de contenu interdit ou de messages hors politiques autorisées. Meta peut modifier ou restreindre ses API ; certaines fonctions peuvent cesser de fonctionner.',
        },
        {
          h: '5. Abonnements et facturation',
          body:
            'Les forfaits, périodes d’essai et limites sont indiqués dans l’application. Sauf indication contraire, les frais sont facturés pour la période choisie et ne sont pas remboursables sauf obligation légale. Nous pouvons suspendre les fonctions payantes en cas de défaut de paiement ou de dépassement des limites.',
        },
        {
          h: '6. Utilisation acceptable',
          body:
            'Vous ne devez pas détourner le Service, tenter d’accéder aux données d’autres marchands, contourner la sécurité, importer du code malveillant, envoyer du contenu illégal ou harcelant, revendre le Service sans autorisation ou surcharger la plateforme.',
        },
        {
          h: '7. Données du marchand et confidentialité',
          body:
            'Vous êtes propriétaire des données de votre boutique. Vous nous accordez une licence limitée pour les traiter uniquement afin d’exploiter le Service, comme décrit dans la Politique de confidentialité. Vous devez disposer d’une base légale pour traiter les données de vos clients et connecter vos comptes de messagerie.',
        },
        {
          h: '8. Propriété intellectuelle',
          body:
            'OrderPilot AI, son logo, son logiciel et sa documentation appartiennent à nous ou à nos concédants. Ces Conditions ne vous transfèrent aucun droit de propriété sur le Service ; elles accordent un droit d’utilisation limité et révocable.',
        },
        {
          h: '9. Disponibilité, garanties et responsabilité',
          body:
            'Le Service est fourni « en l’état » et « selon disponibilité ». Nous ne garantissons pas un fonctionnement ininterrompu ou sans erreur ni l’exactitude des réponses IA. Dans la limite permise par la loi, nous ne sommes pas responsables des pertes indirectes, de profits ou de données. Notre responsabilité totale est limitée aux montants payés pour le Service durant les 3 mois précédant le litige.',
        },
        {
          h: '10. Résiliation et modifications',
          body:
            'Vous pouvez cesser d’utiliser le Service et supprimer votre compte à tout moment. Nous pouvons suspendre ou résilier les comptes violant ces Conditions ou exposant la plateforme à un risque légal ou de sécurité. Nous pouvons mettre à jour ces Conditions ; la date indique la version en vigueur.',
        },
        {
          h: '11. Contact',
          body: `Questions sur ces Conditions : ${SUPPORT_EMAIL}. Consultez aussi la Politique de confidentialité et la page Suppression des données.`,
        },
      ],
    },
    ar: {
      title: 'شروط الاستخدام',
      updated: `آخر تحديث: ${LAST_UPDATED}`,
      intro:
        'تنظم هذه الشروط وصولك إلى OrderPilot AI واستخدامك له. بإنشائك حساباً أو باستخدامك الخدمة فإنك توافق على هذه الشروط. إذا استخدمت الخدمة لصالح متجر أو شركة فإنك تؤكد أنك مفوّض بالارتباط بها.',
      sections: [
        {
          h: '1. الخدمة',
          body:
            'تقدم OrderPilot AI أدوات لإدارة محادثات العملاء والردود المدعومة بالذكاء الاصطناعي والطلبات والمنتجات والعملاء والإشعارات والتحليلات، مع دعم ربط قنوات المراسلة عبر Meta التي تربطها.',
        },
        {
          h: '2. الحسابات والأمان',
          body:
            'يجب تقديم بيانات حساب صحيحة، والحفاظ على سرية كلمة المرور، وإبلاغنا بأي استخدام غير مصرح به. أنت مسؤول عن كل نشاط يجري عبر حسابك وعن دقة بيانات متجرك وتأكيدات الطلبات.',
        },
        {
          h: '3. ردود الذكاء الاصطناعي ومسؤولية التاجر',
          body:
            'تُنشأ الردود تلقائياً بناءً على بيانات متجرك وتعليماتك. قد يخطئ الذكاء الاصطناعي. تبقى مسؤولاً عن منتجاتك وأسعارك ومخزونك ووعود التوصيل وخدمة عملائك وامتثالك لقوانين التجارة وحماية المستهلك. راجع المحادثات ومسودات الطلبات قبل تأكيدها.',
        },
        {
          h: '4. الالتزام بمنصة Meta',
          body:
            'عند ربط فيسبوك أو مسنجر أو إنستغرام أو واتساب يجب الالتزام بشروط وسياسات Meta. لا ترسل رسائل مزعجة أو محتوى محظوراً أو رسائل تخالف السياسات. قد تغيّر Meta واجهاتها أو تقيّدها، ما قد يوقف بعض الميزات.',
        },
        {
          h: '5. الاشتراكات والفوترة',
          body:
            'تظهر الخطط المدفوعة والفترات التجريبية والحدود داخل التطبيق. ما لم يُذكر خلاف ذلك، تُحتسب الرسوم عن الفترة المختارة ولا تُرد إلا إذا تطلب القانون ذلك. قد نوقف الميزات المدفوعة عند فشل الدفع أو تجاوز الحدود.',
        },
        {
          h: '6. الاستخدام المقبول',
          body:
            'يُمنع إساءة استخدام الخدمة أو محاولة الوصول إلى بيانات تجار آخرين أو تجاوز الأمان أو رفع أكواد ضارة أو إرسال محتوى غير قانوني أو مسيء أو إعادة بيع الخدمة دون إذن أو إثقال المنصة.',
        },
        {
          h: '7. بيانات التاجر والخصوصية',
          body:
            'بيانات متجرك ملكك. وتمنحنا ترخيصاً محدوداً لمعالجتها فقط لتشغيل الخدمة وفقاً لسياسة الخصوصية. يجب أن يكون لديك أساس قانوني لمعالجة بيانات عملائك وربط حسابات المراسلة.',
        },
        {
          h: '8. الملكية الفكرية',
          body:
            'OrderPilot AI وشعارها وبرمجياتها ووثائقها مملوكة لنا أو لمرخّصينا. لا تنقل إليك هذه الشروط ملكية الخدمة، بل تمنحك حق استخدام محدوداً وقابلاً للإلغاء.',
        },
        {
          h: '9. التوفر وإخلاء المسؤولية',
          body:
            'تُقدَّم الخدمة «كما هي» و«حسب التوفر». لا نضمن استمرارها دون انقطاع أو أخطاء ولا دقة مخرجات الذكاء الاصطناعي. وإلى أقصى حد يسمح به القانون لا نتحمل الخسائر غير المباشرة أو خسارة الأرباح أو البيانات. وحدّ مسؤوليتنا الإجمالية هو ما دفعته للخدمة خلال 3 أشهر قبل المطالبة.',
        },
        {
          h: '10. الإنهاء والتعديلات',
          body:
            'يمكنك التوقف عن استخدام الخدمة وحذف حسابك في أي وقت. وقد نوقف أو نلغي الحسابات المخالفة لهذه الشروط أو المعرّضة المنصة لخطر قانوني أو أمني. وقد نحدّث هذه الشروط، ويظهر تاريخ التحديث النسخة المعمول بها.',
        },
        {
          h: '11. التواصل',
          body: `لأسئلة حول هذه الشروط: ${SUPPORT_EMAIL}. راجع أيضاً سياسة الخصوصية وصفحة حذف البيانات.`,
        },
      ],
    },
  },
  deletion: {
    en: {
      title: 'Data Deletion Instructions',
      updated: `Last updated: ${LAST_UPDATED}`,
      intro:
        'This page explains how to request deletion of your OrderPilot AI data, including data received from Facebook, Messenger, Instagram and WhatsApp. You can delete some data yourself immediately, or send us a deletion request by email.',
      sections: [
        {
          h: '1. Delete data from the app',
          body:
            'Sign in to OrderPilot AI. In Integrations, disconnect the Facebook Page or other channel you no longer want connected. In Settings you can edit or clear store details, and in the Inbox you can delete conversations where available. Deleting a conversation removes its messages from your store workspace.',
        },
        {
          h: '2. Request full account deletion by email',
          body: `Send an email to ${SUPPORT_EMAIL} with the subject “Data Deletion Request”. Include the email address of your OrderPilot AI account and the business/store name. If you connected a Facebook Page, include the Page name or Page ID so we can match the Meta data. We may ask you to verify ownership of the account before deleting data.`,
        },
        {
          h: '3. Delete data through Facebook',
          body:
            'You can also remove OrderPilot AI in Facebook: open Facebook Settings → Apps and Websites, find the app and remove it. Removing the app stops new data from being shared, but you must still send us a deletion request for data already stored.',
        },
        {
          h: '4. What we delete',
          body:
            'After verification we delete account profile data, store settings, products, orders, customers, conversations and messages, connected channel tokens, AI conversation memories, notifications and related workspace records, unless we must keep some records to comply with law, resolve disputes or prevent fraud.',
        },
        {
          h: '5. Timeline and confirmation',
          body:
            'We process deletion requests within 30 days and confirm by email when completed. Backups may take up to 30 additional days to expire. Some aggregate, non-identifying statistics may be kept.',
        },
        {
          h: '6. Contact',
          body: `For deletion questions or follow-up contact ${SUPPORT_EMAIL}. See also our Privacy Policy and Terms of Use.`,
        },
      ],
    },
    fr: {
      title: 'Suppression des données',
      updated: `Dernière mise à jour : ${LAST_UPDATED}`,
      intro:
        'Cette page explique comment demander la suppression de vos données OrderPilot AI, y compris celles reçues de Facebook, Messenger, Instagram et WhatsApp. Vous pouvez supprimer certaines données immédiatement ou nous envoyer une demande par e-mail.',
      sections: [
        {
          h: '1. Supprimer les données dans l’application',
          body:
            'Connectez-vous à OrderPilot AI. Dans Intégrations, déconnectez la Page Facebook ou le canal que vous ne souhaitez plus utiliser. Dans Paramètres vous pouvez modifier ou effacer les informations de la boutique, et dans la boîte de réception supprimer les conversations lorsque l’option est disponible.',
        },
        {
          h: '2. Demander la suppression complète par e-mail',
          body: `Envoyez un e-mail à ${SUPPORT_EMAIL} avec l’objet « Demande de suppression des données ». Indiquez l’adresse e-mail de votre compte OrderPilot AI et le nom de la boutique. Si vous avez connecté une Page Facebook, ajoutez son nom ou son ID pour identifier les données Meta. Nous pouvons demander une vérification de propriété du compte avant la suppression.`,
        },
        {
          h: '3. Supprimer via Facebook',
          body:
            'Vous pouvez aussi retirer OrderPilot AI dans Facebook : Paramètres → Applications et sites web, puis supprimer l’application. Cela arrête le partage de nouvelles données, mais vous devez aussi nous envoyer une demande pour les données déjà stockées.',
        },
        {
          h: '4. Données supprimées',
          body:
            'Après vérification nous supprimons les données de profil, réglages de la boutique, produits, commandes, clients, conversations et messages, jetons des canaux connectés, mémoires de conversation IA, notifications et enregistrements associés, sauf obligations légales, litiges ou prévention de la fraude.',
        },
        {
          h: '5. Délai et confirmation',
          body:
            'Nous traitons les demandes sous 30 jours et confirmons par e-mail à la fin. Les sauvegardes peuvent expirer dans les 30 jours suivants. Des statistiques agrégées non identifiantes peuvent être conservées.',
        },
        {
          h: '6. Contact',
          body: `Questions sur la suppression : ${SUPPORT_EMAIL}. Consultez aussi la Politique de confidentialité et les Conditions d’utilisation.`,
        },
      ],
    },
    ar: {
      title: 'حذف البيانات',
      updated: `آخر تحديث: ${LAST_UPDATED}`,
      intro:
        'توضح هذه الصفحة كيفية طلب حذف بياناتك في OrderPilot AI، بما فيها البيانات الواردة من فيسبوك ومسنجر وإنستغرام وواتساب. يمكنك حذف بعض البيانات بنفسك فوراً، أو إرسال طلب حذف بالبريد الإلكتروني.',
      sections: [
        {
          h: '1. حذف البيانات من التطبيق',
          body:
            'سجّل الدخول إلى OrderPilot AI. من صفحة ربط القنوات افصل صفحة فيسبوك أو القناة التي لم تعد تريد ربطها. من الإعدادات يمكنك تعديل بيانات المتجر أو مسحها، ومن صندوق الرسائل يمكنك حذف المحادثات حيث يتوفر ذلك.',
        },
        {
          h: '2. طلب حذف الحساب كاملاً بالبريد',
          body: `أرسل رسالة إلى ${SUPPORT_EMAIL} بعنوان «طلب حذف البيانات». اذكر البريد الإلكتروني لحسابك في OrderPilot AI واسم المتجر. وإذا كنت قد ربطت صفحة فيسبوك فاذكر اسم الصفحة أو رقمها لمطابقة بيانات Meta. وقد نطلب تأكيد ملكية الحساب قبل الحذف.`,
        },
        {
          h: '3. الحذف عبر فيسبوك',
          body:
            'يمكنك أيضاً إزالة OrderPilot AI من فيسبوك: الإعدادات ← التطبيقات والمواقع، ثم إزالة التطبيق. إزالة التطبيق توقف مشاركة بيانات جديدة، لكن يجب إرسال طلب حذف لنا للبيانات المحفوظة سابقاً.',
        },
        {
          h: '4. ما نحذفه',
          body:
            'بعد التحقق نحذف بيانات الملف الشخصي وإعدادات المتجر والمنتجات والطلبات والعملاء والمحادثات والرسائل ورموز القنوات المربوطة وذاكرة محادثات الذكاء الاصطناعي والإشعارات والسجلات المرتبطة، ما لم نكن ملزمين بالاحتفاظ ببعضها للامتثال للقانون أو حل النزاعات أو منع الاحتيال.',
        },
        {
          h: '5. المدة والتأكيد',
          body:
            'نعالج طلبات الحذف خلال 30 يوماً ونؤكد بالإيميل عند الانتهاء. قد تستغرق النسخ الاحتياطية حتى 30 يوماً إضافياً للانتهاء. قد نحتفظ بإحصاءات مجمّعة غير معرّفة.',
        },
        {
          h: '6. التواصل',
          body: `لأسئلة الحذف أو المتابعة تواصل معنا على ${SUPPORT_EMAIL}. راجع أيضاً سياسة الخصوصية وشروط الاستخدام.`,
        },
      ],
    },
  },
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function buildLegalPageHtml(docKey: 'privacy' | 'terms' | 'deletion'): string {
  const doc = DOCS[docKey]!;
  const sections = (lang: Lang) => {
    const d = doc[lang]!;
    const nav = NAV[lang];
    return `
    <section data-lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}" class="lang-block" hidden>
      <h1>${esc(d.title)}</h1>
      <p class="meta">OrderPilot AI — ${esc(d.updated)}</p>
      <p class="intro">${esc(d.intro)}</p>
      ${d.sections
        .map(
          (s) => `<h2>${esc(s.h)}</h2>\n      <p>${esc(s.body).replace(/(https?:\/\/[^\s]+)/g, '<a href="$1">$1</a>')}</p>`
        )
        .join('\n      ')}
    </section>`;
  };
  const links = (lang: Lang) => {
    const n = NAV[lang];
    return `<a href="/privacy" ${docKey === 'privacy' ? 'aria-current="page"' : ''}>${n.privacy}</a>
      <a href="/terms" ${docKey === 'terms' ? 'aria-current="page"' : ''}>${n.terms}</a>
      <a href="/data-deletion" ${docKey === 'deletion' ? 'aria-current="page"' : ''}>${n.deletion}</a>`;
  };
  return `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(doc.en!.title)} — OrderPilot AI</title>
  <meta name="theme-color" content="#121A2D" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg?v=3" />
  <style>
    :root { color-scheme: light dark; --navy:#121A2D; --accent:#214FD8; --muted:#5B6478; --border:#E4E7EC; --bg:#F5F7FB; --card:#FFFFFF; }
    @media (prefers-color-scheme: dark) { :root { --navy:#F8FAFC; --accent:#8FB0FF; --muted:#A8B3C7; --border:#243047; --bg:#0A101C; --card:#111A2E; } }
    * { box-sizing: border-box; }
    body { margin:0; font-family: 'Cairo','Plus Jakarta Sans',system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif; line-height:1.75; color:var(--navy); background:var(--bg); }
    .top { background:#121A2D; color:#fff; }
    .top-inner { max-width: 940px; margin:0 auto; padding: 16px 20px; display:flex; flex-wrap:wrap; gap:12px; align-items:center; justify-content:space-between; }
    .brand img { height: 30px; width:auto; display:block; }
    .nav { display:flex; flex-wrap:wrap; gap: 6px; }
    .nav a { color:#D5DEFF; text-decoration:none; font-size:13px; padding:6px 10px; border-radius:8px; }
    .nav a:hover, .nav a[aria-current="page"] { background:#214FD8; color:#fff; }
    .langs { display:flex; gap:4px; }
    .langs button { background:transparent; color:#C9D3EA; border:1px solid rgba(255,255,255,.25); border-radius:8px; padding:4px 9px; font-size:12px; font-weight:700; cursor:pointer; }
    .langs button[aria-pressed="true"] { background:#fff; color:#121A2D; border-color:#fff; }
    .wrap { max-width: 940px; margin: 0 auto; padding: 28px 20px 64px; }
    .card { background:var(--card); border:1px solid var(--border); border-radius:16px; padding: 28px; box-shadow: 0 4px 24px rgba(18,26,45,.06); }
    h1 { font-size: clamp(1.6rem, 4vw, 2.1rem); margin: 0 0 4px; line-height:1.25; }
    .meta { color:var(--muted); font-size:.9rem; margin: 0 0 20px; }
    .intro { font-size:1.02rem; }
    h2 { font-size:1.18rem; margin: 26px 0 6px; }
    p { margin: 0 0 10px; font-size:1rem; }
    a { color:var(--accent); }
    .foot { margin-top: 22px; font-size:.85rem; color:var(--muted); display:flex; flex-wrap:wrap; gap:12px; }
    .foot a { color:var(--accent); }
    @media (max-width: 600px) { .card { padding: 20px 16px; } .wrap { padding: 18px 12px 48px; } .brand img { height: 26px; } }
  </style>
</head>
<body>
  <header class="top">
    <div class="top-inner">
      <a class="brand" href="/" aria-label="OrderPilot AI"><img src="/logo-white.svg" alt="OrderPilot AI" /></a>
      <nav class="nav" aria-label="Legal">
        ${links('en')}
      </nav>
      <div class="langs" role="group" aria-label="Language">
        <button type="button" data-set-lang="ar">العربية</button>
        <button type="button" data-set-lang="fr">FR</button>
        <button type="button" data-set-lang="en">EN</button>
      </div>
    </div>
  </header>
  <main class="wrap">
    <div class="card">
      ${sections('ar')}${sections('fr')}${sections('en')}
      <div class="foot">
        <a href="/">${'OrderPilot AI'}</a>
        <a href="/privacy">${'Privacy Policy'}</a>
        <a href="/terms">${'Terms of Use'}</a>
        <a href="/data-deletion">${'Data Deletion'}</a>
      </div>
    </div>
  </main>
  <script>
    (function () {
      var saved = '';
      try { saved = localStorage.getItem('op_legal_lang') || ''; } catch (e) {}
      var initial = /^(ar|fr|en)$/.test(saved) ? saved : ((navigator.language || 'en').slice(0, 2) === 'ar' ? 'ar' : (navigator.language || 'en').slice(0, 2) === 'fr' ? 'fr' : 'en');
      function apply(lang) {
        document.documentElement.lang = lang;
        document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
        document.querySelectorAll('.lang-block').forEach(function (el) { el.hidden = el.getAttribute('data-lang') !== lang; });
        document.querySelectorAll('[data-set-lang]').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-set-lang') === lang ? 'true' : 'false'); });
        try { localStorage.setItem('op_legal_lang', lang); } catch (e) {}
      }
      document.querySelectorAll('[data-set-lang]').forEach(function (b) { b.addEventListener('click', function () { apply(b.getAttribute('data-set-lang')); }); });
      apply(initial);
    })();
  </script>
</body>
</html>
`;
}

export const PRIVACY_PAGE_HTML = buildLegalPageHtml('privacy');
export const TERMS_PAGE_HTML = buildLegalPageHtml('terms');
export const DATA_DELETION_PAGE_HTML = buildLegalPageHtml('deletion');
