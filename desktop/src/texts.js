// The desktop app's own words: the tray menu, the notice the first time the
// window is closed, and the start-up and test texts. The web app's language
// (sent by the page) picks English or Arabic.

const TEXTS = {
  en: {
    tooltip: 'Awwal: reminders stay on',
    open: 'Open Awwal',
    newTask: 'New task',
    startup: 'Start with Windows',
    quit: 'Quit (stops reminders)',
    trayTitle: 'Awwal is still running',
    trayBody: 'Reminders keep coming while Awwal is in the tray. To stop them, right-click the tray icon and choose Quit.',
  },
  ar: {
    tooltip: 'أول بأول: التذكيرات تعمل',
    open: 'فتح أول بأول',
    newTask: 'مهمة جديدة',
    startup: 'التشغيل مع Windows',
    quit: 'إنهاء (يوقف التذكيرات)',
    trayTitle: 'أول بأول ما زال يعمل',
    trayBody: 'تستمر التذكيرات بالوصول وأول بأول مصغّر بجانب الساعة. لإيقافها، انقر بزر الفأرة الأيمن على أيقونته هناك واختر «إنهاء».',
  },
};

function texts(lang) {
  return TEXTS[lang] || TEXTS.en;
}

module.exports = { texts };
