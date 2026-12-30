import type { UiLanguage } from '../types/clipflow';

export interface CopyBundle {
  navDashboard: string;
  navPipeline: string;
  navSources: string;
  navSettings: string;
  newClip: string;
  runFlow: string;
  running: string;
  findMoments: string;
  aiVideo: string;
  generateAiVideo: string;
  noVideoYet: string;
  saveAndGenerateVideo: string;
  importCampaign: string;
  checkRules: string;
  autoPlanTopics: string;
  autoLockOn: string;
  dashboardTitle: string;
  dashboardSubtitle: string;
  pipelineTitle: string;
  pipelineSubtitle: string;
  sourcesTitle: string;
  sourcesSubtitle: string;
  settingsTitle: string;
  settingsSubtitle: string;
  clipsToday: string;
  clipsThisWeek: string;
  totalViews: string;
  topTopic: string;
  trackedReachOnly: string;
  dailyTarget: string;
  publishedLabel: string;
  scheduledLabel: string;
  needsReviewLabel: string;
  rejectedLabel: string;
  blockedLabel: string;
  allTab: string;
  reviewTab: string;
  scheduledTab: string;
  publishedTab: string;
  rejectedTab: string;
  scheduledReels: string;
  reelsQueueHint: string;
  winningTopicTitle: string;
  winningTopicHint: string;
  nextWeekRule: string;
  recentActivity: string;
  approve: string;
  markPublished: string;
  reject: string;
  copyCaption: string;
  copyIgLink: string;
  openLink: string;
  preview: string;
  savePublished: string;
  cancel: string;
  noClipsInTab: string;
  commentsLabel: string;
  winnerLabel: string;
  payoutsTitle: string;
  submittedLabel: string;
  estimatedPayoutLabel: string;
  paidLabel: string;
  submitWithinPrefix: string;
  deadlineExpired: string;
  campaignNamePlaceholder: string;
  cpmPlaceholder: string;
  submissionStatusNotSubmitted: string;
  submissionStatusSubmitted: string;
  submissionStatusApproved: string;
  submissionStatusPaid: string;
  submissionStatusRejected: string;
  addSource: string;
  importQueue: string;
  exportQueue: string;
  searchSourcesPlaceholder: string;
  colTitleUrl: string;
  colLicense: string;
  colPermission: string;
  colStatus: string;
  colActions: string;
  permittedLabel: string;
  blockedSourceLabel: string;
  noSourcesMatch: string;
  addPermittedSourceHeading: string;
  editSourceHeading: string;
  sourceTitleLabel: string;
  sourceUrlLabel: string;
  sourceLicenseLabel: string;
  permissionCheckbox: string;
  saveSource: string;
  saveChanges: string;
  linkOnlyHint: string;
  autoAddFromLink: string;
  licenseMissingTitle: string;
  provideProofPlaceholder: string;
  saveWithProof: string;
  skipProof: string;
  resetBtn: string;
  addNodeBtn: string;
  autoArrangeBtn: string;
  fitViewBtn: string;
  exportN8n: string;
  exportWindmill: string;
  executionLog: string;
  eventsLabel: string;
  nodeInspectorTitle: string;
  deleteNode: string;
  applyNeutralFix: string;
  weeklyThemeTitle: string;
  weeklyThemeHint: string;
  exportThemeJson: string;
  importThemeJson: string;
  igScheduleTitle: string;
  igScheduleHint: string;
  igUserIdLabel: string;
  publishTimesLabel: string;
  saveBtn: string;
  aiServerNotice: string;
  bannedWordsTitle: string;
  bannedWordsHint: string;
  resetDefaults: string;
  testPhraseLabel: string;
  addBannedPlaceholder: string;
  addWordBtn: string;
  categoriesCovered: string;
  replacementsTitle: string;
  replacementsHint: string;
  resetReplacements: string;
  replaceFromPlaceholder: string;
  replaceToPlaceholder: string;
  saveRuleBtn: string;
  noReplacements: string;
  uiLanguageLabel: string;
  lightMode: string;
  darkMode: string;
  resetDemoTitle: string;
  resetDemoHint: string;
  resetDemoBtn: string;
  confirmResetBtn: string;
  generateThisWeek: string;
  generateThisWeekHint: string;
  publishBtn: string;
  syncSynced: string;
  syncSyncing: string;
  syncOffline: string;
  swipeApprove: string;
  swipeReject: string;
  swipeHint: string;
  quickShare: string;
}

