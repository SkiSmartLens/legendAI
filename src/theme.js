// Apply the saved theme before the page paints, so it never flashes the wrong colors.
// dark (default), light, or system (follows the computer).
// Key "nh-theme-v2": since 0.5.2 the app opens in dark mode; the old "nh-theme" key is ignored.
try {
  const t = localStorage.getItem("nh-theme-v2");
  document.documentElement.dataset.theme = ["light", "dark", "system"].includes(t) ? t : "dark";
} catch { document.documentElement.dataset.theme = "dark"; }
