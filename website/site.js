// New Horizon website: motion, the hero's app preview and the download buttons.
(function () {
  "use strict";
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var $ = function (id) { return document.getElementById(id); };

  // ---------- header ----------
  var header = $("header");
  function onScroll() { header.classList.toggle("scrolled", window.scrollY > 12); }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();
  var menuBtn = $("menu-btn"), nav = $("nav");
  menuBtn.addEventListener("click", function () {
    var open = nav.classList.toggle("open");
    menuBtn.setAttribute("aria-expanded", String(open));
  });
  nav.addEventListener("click", function (e) {
    if (e.target.tagName === "A") { nav.classList.remove("open"); menuBtn.setAttribute("aria-expanded", "false"); }
  });

  // ---------- reveal on scroll + count-up ----------
  function countUp(el) {
    var target = parseFloat(el.dataset.count), dec = (el.dataset.count.split(".")[1] || "").length;
    if (reduce || target === 0) { el.textContent = el.dataset.count; return; }
    var start = null, dur = 1400;
    function step(t) {
      if (start === null) start = t;
      var p = Math.min(1, (t - start) / dur), e = 1 - Math.pow(1 - p, 3);
      el.textContent = (target * e).toFixed(dec);
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        en.target.classList.add("in");
        en.target.querySelectorAll("[data-count]").forEach(countUp);
        io.unobserve(en.target);
      });
    }, { threshold: 0.15, rootMargin: "0px 0px -40px 0px" });
    document.querySelectorAll(".reveal, .stats").forEach(function (el) { io.observe(el); });
  } else {
    document.querySelectorAll(".reveal").forEach(function (el) { el.classList.add("in"); });
    document.querySelectorAll("[data-count]").forEach(function (el) { el.textContent = el.dataset.count; });
  }

  // ---------- spotlight on feature cards, tilt on model cards and the hero window ----------
  var fine = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  if (fine && !reduce) {
    document.querySelectorAll(".card").forEach(function (c) {
      c.addEventListener("pointermove", function (e) {
        var r = c.getBoundingClientRect();
        c.style.setProperty("--mx", (e.clientX - r.left) + "px");
        c.style.setProperty("--my", (e.clientY - r.top) + "px");
      });
    });
    function tilt(el, amount) {
      el.addEventListener("pointermove", function (e) {
        var r = el.getBoundingClientRect();
        var x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
        el.style.transform = "perspective(1000px) rotateY(" + (x * amount) + "deg) rotateX(" + (-y * amount) + "deg)";
      });
      el.addEventListener("pointerleave", function () { el.style.transform = ""; });
    }
    document.querySelectorAll(".tilt").forEach(function (el) { tilt(el, 8); });
    tilt($("hero-window"), 5);
  }

  // ---------- starfield ----------
  var canvas = $("stars");
  var ctx = canvas && canvas.getContext ? canvas.getContext("2d") : null;
  if (ctx) {
    var stars = [], w = 0, h = 0, dpr = 1, mx = 0, my = 0, visible = true, raf = 0;
    function size() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = w * dpr; canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var n = Math.round(Math.min(220, (w * h) / 6500));
      stars = [];
      for (var i = 0; i < n; i++) {
        stars.push({ x: Math.random() * w, y: Math.random() * h * 0.8, r: Math.random() * 1.3 + 0.2, a: Math.random() * 0.6 + 0.2, s: Math.random() * 0.02 + 0.004, p: Math.random() * 6.28, z: Math.random() * 0.8 + 0.2 });
      }
    }
    var shooting = null;
    function draw(t) {
      ctx.clearRect(0, 0, w, h);
      for (var i = 0; i < stars.length; i++) {
        var s = stars[i], tw = reduce ? 1 : 0.6 + 0.4 * Math.sin(t * s.s * 0.06 + s.p);
        var fade = 1 - s.y / (h * 0.85);
        ctx.globalAlpha = Math.max(0, s.a * tw * fade);
        ctx.fillStyle = "#DBEAFE";
        ctx.beginPath();
        ctx.arc(s.x + mx * s.z * 14, s.y + my * s.z * 10, s.r, 0, 6.283);
        ctx.fill();
      }
      if (!reduce) {
        if (!shooting && Math.random() < 0.004) shooting = { x: Math.random() * w * 0.7 + w * 0.2, y: Math.random() * h * 0.3, l: 0 };
        if (shooting) {
          shooting.l += 1;
          var len = 90, px = shooting.x - shooting.l * 7, py = shooting.y + shooting.l * 3.2;
          var g = ctx.createLinearGradient(px, py, px + len, py - len * 0.45);
          g.addColorStop(0, "rgba(219,234,254,.9)"); g.addColorStop(1, "rgba(219,234,254,0)");
          ctx.globalAlpha = Math.max(0, 1 - shooting.l / 45);
          ctx.strokeStyle = g; ctx.lineWidth = 1.4;
          ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + len, py - len * 0.45); ctx.stroke();
          if (shooting.l > 45) shooting = null;
        }
      }
      ctx.globalAlpha = 1;
    }
    function loop(t) {
      draw(t);
      if (!reduce && visible && !document.hidden) raf = requestAnimationFrame(loop); else raf = 0;
    }
    function kick() { if (!raf && !reduce) raf = requestAnimationFrame(loop); }
    size(); draw(0); kick();
    var resizeTimer;
    window.addEventListener("resize", function () { clearTimeout(resizeTimer); resizeTimer = setTimeout(function () { size(); draw(0); }, 150); });
    if (fine && !reduce) window.addEventListener("pointermove", function (e) { mx = e.clientX / window.innerWidth - 0.5; my = e.clientY / window.innerHeight - 0.5; }, { passive: true });
    if ("IntersectionObserver" in window) new IntersectionObserver(function (en) { visible = en[0].isIntersecting; kick(); }).observe(canvas);
    document.addEventListener("visibilitychange", kick);
  }

  // ---------- the hero's app preview: a looping, typed conversation ----------
  var script = [
    { title: "Trip packing list", model: "New Horizon · Balanced", q: "Make me a packing list for 3 days of skiing.", a: "Here's a light list:\n• Base layers ×3, ski socks ×3\n• Jacket, pants, gloves, goggles\n• Sunscreen and lip balm\n• Charger and a small snack bag" },
    { title: "Email to landlord", model: "New Horizon Plus · Balanced", q: "Rewrite this to sound polite: \"the heater is broken again, fix it\"", a: "Hi Sam,\n\nThe heater has stopped working again. Could you have someone take a look this week? Thank you!" },
    { title: "Lease summary", model: "New Horizon Pro · Thorough", q: "Summarize lease.pdf in three bullet points.", a: "• 12-month term, then month to month\n• Rent due on the 1st, 5-day grace period\n• 60 days' notice before moving out" }
  ];
  var msgs = $("mock-msgs"), titleEl = $("mock-title"), modelEl = $("mock-model");
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function bubble(cls, who) {
    var b = document.createElement("div");
    b.className = "bubble " + cls;
    if (who) { var w = document.createElement("span"); w.className = "who"; w.textContent = who; b.appendChild(w); }
    var t = document.createElement("span"); b.appendChild(t);
    msgs.appendChild(b);
    while (msgs.children.length > 4) msgs.removeChild(msgs.firstChild);
    return t;
  }
  async function play() {
    var i = 0;
    for (;;) {
      var s = script[i % script.length]; i++;
      if (i > 1) { msgs.style.transition = "opacity .5s"; msgs.style.opacity = "0"; await wait(500); msgs.innerHTML = ""; msgs.style.opacity = "1"; }
      titleEl.textContent = s.title; modelEl.textContent = s.model;
      bubble("me").textContent = s.q;
      await wait(reduce ? 200 : 700);
      var t = bubble("ai", "New Horizon");
      var caret = document.createElement("i"); caret.className = "caret"; t.parentNode.appendChild(caret);
      await wait(reduce ? 100 : 650);
      if (reduce) t.textContent = s.a;
      else {
        var words = s.a.split(/(\s+)/);
        for (var k = 0; k < words.length; k++) { t.textContent += words[k]; if (words[k].trim()) await wait(45 + Math.random() * 55); }
      }
      caret.remove();
      await wait(reduce ? 6000 : 3800);
    }
  }
  if (msgs) play();

  // ---------- download buttons ----------
  // Point each button at the newest release that actually has that file, highlight the
  // visitor's own system and show sizes. The links in the HTML are the fallback.
  var files = { windows: "LegendAI-Windows-Setup.exe", mac: "LegendAI-Mac-AppleSilicon.dmg", linux: "LegendAI-Linux.AppImage" };
  var ua = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.userAgent || "";
  var mine = /win/i.test(ua) ? "windows" : /mac/i.test(ua) ? "mac" : /linux|x11/i.test(ua) && !/android/i.test(ua) ? "linux" : null;
  function mark() {
    document.querySelectorAll(".dl-btn").forEach(function (b) {
      if (b.dataset.os === mine && !b.classList.contains("soon")) { b.classList.add("primary"); b.parentNode.prepend(b); }
    });
  }
  mark();
  fetch("https://api.github.com/repos/SkiSmartLens/legendAI/releases?per_page=15")
    .then(function (r) { return r.ok ? r.json() : []; })
    .then(function (releases) {
      // Prefer the permanent "downloads" release, then the newest versions.
      releases.sort(function (a, b) { return (b.tag_name === "downloads") - (a.tag_name === "downloads"); });
      var found = {}, systems = [];
      Object.keys(files).forEach(function (os) {
        for (var i = 0; i < releases.length; i++) {
          var a = (releases[i].assets || []).find(function (x) { return x.name === files[os] && x.state === "uploaded"; });
          if (a) { found[os] = a; break; }
        }
      });
      document.querySelectorAll(".dl-btn").forEach(function (b) {
        var a = found[b.dataset.os];
        if (!a) return;
        b.href = a.browser_download_url;
        b.classList.remove("soon"); b.removeAttribute("aria-disabled");
        var small = b.querySelector("small");
        var label = { windows: "Windows 10 or 11", mac: "M1 or newer", linux: ".AppImage" }[b.dataset.os];
        var ver = (a.label && /v\d+\.\d+\.\d+/.exec(a.label)) || null;
        small.textContent = label + " · " + (a.size / 1e9).toFixed(1) + " GB" + (ver ? " · " + ver[0] : "");
      });
      ["windows", "mac", "linux"].forEach(function (os) { if (found[os]) systems.push({ windows: "Windows", mac: "Mac", linux: "Linux" }[os]); });
      if (systems.length) $("hero-systems").textContent = systems.join(", ").replace(/, ([^,]*)$/, " and $1");
      mark();
    })
    .catch(function () {});
})();
