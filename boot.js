// Runs before the first paint (a plain file, so the Content Security Policy
// needs no inline script): theme first, so dark mode never flashes light.
try { var savedTheme = localStorage.getItem('theme'); } catch (e) {}
document.documentElement.dataset.theme = savedTheme === 'light' || savedTheme === 'dark'
  ? savedTheme : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
// AI features' plan button and mic show from the first paint, so
// they never push the list down; the mic only where the browser can
// listen or record (ai.js)
try { if (localStorage.getItem('ai') === 'on') document.documentElement.classList.add('ai-on'); } catch (e) {}
if (window.SpeechRecognition || window.webkitSpeechRecognition || (window.MediaRecorder && navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) document.documentElement.classList.add('speech');
// GitHub Pages cannot forbid framing with a header, so a page that finds
// itself inside another site's frame hides itself (clickjacking)
try { if (window.top !== window.self) document.documentElement.hidden = true; } catch (e) { document.documentElement.hidden = true; }
