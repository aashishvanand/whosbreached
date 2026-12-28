// Light or dark. Loads in the head, before anything is drawn, so a saved choice doesn't flash the other colours first.
// The site follows the device until someone presses the switch. Switching back to the device's own setting forgets the choice.
(() => {
  const KEY = "theme", root = document.documentElement, device = matchMedia("(prefers-color-scheme:dark)");
  root.classList.add("js"); // style.css hides the switch without this, so it shows from the first paint and nothing moves
  const system = () => (device.matches ? "dark" : "light"), current = () => root.dataset.theme || system();
  const show = () => {
    const dark = current() === "dark", button = document.getElementById("theme");
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#12507a" : "#4fb3e8");
    if (button) { button.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode"); button.title = button.getAttribute("aria-label"); }
  };
  try { const saved = localStorage.getItem(KEY); if (saved === "light" || saved === "dark") root.dataset.theme = saved; } catch {}
  show();
  device.addEventListener("change", show);
  document.addEventListener("DOMContentLoaded", () => {
    show();
    document.getElementById("theme")?.addEventListener("click", () => {
      const next = current() === "dark" ? "light" : "dark", own = next === system();
      if (own) delete root.dataset.theme; else root.dataset.theme = next;
      try { if (own) localStorage.removeItem(KEY); else localStorage.setItem(KEY, next); } catch {}
      show();
    });
  });
})();
