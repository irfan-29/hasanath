// The fixed bottom chrome (tab bar, audio dock, sticky banner) sits over the
// page on a phone. A dropdown that measures only window.innerHeight can open
// behind it, hiding its last rows with no way to scroll them into view.
const BOTTOM_CHROME = ['.tabbar', '.global-audio-bar', '.sticky-banner-bottom'];

export function dropdownBottomBound() {
  let bound = window.innerHeight;
  for (const selector of BOTTOM_CHROME) {
    const el = document.querySelector(selector);
    if (!el) continue;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
    const rect = el.getBoundingClientRect();
    if (rect.height > 0 && rect.top < bound) bound = rect.top;
  }
  return bound;
}