const EN: CopyBundle = {
  navDashboard: 'Dashboard',
  navPipeline: 'Pipeline',
  navSources: 'Sources',
  navSettings: 'Settings',
  newClip: 'New Clip',
  runFlow: 'Run Flow',
  running: 'Running...',
  findMoments: 'Find Moments',
  aiVideo: 'AI Video',
  generateAiVideo: 'Generate AI Video',
  noVideoYet: 'No video yet',
  saveAndGenerateVideo: 'Save & Generate AI Video',
  importCampaign: 'Import Campaign',
  checkRules: 'Rules',
  autoPlanTopics: 'Auto-plan',
  autoLockOn: 'Auto-lock on',
  dashboardTitle: 'Dashboard',
  dashboardSubtitle: 'Permitted debate Reels scheduled in Morocco time (GMT+1)',
  pipelineTitle: 'Pipeline',
  pipelineSubtitle: 'Drag any node to move, click to edit parameters.',
  sourcesTitle: 'Sources',
  sourcesSubtitle: 'Only permitted sources marked new are picked by the pipeline.',
  settingsTitle: 'Settings',
  settingsSubtitle: 'Workspace preferences saved locally in your browser.',
  clipsToday: 'Clips today',
  clipsThisWeek: 'Clips this week',
  totalViews: 'Total views',
  topTopic: 'Top topic',
  trackedReachOnly: 'Tracked for reach only',
  dailyTarget: '3 / day target',
  publishedLabel: 'Published',
  scheduledLabel: 'Scheduled',
  needsReviewLabel: 'Needs review',
  rejectedLabel: 'Rejected',
  blockedLabel: 'Blocked',
  allTab: 'All',
  reviewTab: 'Review',
  scheduledTab: 'Scheduled',
  publishedTab: 'Published',
  rejectedTab: 'Rejected',
  scheduledReels: 'Reels queue',
  reelsQueueHint: 'Approve, edit, publish, and track Content Rewards links',
  winningTopicTitle: 'Winning topic analytics',
  winningTopicHint: 'Ranked by comments (not views) · 3-day window',
  nextWeekRule: 'Next week focus rule',
  recentActivity: 'Recent pipeline activity',
  approve: 'Approve',
  markPublished: 'Mark published',
  reject: 'Reject',
  copyCaption: 'Copy caption',
  copyIgLink: 'Copy IG link',
  openLink: 'Open',
  preview: 'Preview',
  savePublished: 'Save published',
  cancel: 'Cancel',
  noClipsInTab: 'No clips in this tab yet.',
  commentsLabel: 'comments',
  winnerLabel: 'Winner',
  payoutsTitle: 'Campaign payouts',
  submittedLabel: 'submitted',
  estimatedPayoutLabel: 'est.',
  paidLabel: 'paid',
  submitWithinPrefix: 'Submit link in',
  deadlineExpired: '30m window ended',
  campaignNamePlaceholder: 'Campaign name (optional)',
  cpmPlaceholder: 'CPM USD (e.g. 1.50)',
  submissionStatusNotSubmitted: 'Not submitted',
  submissionStatusSubmitted: 'Submitted',
  submissionStatusApproved: 'Approved',
  submissionStatusPaid: 'Paid',
  submissionStatusRejected: 'Rejected',
  addSource: 'Add Source',
  importQueue: 'Import queue.json',
  exportQueue: 'Export queue.json',
  searchSourcesPlaceholder: 'Search title, URL, license...',
  colTitleUrl: 'Title & URL',
  colLicense: 'License',
  colPermission: 'Permission',
  colStatus: 'Status',
  colActions: 'Actions',
  permittedLabel: 'Permitted',
  blockedSourceLabel: 'BLOCKED - Never use',
  noSourcesMatch: 'No matching sources found.',
  addPermittedSourceHeading: 'Add permitted source',
  editSourceHeading: 'Edit source',
  sourceTitleLabel: 'Title',
  sourceUrlLabel: 'Source URL',
  sourceLicenseLabel: 'License / Permission proof',
  permissionCheckbox: 'Repost permission verified (unchecked sources are marked BLOCKED)',
  saveSource: 'Save Source',
  saveChanges: 'Save Changes',
  linkOnlyHint: 'Paste a video or campaign link — title, topic, status, and license proof are filled automatically.',
  autoAddFromLink: 'Auto-add from link',
  licenseMissingTitle: 'License / Permission proof not found',
  provideProofPlaceholder: 'Paste proof (e.g. Written permission from host, CC-BY 4.0, Content Rewards)...',
  saveWithProof: 'Save with proof',
  skipProof: 'Skip proof (keep blocked)',
  resetBtn: 'Reset',
  addNodeBtn: 'Node',
  autoArrangeBtn: 'Auto-arrange',
  fitViewBtn: 'Fit',
  exportN8n: 'Export n8n',
  exportWindmill: 'Export Windmill',
  executionLog: 'Execution log',
  eventsLabel: 'events',
  nodeInspectorTitle: 'Node inspector',
  deleteNode: 'Delete node',
  applyNeutralFix: 'Apply neutral replacement',
  weeklyThemeTitle: 'Weekly theme',
  weeklyThemeHint: 'Preferred topic in theme.json',
  exportThemeJson: 'Export theme.json',
  importThemeJson: 'Import theme.json',
  igScheduleTitle: 'Instagram schedule',
  igScheduleHint: 'Saved locally in your browser for workflow exports.',
  igUserIdLabel: 'Instagram User ID',
  publishTimesLabel: 'Publish times (Morocco GMT+1)',
  saveBtn: 'Save',
  aiServerNotice: 'Built-in AI drafting runs server-side automatically. Optional extra keys and MCP config live below.',
  bannedWordsTitle: 'Banned words list',
  bannedWordsHint: 'Arabic + English, case-insensitive. Pipeline stops immediately on any match.',
  resetDefaults: 'Reset defaults',
  testPhraseLabel: 'Test any Arabic or English phrase',
  addBannedPlaceholder: 'Add banned word (Arabic or English)...',
  addWordBtn: 'Add Word',
  categoriesCovered: 'Categories covered',
  replacementsTitle: 'Neutral replacements',
  replacementsHint: 'Mapping rules used by Studio auto-fix, Pipeline checks, and Windmill exports.',
  resetReplacements: 'Reset replacements',
  replaceFromPlaceholder: 'Banned word (e.g. سحقو or destroyed)',
  replaceToPlaceholder: 'Neutral replacement (e.g. جواب قوي)',
  saveRuleBtn: 'Save Rule',
  noReplacements: 'No neutral replacements configured yet.',
  uiLanguageLabel: 'Interface language',
  lightMode: 'Light',
  darkMode: 'Dark',
  resetDemoTitle: 'Reset demo workspace',
  resetDemoHint: 'Restores the initial Debate ep. 1 demo clip, sources, 12-node layout, and default settings.',
  resetDemoBtn: 'Reset demo data',
  confirmResetBtn: 'Confirm reset',
  generateThisWeek: 'Generate This Week',
  generateThisWeekHint: 'Build 5 balanced neutral Reels linked to your debates & campaigns',
  publishBtn: 'Publish',
  syncSynced: 'Synced',
  syncSyncing: 'Syncing…',
  syncOffline: 'Offline cache',
  swipeApprove: 'Approve',
  swipeReject: 'Reject',
  swipeHint: 'Swipe right to approve · left to reject',
  quickShare: 'Quick share',
};

