# HTML and CSS

## HTML page skeleton
```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Page</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <main id="app"></main>
  <script src="script.js"></script>  <!-- at the end of body, or use <script defer> in head -->
</body>
</html>
```
A script in `<head>` without `defer` runs before the body exists, so `getElementById` returns null.

## Forms and inputs
```html
<form id="f">
  <label>Name <input name="name" required maxlength="40"></label>
  <input type="number" name="age" min="0" step="1">
  <input type="email" name="email">
  <input type="checkbox" name="news" checked>
  <select name="size"><option value="s">Small</option><option value="l">Large</option></select>
  <textarea name="note" rows="3"></textarea>
  <button type="submit">Send</button>
</form>
```
Read values in JS with `new FormData(form)` or `form.elements.name.value`. Call `e.preventDefault()` in the submit handler to stop the page reloading. A `<button>` inside a form submits it unless it has `type="button"`.

## Semantic layout tags
`header`, `nav`, `main`, `section`, `article`, `aside`, `footer` structure a page. Use `h1` once per page, then `h2`, `h3` in order. `button` for actions, `a href` for going somewhere. Images need `alt` text. Tables: `table > thead/tbody > tr > th/td`. Lists: `ul`/`ol` with `li`.

## CSS selectors
`p` (tag), `.card` (class), `#main` (id), `a:hover`, `li:first-child`, `li:nth-child(2n)`, `input:focus`, `.a .b` (b inside a), `.a > .b` (direct child), `.a + .b` (next sibling), `[type="text"]` (attribute), `::before` / `::after` (need `content: ""`). Specificity: id beats class beats tag; later rules win ties. Avoid `!important`.

## Flexbox
```css
.row { display: flex; gap: 12px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
.col { display: flex; flex-direction: column; }
.grow { flex: 1; }          /* take the free space */
.center { display: flex; align-items: center; justify-content: center; min-height: 100vh; }
```
`justify-content` works along the main axis (row: horizontal), `align-items` across it.

## CSS grid
```css
.grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; }
.layout { display: grid; grid-template-columns: 240px 1fr; grid-template-rows: auto 1fr auto; min-height: 100vh; }
.wide { grid-column: 1 / -1; }   /* span all columns */
```

## Position and z-index
`position: relative` keeps the element in the flow and makes it the anchor for absolute children. `position: absolute; top: 0; right: 0;` places it inside the nearest positioned parent. `position: fixed` sticks to the window; `position: sticky; top: 0` sticks while scrolling its parent. `z-index` only works on positioned elements; higher is on top.

## Responsive design and media queries
```css
img { max-width: 100%; height: auto; }
.container { width: min(960px, 100% - 32px); margin-inline: auto; }
@media (max-width: 600px) { .grid { grid-template-columns: 1fr; } }
@media (prefers-color-scheme: dark) { body { background: #111; color: #eee; } }
```
Needs `<meta name="viewport" content="width=device-width, initial-scale=1">`. Units: `rem` (root font size), `%`, `vw`/`vh` (window), `clamp(1rem, 2vw, 2rem)`.

## CSS variables
```css
:root { --accent: #2563eb; --gap: 12px; }
.btn { background: var(--accent); padding: var(--gap); }
.dark { --accent: #60a5fa; }  /* override inside a part of the page */
```
Change from JS: `document.documentElement.style.setProperty("--accent", "red")`.

## Transitions and animations
```css
.btn { transition: transform 0.2s ease, background-color 0.2s; }
.btn:hover { transform: scale(1.05); }
@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
.loader { animation: spin 1s linear infinite; }
@keyframes fade-in { from { opacity: 0; } to { opacity: 1; } }
```
Animate `transform` and `opacity` for smooth motion. Respect `@media (prefers-reduced-motion: reduce)`.

## Common CSS fixes
- Sizes include padding and border: `*, *::before, *::after { box-sizing: border-box; }`
- Center a block: `margin: 0 auto` with a width; center anything: flex or grid with `place-items: center`.
- Body has a default margin: `body { margin: 0; }`
- Text overflow: `overflow: hidden; text-overflow: ellipsis; white-space: nowrap;`
- An element doesn't show: check `display`, size (0 height), `color` same as background, z-index, `hidden` attribute.
- Fonts: `font-family: system-ui, -apple-system, "Segoe UI", sans-serif;`
