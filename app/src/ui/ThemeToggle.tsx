"use client";
// Light/dark switch. The saved choice ("theme" in localStorage) is applied before first paint by the inline script
// in app/layout.tsx; without a saved choice the system setting decides (CSS prefers-color-scheme).
const isDark = () => {
  const t = document.documentElement.getAttribute("data-theme");
  return t ? t === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
};

export function ThemeToggle() {
  const flip = () => {
    const next = isDark() ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("theme", next); } catch { /* storage blocked: the choice lasts for this page */ }
  };
  return (
    <button type="button" onClick={flip} className="btn-ghost h-11 w-11 px-0" aria-label="Switch between light and dark theme" title="Light / dark theme">
      {/* moon in light theme, sun in dark theme */}
      <svg className="when-light" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>
      <svg className="when-dark" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
    </button>
  );
}