const AR: CopyBundle = {
  navDashboard: 'الرئيسية',
  navPipeline: 'البايبلاين',
  navSources: 'المصادر',
  navSettings: 'الإعدادات',
  newClip: 'مقطع جديد',
  runFlow: 'تشغيل المسار',
  running: 'جاري التشغيل...',
  findMoments: 'استخراج اللحظات',
  aiVideo: 'فيديو AI',
  generateAiVideo: 'توليد فيديو AI',
  noVideoYet: 'بدون فيديو بعد',
  saveAndGenerateVideo: 'حفظ وتوليد فيديو AI',
  importCampaign: 'استيراد حملة',
  checkRules: 'القواعد',
  autoPlanTopics: 'خطة تلقائية',
  autoLockOn: 'قفل تلقائي مفعّل',
  dashboardTitle: 'لوحة التحكم',
  dashboardSubtitle: 'مقاطع نقاش مرخصة ومجدولة بتوقيت المغرب (GMT+1)',
  pipelineTitle: 'مسار العمل',
  pipelineSubtitle: 'اسحب أي خطوة للتحريك أو اضغط للتعديل.',
  sourcesTitle: 'المصادر المرخصة',
  sourcesSubtitle: 'المسار يختار فقط المصادر المرخصة ذات الحالة الجديدة.',
  settingsTitle: 'الإعدادات',
  settingsSubtitle: 'إعدادات محفوظة محلياً داخل المتصفح فقط.',
  clipsToday: 'مقاطع اليوم',
  clipsThisWeek: 'مقاطع الأسبوع',
  totalViews: 'إجمالي المشاهدات',
  topTopic: 'أفضل موضوع',
  trackedReachOnly: 'للمتابعة فقط (ليس للمقارنة)',
  dailyTarget: 'هدف 3 مقاطع يومياً',
  publishedLabel: 'منشور',
  scheduledLabel: 'مجدول',
  needsReviewLabel: 'قيد المراجعة',
  rejectedLabel: 'مرفوض',
  blockedLabel: 'محظور',
  allTab: 'الكل',
  reviewTab: 'المراجعة',
  scheduledTab: 'مجدول',
  publishedTab: 'منشور',
  rejectedTab: 'مرفوض',
  scheduledReels: 'قائمة المقاطع',
  reelsQueueHint: 'الموافقة، التعديل، النشر، وتتبع روابط Content Rewards',
  winningTopicTitle: 'تحليل الموضوع الفائز',
  winningTopicHint: 'الترتيب حسب التعليقات (وليس المشاهدات) · آخر 3 أيام',
  nextWeekRule: 'قاعدة الأسبوع القادم',
  recentActivity: 'آخر أنشطة البايبلاين',
  approve: 'اعتماد',
  markPublished: 'تم النشر',
  reject: 'رفض',
  copyCaption: 'نسخ الوصف',
  copyIgLink: 'نسخ رابط IG',
  openLink: 'فتح',
  preview: 'معاينة',
  savePublished: 'حفظ النشر',
  cancel: 'إلغاء',
  noClipsInTab: 'لا توجد مقاطع في هذا القسم حالياً.',
  commentsLabel: 'تعليق',
  winnerLabel: 'الفائز',
  payoutsTitle: 'أرباح الحملات',
  submittedLabel: 'مُرسَل',
  estimatedPayoutLabel: 'تقديري',
  paidLabel: 'مدفوع',
  submitWithinPrefix: 'أرسل الرابط خلال',
  deadlineExpired: 'انتهت مهلة 30 دقيقة',
  campaignNamePlaceholder: 'اسم الحملة (اختياري)',
  cpmPlaceholder: 'CPM بالدولار (مثال 1.50)',
  submissionStatusNotSubmitted: 'لم يُرسل بعد',
  submissionStatusSubmitted: 'تم الإرسال',
  submissionStatusApproved: 'مقبول',
  submissionStatusPaid: 'مدفوع',
  submissionStatusRejected: 'مرفوض',
  addSource: 'إضافة مصدر',
  importQueue: 'استيراد queue.json',
  exportQueue: 'تصدير queue.json',
  searchSourcesPlaceholder: 'ابحث بالعنوان أو الرابط أو الترخيص...',
  colTitleUrl: 'العنوان والرابط',
  colLicense: 'الترخيص',
  colPermission: 'الإذن',
  colStatus: 'الحالة',
  colActions: 'إجراءات',
  permittedLabel: 'مرخص',
  blockedSourceLabel: 'محظور - لا يُستخدم أبداً',
  noSourcesMatch: 'لا توجد مصادر مطابقة للبحث.',
  addPermittedSourceHeading: 'إضافة مصدر مرخص',
  editSourceHeading: 'تعديل المصدر',
  sourceTitleLabel: 'العنوان',
  sourceUrlLabel: 'رابط المصدر',
  sourceLicenseLabel: 'الترخيص / إثبات الإذن',
  permissionCheckbox: 'تم التحقق من إذن إعادة النشر (غير المحدد يُعتبر محظوراً)',
  saveSource: 'حفظ المصدر',
  saveChanges: 'حفظ التغييرات',
  linkOnlyHint: 'ألصق رابط الفيديو أو الحملة فقط — سيتم ملء العنوان والموضوع والحالة وإثبات الترخيص تلقائياً.',
  autoAddFromLink: 'إضافة تلقائية من الرابط',
  licenseMissingTitle: 'لم يتم العثور على إثبات الترخيص / الإذن',
  provideProofPlaceholder: 'أدخل إثبات الإذن (مثال: إذن كتابي، CC-BY 4.0، حملة Content Rewards)...',
  saveWithProof: 'حفظ مع الإثبات',
  skipProof: 'تخطي الإثبات (يبقى محظوراً)',
  resetBtn: 'إعادة ضبط',
  addNodeBtn: 'عقدة',
  autoArrangeBtn: 'ترتيب تلقائي',
  fitViewBtn: 'ملاءمة',
  exportN8n: 'تصدير n8n',
  exportWindmill: 'تصدير Windmill',
  executionLog: 'سجل التنفيذ',
  eventsLabel: 'حدث',
  nodeInspectorTitle: 'إعدادات الخطوة',
  deleteNode: 'حذف الخطوة',
  applyNeutralFix: 'تطبيق البديل المحايد',
  weeklyThemeTitle: 'الموضوع الأسبوعي',
  weeklyThemeHint: 'الموضوع المفضل في theme.json',
  exportThemeJson: 'تصدير theme.json',
  importThemeJson: 'استيراد theme.json',
  igScheduleTitle: 'جدولة إنستغرام',
  igScheduleHint: 'محفوظة محلياً داخل المتصفح لتصدير مسارات العمل.',
  igUserIdLabel: 'معرّف حساب إنستغرام',
  publishTimesLabel: 'أوقات النشر (توقيت المغرب GMT+1)',
  saveBtn: 'حفظ',
  aiServerNotice: 'توليد العناوين واستخراج اللحظات يعمل من الخادم تلقائياً. إعدادات API و MCP الاختيارية موجودة بالأسفل.',
  bannedWordsTitle: 'قائمة الكلمات الممنوعة',
  bannedWordsHint: 'عربي وإنجليزي، يتوقف المسار فوراً عند العثور على أي كلمة ممنوعة.',
  resetDefaults: 'استعادة الافتراضي',
  testPhraseLabel: 'اختبر أي جملة بالعربية أو الإنجليزية',
  addBannedPlaceholder: 'أضف كلمة ممنوعة (عربي أو إنجليزي)...',
  addWordBtn: 'إضافة كلمة',
  categoriesCovered: 'الفئات المغطاة',
  replacementsTitle: 'البدائل المحايدة',
  replacementsHint: 'قواعد استبدال تلقائية مستخدمة في المحرر والمسار وتصدير Windmill.',
  resetReplacements: 'استعادة البدائل',
  replaceFromPlaceholder: 'الكلمة الممنوعة (مثال: سحقو)',
  replaceToPlaceholder: 'البديل المحايد (مثال: جواب قوي)',
  saveRuleBtn: 'حفظ القاعدة',
  noReplacements: 'لا توجد بدائل محايدة مضافة بعد.',
  uiLanguageLabel: 'لغة الواجهة',
  lightMode: 'فاتح',
  darkMode: 'داكن',
  resetDemoTitle: 'إعادة ضبط مساحة العمل التجريبية',
  resetDemoHint: 'يستعيد المقطع والمصادر التجريبية والخطوات الـ12 والإعدادات الافتراضية.',
  resetDemoBtn: 'إعادة البيانات التجريبية',
  confirmResetBtn: 'تأكيد إعادة الضبط',
  generateThisWeek: 'جهّز هاد الأسبوع',
  generateThisWeekHint: 'ولّد 5 مقاطع محايدة ومتوازنة مرتبطة بالنقاشات والحملات',
  publishBtn: 'نشر مباشر',
  syncSynced: 'مُزامَن',
  syncSyncing: 'جاري المزامنة…',
  syncOffline: 'نسخة محلية',
  swipeApprove: 'اعتماد',
  swipeReject: 'رفض',
  swipeHint: 'اسحب لليمين للاعتماد · لليسار للرفض',
  quickShare: 'مشاركة سريعة',
};

