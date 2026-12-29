// Privacy policy page: shows English or Arabic (the app's saved language,
// else the browser's), with a button to switch. Without this script both
// languages show one after the other.
(function () {
  var params = new URLSearchParams(location.search);
  var saved = null;
  try { saved = localStorage.getItem('lang'); } catch (e) {}
  var lang = params.get('lang') || saved || ((navigator.language || '').slice(0, 2) === 'ar' ? 'ar' : 'en');
  if (lang !== 'ar') lang = 'en';

  var button = document.getElementById('legal-lang');
  function show(next) {
    lang = next;
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.getElementById('doc-en').hidden = lang !== 'en';
    document.getElementById('doc-ar').hidden = lang !== 'ar';
    // The button names the other language in its own script
    button.textContent = lang === 'ar' ? 'English' : 'العربية';
    button.lang = lang === 'ar' ? 'en' : 'ar';
    document.querySelectorAll('[data-en]').forEach(function (el) { el.textContent = el.dataset[lang]; });
    document.title = lang === 'ar' ? 'سياسة الخصوصية · أول بأول' : 'Privacy policy · Awwal';
  }
  button.addEventListener('click', function () { show(lang === 'ar' ? 'en' : 'ar'); });
  show(lang);
})();
