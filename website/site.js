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
    { title: "Trip packing list", model: "New Horizon · Medium", q: "Make me a packing list for 3 days of skiing.", a: "Here's a light list:\n• Base layers ×3, ski socks ×3\n• Jacket, pants, gloves, goggles\n• Sunscreen and lip balm\n• Charger and a small snack bag" },
    { title: "Email to landlord", model: "New Horizon Plus · Medium", q: "Rewrite this to sound polite: \"the heater is broken again, fix it\"", a: "Hi Sam,\n\nThe heater has stopped working again. Could you have someone take a look this week? Thank you!" },
    { title: "Lease summary", model: "New Horizon Pro · High", q: "Summarize lease.pdf in three bullet points.", a: "• 12-month term, then month to month\n• Rent due on the 1st, 5-day grace period\n• 60 days' notice before moving out" }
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
  // visitor's own system (never on phones or computers the app can't run on) and show the
  // version and sizes. The links in the HTML are the fallback.
  var files = { windows: "LegendAI-Windows-Setup.exe", mac: "LegendAI-Mac-AppleSilicon.dmg", linux: "LegendAI-Linux.AppImage" };
  var repo = "https://api.github.com/repos/SkiSmartLens/legendAI/releases";
  var nav = window.navigator, uad = nav.userAgentData || null;
  var ua = nav.userAgent || "", plat = (uad && uad.platform) || nav.platform || "";
  // Phones and tablets first: an iPhone or iPad says "Mac OS X" and Android says "Linux".
  var phone = (uad && uad.mobile) || /iPhone|iPad|iPod|Android|Mobile/i.test(ua) ||
    (/Mac/i.test(plat) && nav.maxTouchPoints > 1); // an iPad asking for the desktop site
  var mine = phone ? null : /win/i.test(plat) || /Windows/i.test(ua) ? "windows" : /mac/i.test(plat) || /Macintosh/i.test(ua) ? "mac" :
    /linux|x11/i.test(plat + " " + ua) && !/android|cros/i.test(ua) ? "linux" : null;
  var note = $("dl-note");
  function say(text) { if (note) { note.textContent = text; note.hidden = !text; } }
  // The visitor's own system goes first, marked "For this computer", with the others under
  // "Other systems". Its first-time help (the "warns you" steps) opens by itself.
  var others = $("dl-others");
  function mark() {
    var picked = null;
    document.querySelectorAll(".dl-btn").forEach(function (b) {
      var me = b.dataset.os === mine && !b.classList.contains("soon");
      b.classList.toggle("primary", me);
      var tag = b.querySelector(".dl-mine");
      if (me && !tag) {
        tag = document.createElement("em"); tag.className = "dl-mine"; tag.textContent = "For this computer";
        b.querySelector("span").appendChild(tag);
      } else if (!me && tag) tag.remove();
      if (me) { b.parentNode.prepend(b); picked = b; }
    });
    if (others) {
      others.hidden = !picked;
      if (picked) picked.after(others);
    }
    document.querySelectorAll(".install-help details[data-help]").forEach(function (d) {
      var auto = d.dataset.help === mine;
      if (auto) { d.open = true; d.dataset.auto = "1"; } else if (d.dataset.auto) { d.open = false; delete d.dataset.auto; }
    });
  }
  if (phone) say("New Horizon is an app for Windows, Mac and Linux computers. Open this page on your computer to download it. You can try the chat above on this device.");
  mark();

  /** "arm", "x86" or "" (unknown). Chrome and Edge say it; Safari and Firefox only through the graphics chip's name. */
  function chipKind() {
    var gpu = "";
    try {
      var gl = document.createElement("canvas").getContext("webgl");
      var ext = gl && gl.getExtension("WEBGL_debug_renderer_info");
      gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || "") : "";
    } catch (e) { gpu = ""; }
    if (/Apple (M\d|GPU)/i.test(gpu)) return Promise.resolve("arm");
    var fromGpu = /Intel|AMD|Radeon|NVIDIA|GeForce/i.test(gpu) ? "x86" : "";
    if (!uad || !uad.getHighEntropyValues) return Promise.resolve(fromGpu);
    return uad.getHighEntropyValues(["architecture"]).then(function (v) {
      return /arm/i.test(v.architecture || "") ? "arm" : /x86/i.test(v.architecture || "") ? "x86" : fromGpu;
    }, function () { return fromGpu; });
  }
  if (mine) chipKind().then(function (chip) {
    if (mine === "mac" && chip === "x86") {
      mine = null; // don't push the Apple-chip download on an Intel Mac
      say("This Mac seems to have an Intel processor. New Horizon needs a Mac with an Apple chip (M1 or newer) for now, so it won't open on this one. If this Mac does have an Apple chip, the Mac download is the right one.");
    } else if (mine === "windows" && chip === "arm") {
      say("This PC seems to have an Arm processor. The Windows download is made for Intel and AMD processors, so on this PC it may run slowly or not at all.");
    } else if (mine === "linux" && chip === "arm") {
      mine = null;
      say("This computer seems to have an Arm processor. The Linux download is made for 64-bit Intel and AMD processors only.");
    }
    mark();
  });

  function getJSON(url) { return fetch(url).then(function (r) { return r.ok ? r.json() : null; }); }
  function versionOf(asset, release) {
    var m = (asset.label && /v\d+\.\d+\.\d+/.exec(asset.label)) || (release && /^v\d+\.\d+\.\d+$/.test(release.tag_name) && [release.tag_name]);
    return m ? m[0] : "";
  }
  // The permanent "downloads" release first (asked for by name: it is the oldest release, so a
  // list of the newest ones soon leaves it out), then the newest versions.
  // Installer sizes: small ones (0.5.7 and newer, the model downloads in the app) in MB.
  function bytes(n) { return n < 1e9 ? Math.max(1, Math.round(n / 1e6)) + " MB" : (n / 1e9).toFixed(1) + " GB"; }
  Promise.all([getJSON(repo + "/tags/downloads").catch(function () { return null; }), getJSON(repo + "?per_page=10").catch(function () { return null; })])
    .then(function (res) {
      var releases = (res[0] ? [res[0]] : []).concat((res[1] || []).filter(function (r) { return r.tag_name !== "downloads" && !r.draft; }));
      var found = {}, systems = [], versions = [];
      Object.keys(files).forEach(function (os) {
        for (var i = 0; i < releases.length; i++) {
          var a = (releases[i].assets || []).find(function (x) { return x.name === files[os] && x.state === "uploaded"; });
          if (a) { found[os] = { asset: a, version: versionOf(a, releases[i]) }; break; }
        }
      });
      document.querySelectorAll(".dl-btn").forEach(function (b) {
        var f = found[b.dataset.os];
        if (!f) return;
        b.href = f.asset.browser_download_url;
        b.classList.remove("soon"); b.removeAttribute("aria-disabled");
        var small = b.querySelector("small");
        var label = { windows: "Windows 10 or 11", mac: "M1 or newer", linux: ".AppImage · x86-64" }[b.dataset.os];
        small.textContent = label + " · " + bytes(f.asset.size) + (f.version ? " · " + f.version : "");
        if (f.version && versions.indexOf(f.version) < 0) versions.push(f.version);
      });
      ["windows", "mac", "linux"].forEach(function (os) { if (found[os]) systems.push({ windows: "Windows", mac: "Mac", linux: "Linux" }[os]); });
      if (systems.length) $("hero-systems").textContent = systems.join(", ").replace(/, ([^,]*)$/, " and $1");
      if (versions.length === 1 && $("dl-ver")) $("dl-ver").textContent = "Version " + versions[0].slice(1) + " · works offline after the first start";
      mark();
    })
    .catch(function () {});
})();
