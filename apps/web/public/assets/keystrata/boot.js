// Runs in <head> before the first paint (the page's CSP allows no inline script): marks that motion JS is on,
// so content hidden for its entrance is only hidden when the script that reveals it will run.
document.documentElement.classList.add('js');
// a safety net: if the module fails to load, show everything after 3 s
setTimeout(() => { if (!window.__keystrata) document.documentElement.classList.remove('js'); }, 3000);
