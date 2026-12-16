/* Nieve sutil Street Flags: copos de cristal en canvas liviano, sin librerías ni imágenes.
   Parte tras cargar la página y se apaga sola en equipos lentos o con "reducir movimiento". */
(function () {
  try {
    var d = document, w = window, n = navigator, c = n.connection || {};
    if (w.SF_SNOW === false) return;
    if (w.matchMedia && w.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (c.saveData || /(^|-)2g$/.test(c.effectiveType || "")) return;
    var low = (n.deviceMemory && n.deviceMemory <= 2) || (n.hardwareConcurrency && n.hardwareConcurrency <= 2);
    var cv, g, W, H, dpr, flakes = [], sprites = [], raf = 0, last = 0, rt = 0;

    /* Dibuja un copo de 6 puntas una sola vez; después solo se copia (barato). */
    function sprite(kind) {
      var S = 64, o = d.createElement("canvas"); o.width = o.height = S;
      var k = o.getContext("2d"), m = S / 2;
      k.translate(m, m); k.strokeStyle = "#fff"; k.lineCap = "round";
      k.shadowColor = "rgba(40,150,215,.75)"; k.shadowBlur = 4;
      k.lineWidth = kind ? 5.2 : 4.8;
      for (var i = 0; i < 6; i++) {
        k.save(); k.rotate(i * Math.PI / 3);
        k.beginPath(); k.moveTo(0, 0); k.lineTo(0, -(m - 6)); k.stroke();
        k.lineWidth = kind ? 3.8 : 3.6;
        var y = kind ? [-0.52, -0.78] : [-0.6], b = kind ? 0.2 : 0.26;
        for (var j = 0; j < y.length; j++) {
          var yy = y[j] * (m - 6);
          k.beginPath(); k.moveTo(0, yy); k.lineTo(-(m - 6) * b, yy - (m - 6) * b * 0.9);
          k.moveTo(0, yy); k.lineTo((m - 6) * b, yy - (m - 6) * b * 0.9); k.stroke();
        }
        k.restore(); k.lineWidth = kind ? 5.2 : 4.8;
      }
      k.beginPath(); k.arc(0, 0, 5, 0, 6.2832); k.fillStyle = "#fff"; k.fill();
      return o;
    }
    function size() {
      dpr = low ? 1 : Math.min(w.devicePixelRatio || 1, 1.5);
      W = w.innerWidth; H = w.innerHeight;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      var want = Math.max(7, Math.min(24, Math.round(W * H / 36000)));
      if (low) want = Math.round(want / 2);
      while (flakes.length < want) flakes.push(mk(true));
      flakes.length = want;
    }
    function mk(anywhere) {
      var big = Math.random(), sz = 16 + big * big * 16;   /* 12 a 26 px: casi todos medianos, pocos grandes */
      return { x: Math.random() * W, y: anywhere ? Math.random() * H : -20, z: sz,
               v: 16 + sz * 2.2 + Math.random() * 10, s: 8 + Math.random() * 14,
               p: Math.random() * 6.28, r: Math.random() * 6.28, w: (Math.random() - 0.5) * 0.9,
               a: 0.62 + Math.min(sz, 24) * 0.012, t: Math.random() < 0.5 ? 1 : 0 };
    }
    function tick(t) {
      raf = w.requestAnimationFrame(tick);
      if (t - last < 33) return;                          /* ~30 fps: suficiente y liviano */
      var dt = Math.min((t - last) / 1000, 0.1); last = t;
      g.clearRect(0, 0, W, H);
      for (var i = 0; i < flakes.length; i++) {
        var f = flakes[i];
        f.y += f.v * dt; f.p += dt * 0.8; f.r += f.w * dt;
        if (f.y > H + 20) { flakes[i] = f = mk(false); f.x = Math.random() * W; continue; }
        g.save(); g.globalAlpha = f.a;
        g.translate(f.x + Math.sin(f.p) * f.s, f.y); g.rotate(f.r);
        g.drawImage(sprites[f.t], -f.z / 2, -f.z / 2, f.z, f.z);
        g.restore();
      }
    }
    function run() { if (!raf && !d.hidden && !off) { last = 0; raf = w.requestAnimationFrame(tick); } }
    function stop() { if (raf) { w.cancelAnimationFrame(raf); raf = 0; } }

    var KEY = "sf_snow_off", off = false, sw = null;
    try { off = w.localStorage.getItem(KEY) === "1"; } catch (e) {}
    function save() { try { off ? w.localStorage.setItem(KEY, "1") : w.localStorage.removeItem(KEY); } catch (e) {} }
    function apply() {
      if (!cv) return;
      if (off) { stop(); cv.style.display = "none"; } else { cv.style.display = ""; run(); }
      if (sw) sw.setAttribute("aria-checked", off ? "false" : "true");
    }
    /* Interruptor chico para el cliente: abajo a la izquierda, recuerda su elección. */
    function mkSwitch() {
      var st = d.createElement("style");
      st.textContent = ".mf-snow-sw{position:fixed;left:12px;bottom:calc(14px + env(safe-area-inset-bottom,0px));z-index:2147483001;display:flex;align-items:center;gap:7px;height:30px;padding:0 11px 0 4px;border-radius:999px;border:1px solid rgba(255,255,255,.2);background:rgba(16,16,16,.72);color:#fff;font:600 12px/1 system-ui,-apple-system,Segoe UI,sans-serif;cursor:pointer;-webkit-tap-highlight-color:transparent}"
        + ".mf-snow-sw i{width:22px;height:22px;border-radius:50%;background:#8d8d8d;transition:background .2s}"
        + ".mf-snow-sw[aria-checked=true] i{background:#fff}"
        + ".mf-snow-sw:focus-visible{outline:2px solid #fff;outline-offset:2px}";
      d.head.appendChild(st);
      sw = d.createElement("button"); sw.type = "button"; sw.className = "mf-snow-sw"; sw.setAttribute("role", "switch");
      sw.setAttribute("aria-label", "Nieve"); sw.innerHTML = "<i></i>Nieve";
      sw.addEventListener("click", function () { off = !off; save(); apply(); });
      d.body.appendChild(sw);
    }
    function start() {
      if (w.SF_SNOW === false || cv) return;
      cv = d.createElement("canvas");
      cv.setAttribute("aria-hidden", "true");
      cv.style.cssText = "position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:2147483000;opacity:0;transition:opacity 1.2s ease";
      g = cv.getContext("2d"); if (!g) return;
      sprites = [sprite(0), sprite(1)];
      d.body.appendChild(cv); size();
      w.addEventListener("resize", function () { w.clearTimeout(rt); rt = w.setTimeout(size, 200); });
      d.addEventListener("visibilitychange", function () { d.hidden ? stop() : run(); });
      apply(); w.requestAnimationFrame(function () { cv.style.opacity = "1"; });
    }
    w.sfSnowStop = function () { stop(); if (cv && cv.parentNode) cv.parentNode.removeChild(cv); if (sw && sw.parentNode) sw.parentNode.removeChild(sw); cv = null; sw = null; };
    /* arranca apenas hay página, sin esperar a que terminen de cargar todas las imágenes */
    function go() { w.setTimeout(start, 60); }
    d.readyState === "loading" ? d.addEventListener("DOMContentLoaded", go) : go();
  } catch (e) {}
})();
