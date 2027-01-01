// The first start without a connection. Retry (or the connection coming
// back) opens the app; after one start it works offline by itself.
const TEXT = {
  en: {
    title: 'No connection yet',
    body: 'Awwal needs the internet the first time it opens. After that it works offline too.',
    retry: 'Retry',
    lang: 'العربية',
    trying: 'Trying again…',
  },
  ar: {
    title: 'لا يوجد اتصال بعد',
    body: 'يحتاج «أول بأول» إلى الإنترنت في أول مرة يُفتح فيها، وبعدها يعمل دون اتصال أيضًا.',
    retry: 'إعادة المحاولة',
    lang: 'English',
    trying: 'جارٍ إعادة المحاولة…',
  },
};

const params = new URLSearchParams(location.search);
const target = params.get('url') || '';
let lang = params.get('lang') === 'ar' ? 'ar' : 'en';

function render() {
  const t = TEXT[lang];
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.getElementById('title').textContent = t.title;
  document.getElementById('body').textContent = t.body;
  document.getElementById('retry').textContent = t.retry;
  document.getElementById('lang').textContent = t.lang;
}

function retry() {
  if (!/^https?:\/\//.test(target)) return;
  document.getElementById('note').textContent = TEXT[lang].trying;
  location.href = target;
}

document.getElementById('retry').addEventListener('click', retry);
document.getElementById('lang').addEventListener('click', () => {
  lang = lang === 'ar' ? 'en' : 'ar';
  render();
});
window.addEventListener('online', retry);
// Also now and then, in case the connection came back unnoticed
setInterval(() => { if (navigator.onLine) retry(); }, 60000);
render();
document.getElementById('retry').focus();
