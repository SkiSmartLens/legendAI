// Apply the saved theme before the page paints, so it never flashes the wrong colors.
// light (default), dark, or system (follows the computer).
try {
  const t = localStorage.getItem("nh-theme");
  document.documentElement.dataset.theme = ["light", "dark", "system"].includes(t) ? t : "light";
} catch { document.documentElement.dataset.theme = "light"; }
