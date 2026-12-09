/*
 * d'AlRing shared top menu (the one site name for all d'Alba tools).
 *
 * Add this one line to any d'Alba tool and the same menu appears at the top:
 *   <script src="https://dalring.vercel.app/nav.js" defer></script>  (the older dalba-hub.vercel.app address still works)
 *
 * To add, rename or re-point a menu item, edit TOOLS below. Every site picks
 * up the change on its next page load.
 */
(function () {
  if (window.__dalbaNav || window.top !== window.self) return;
  window.__dalbaNav = true;

  var BAR = 40; // menu height in px
  var HUB = "https://dalring.vercel.app/";
  var TOOLS = [
    { ko: "계약 관리", en: "Contracts", url: "https://dalba-creator-contracts.vercel.app/", host: "dalba-creator-contracts.vercel.app", alt: "dalba-contracts.vercel.app", not: "/uploads" },
    { ko: "Marketing Cost", en: "Marketing Cost", url: "https://dalba-creator-contracts.vercel.app/uploads", host: "dalba-creator-contracts.vercel.app", alt: "dalba-contracts.vercel.app", path: "/uploads" },
    { ko: "콘텐츠 분석기", en: "Content analyzer", url: "https://dalba-content-analyzer.vercel.app/", host: "dalba-content-analyzer.vercel.app" },
    { ko: "매출 분석기", en: "Sales analyzer", url: "https://project-zizml.vercel.app/why.html", host: "project-zizml.vercel.app" },
    { ko: "메일 아웃리치", en: "Email outreach", url: "https://dalba-outreach.vercel.app/index.html", host: "dalba-outreach.vercel.app" },
    { ko: "PM 트래커", en: "PM tracker", url: "https://price-scraper-3bee.vercel.app/", host: "price-scraper-3bee.vercel.app" },
    { ko: "콘텐츠 데이터 - dalruva", en: "Content data - dalruva", url: "https://dalba-tiktok-dashboard.vercel.app/review", host: "dalba-tiktok-dashboard.vercel.app" },
    { ko: "물류 지도", en: "Logistics map", url: "https://dalba-fbt-map.vercel.app/", host: "dalba-fbt-map.vercel.app" },
  ];

  function lang() {
    var m = document.cookie.match(/(?:^|; )dalba_lang=(\w+)/);
    if (m) return m[1] === "en" ? "en" : "ko";
    return (document.documentElement.lang || "").slice(0, 2) === "en" && !/[가-힣]/.test(document.title) ? "en" : "ko";
  }

  // A tool can share its site with another menu item: "path" claims one section, "not" gives it up.
  function on(t) {
    var p = location.pathname;
    if (location.hostname !== t.host && location.hostname !== t.alt) return false;
    if (t.path) return p.indexOf(t.path) === 0;
    return !(t.not && p.indexOf(t.not) === 0);
  }

  function build() {
    if (document.getElementById("dalba-nav")) return;
    var l = lang();
    var host = document.createElement("div");
    host.id = "dalba-nav";
    // Shadow DOM keeps each site's own styles from leaking into the menu, and the reverse.
    var root = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;
    var css =
      // Stays at the top while the page scrolls, above the site's own layers.
      ":host{all:initial;display:block;position:sticky;top:0;z-index:2147483000}" +
      ".bar{display:flex;align-items:center;gap:6px;background:#141414;color:#fff;padding:0 14px;height:40px;overflow-x:auto;white-space:nowrap;" +
      "font:600 13px/1 system-ui,-apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;-webkit-font-smoothing:antialiased;scrollbar-width:none}" +
      ".bar::-webkit-scrollbar{display:none}" +
      "a{color:#cfcdc4;text-decoration:none;padding:7px 12px;border-radius:999px;flex:none}" +
      "a:hover{color:#fff;background:rgba(255,255,255,.1)}" +
      "a.on{background:#f2c029;color:#141414}" +
      "a.home{color:#fff;font:500 19px/1 Georgia,'Times New Roman',serif;letter-spacing:-.01em;padding-left:4px;margin-right:6px}" +
      "a.home:hover{background:none;color:#f2c029}";
    var html = '<a class="home" href="' + HUB + '">d\'AlRing</a>';
    for (var i = 0; i < TOOLS.length; i++) {
      var t = TOOLS[i];
      html += '<a href="' + t.url + '"' + (on(t) ? ' class="on" aria-current="page"' : "") + ">" + (l === "en" ? t.en : t.ko) + "</a>";
    }
    root.innerHTML = "<style>" + css + '</style><nav class="bar" aria-label="d\'AlRing">' + html + "</nav>";
    document.body.insertBefore(host, document.body.firstChild);
    shift();
    window.addEventListener("load", shift);
    setTimeout(shift, 1500);
  }

  // A site's own header that sticks to the top of the window would hide under the menu; move it just below.
  function shift() {
    var all = document.body.getElementsByTagName("*");
    if (all.length > 6000) return;
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.id === "dalba-nav" || el.getAttribute("data-dalba-shift")) continue;
      var cs = getComputedStyle(el);
      if ((cs.position !== "sticky" && cs.position !== "fixed") || cs.top !== "0px") continue;
      if (el.offsetHeight > window.innerHeight / 2) continue; // full-screen layers and side panels stay put
      if (cs.position === "sticky" && scrollsInside(el)) continue;
      el.setAttribute("data-dalba-shift", "1");
      el.style.top = BAR + "px";
    }
  }
  function scrollsInside(el) {
    for (var p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      if (/auto|scroll|hidden/.test(getComputedStyle(p).overflowY)) return true;
    }
    return false;
  }

  if (document.body) build();
  else document.addEventListener("DOMContentLoaded", build);
})();