const BILINGUAL: CopyBundle = {
  ...EN,
  clipsToday: 'Clips today · مقاطع اليوم',
  clipsThisWeek: 'Clips this week · هذا الأسبوع',
  totalViews: 'Total views · المشاهدات',
  topTopic: 'Top topic · أفضل موضوع',
  bannedWordsTitle: 'Banned words list · الكلمات الممنوعة',
  replacementsTitle: 'Neutral replacements · البدائل المحايدة',
  uiLanguageLabel: 'Interface language · اللغة',
  findMoments: 'Find Moments · استخراج',
  aiVideo: 'AI Video · فيديو',
  generateAiVideo: 'Generate AI Video',
  noVideoYet: 'No video yet · بدون فيديو',
  saveAndGenerateVideo: 'Save & Generate AI Video',
  importCampaign: 'Import Campaign · حملة',
  checkRules: 'Rules · القواعد',
  autoPlanTopics: 'Auto-plan · خطة',
  autoLockOn: 'Auto-lock on',
  linkOnlyHint: 'Paste a video or campaign link — title, topic, status & license are detected automatically.',
  autoAddFromLink: 'Auto-add from link',
  licenseMissingTitle: 'License / Permission proof not found',
  provideProofPlaceholder: 'Provide proof (e.g. Written permission, CC-BY 4.0, Content Rewards)...',
  saveWithProof: 'Save with proof · حفظ',
  skipProof: 'Skip proof (keep blocked)',
  generateThisWeek: 'Generate This Week · جهّز الأسبوع',
  generateThisWeekHint: '5 balanced neutral Reels · 5 مقاطع محايدة ومتوازنة',
  publishBtn: 'Publish · نشر',
  syncSynced: 'Synced · مُزامَن',
  syncSyncing: 'Syncing… · مزامنة',
  syncOffline: 'Offline · محلي',
  swipeApprove: 'Approve · اعتماد',
  swipeReject: 'Reject · رفض',
  swipeHint: 'Swipe right to approve · اسحب للاعتماد',
  quickShare: 'Share · مشاركة',
};

export function getCopy(lang: UiLanguage): CopyBundle {
  if (lang === 'ar') return AR;
  if (lang === 'en') return EN;
  return BILINGUAL;
}
