// Runs in <head> before the first paint. The page's CSP allows no inline script, so the kit's two head
// lines live here: the hero's entrance guard (motion.md) and the moments guard (moments.md).
document.documentElement.classList.add('m-enter');
setTimeout(() => document.documentElement.classList.add('m-enter-done'), 700);
document.documentElement.classList.add('mo-js');
setTimeout(() => document.documentElement.classList.add('mo-safe'), 2500);
