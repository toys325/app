(() => {
  const STORAGE_KEY = "km_bc_scan_collection";
  const $ = (id) => document.getElementById(id);

  let collection = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
  let useSkuAsDefault = false;
  let scanner = null;
  let lastErrorCode = "";
  let lastErrorAt = 0;
  let isBusy = false;

  // State khusus panel slide barcode
  let viewerIndex = 0;
  let viewerOpen = false;

  function esc(str) {
    return String(str || "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[c]));
  }

  function formatRupiah(num) {
    return "Rp" + (Number(num) || 0).toLocaleString("id-ID");
  }

  function showToast(msg) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add("hidden"), 2600);
  }

  function playBeep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = 1480;
      gain.gain.value = 0.15;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.08);
      if (navigator.vibrate) navigator.vibrate(65);
    } catch (_) {}
  }

  function saveCollection() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(collection));
  }

  function renderBarcodeInto(el, code, sizeMode = "card") {
    if (!el || !code) return;
    const fmtSelect = $("bc-format-select");
    let fmt = fmtSelect ? fmtSelect.value : "CODE128";
    if (fmt === "EAN13" && !/^\d{12,13}$/.test(code)) {
      fmt = "CODE128";
    }

    const optsBySize = {
      card: { width: 1.9, height: 68, margin: 10, fontSize: 13 },
      slide: { width: 2.3, height: 108, margin: 14, fontSize: 16 },
      full: { width: 2.6, height: 110, margin: 12, fontSize: 18 },
    };
    const cfg = optsBySize[sizeMode] || optsBySize.card;

    const draw = (formatName) => {
      JsBarcode(el, code, {
        format: formatName,
        background: "#FFFFFF",
        lineColor: "#000000",
        width: cfg.width,
        height: cfg.height,
        margin: cfg.margin,
        displayValue: true,
        fontSize: cfg.fontSize,
      });
      el.style.maxWidth = "100%";
      el.style.height = "auto";
    };

    try {
      draw(fmt);
    } catch (_) {
      draw("CODE128");
    }
  }

  // ---------- Panel Slide Mandiri (Bukan Fullscreen Penuh) ----------
  function ensureSlideModal() {
    if ($("bc-slide-modal")) return;

    const modal = document.createElement("div");
    modal.id = "bc-slide-modal";
    modal.className =
      "hidden fixed inset-0 z-50 bg-ink/75 backdrop-blur-sm flex items-center justify-center p-4";

    modal.innerHTML = `
      <div id="bc-slide-card" class="card-editorial w-full max-w-md p-5 space-y-4 select-none transition-transform duration-150">
        <!-- Header Urutan & Tutup -->
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <div class="flex items-center gap-2 mb-1">
              <span id="bc-slide-order" class="px-2.5 py-0.5 rounded-full bg-burgundy text-cream text-[11px] font-bold tabular-nums">1 / 1</span>
              <span id="bc-slide-sku" class="text-xs font-semibold text-burgundy tabular-nums truncate"></span>
            </div>
            <p id="bc-slide-title" class="font-display font-bold text-sm text-ink line-clamp-2"></p>
          </div>
          <button type="button" id="btn-close-bc-slide" class="w-8 h-8 rounded-full bg-beige flex items-center justify-center text-ink shrink-0" title="Tutup">
            <i data-lucide="x" class="w-4 h-4"></i>
          </button>
        </div>

        <!-- Area Swipe Barcode Besar -->
        <div id="bc-slide-stage" class="bg-white rounded-2xl border border-beige px-4 py-6 min-h-[225px] flex flex-col items-center justify-center text-center touch-pan-y">
          <p id="bc-slide-desc" class="text-xs font-bold text-black mb-2 line-clamp-2"></p>
          <svg id="bc-slide-svg" class="max-w-full h-auto"></svg>
          <p id="bc-slide-price" class="text-base font-extrabold text-black mt-2 tabular-nums"></p>
        </div>

        <!-- Indikator Titik -->
        <div id="bc-slide-dots" class="flex items-center justify-center gap-1.5 flex-wrap"></div>

        <!-- Navigasi Kiri / Kanan -->
        <div class="flex items-center justify-between gap-2 pt-1">
          <button type="button" id="btn-bc-slide-prev" class="flex-1 py-2.5 px-3 rounded-full bg-ivory border border-beige text-xs font-semibold text-ink hover:border-burgundy transition flex items-center justify-center gap-1">
            <i data-lucide="chevron-left" class="w-4 h-4"></i> Sebelumnya
          </button>
          <button type="button" id="btn-bc-slide-next" class="flex-1 py-2.5 px-3 rounded-full bg-burgundy text-cream text-xs font-semibold hover:bg-muted-red transition flex items-center justify-center gap-1">
            Berikutnya <i data-lucide="chevron-right" class="w-4 h-4"></i>
          </button>
        </div>
        <p class="text-[11px] text-center text-warmgray">Geser kiri atau kanan pada barcode untuk berpindah urutan</p>
      </div>
    `;

    document.body.appendChild(modal);
    if (window.lucide) window.lucide.createIcons();

    // Tutup saat klik area gelap di luar kartu
    modal.addEventListener("click", (e) => {
      if (e.target === modal) closeSlideViewer();
    });
    $("btn-close-bc-slide").addEventListener("click", closeSlideViewer);
    $("btn-bc-slide-prev").addEventListener("click", () => stepSlide(-1));
    $("btn-bc-slide-next").addEventListener("click", () => stepSlide(1));

    // Gestur swipe kiri / kanan dengan sentuhan jari
    const cardEl = $("bc-slide-card");
    const stageEl = $("bc-slide-stage");
    let startX = 0;
    let startY = 0;
    let deltaX = 0;
    let tracking = false;

    stageEl.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length !== 1) return;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        deltaX = 0;
        tracking = true;
        cardEl.style.transition = "none";
      },
      { passive: true }
    );

    stageEl.addEventListener(
      "touchmove",
      (e) => {
        if (!tracking || e.touches.length !== 1) return;
        const dx = e.touches[0].clientX - startX;
        const dy = e.touches[0].clientY - startY;
        if (Math.abs(dx) > Math.abs(dy)) {
          deltaX = dx;
          // Efek geser halus mengikuti jari (maksimal 60px)
          const clamped = Math.max(-60, Math.min(60, dx * 0.45));
          cardEl.style.transform = `translateX(${clamped}px)`;
        }
      },
      { passive: true }
    );

    const finishSwipe = () => {
      if (!tracking) return;
      tracking = false;
      cardEl.style.transition = "transform 160ms ease";
      cardEl.style.transform = "translateX(0px)";

      if (deltaX < -45) {
        stepSlide(1);
      } else if (deltaX > 45) {
        stepSlide(-1);
      }
      deltaX = 0;
    };

    stageEl.addEventListener("touchend", finishSwipe, { passive: true });
    stageEl.addEventListener("touchcancel", finishSwipe, { passive: true });

    // Dukungan tombol panah keyboard (desktop) & Escape
    document.addEventListener("keydown", (e) => {
      if (!viewerOpen) return;
      if (e.key === "ArrowRight") stepSlide(1);
      else if (e.key === "ArrowLeft") stepSlide(-1);
      else if (e.key === "Escape") closeSlideViewer();
    });
  }

  function renderSlideViewer() {
    if (!collection.length) {
      closeSlideViewer();
      return;
    }
    if (viewerIndex < 0) viewerIndex = 0;
    if (viewerIndex >= collection.length) viewerIndex = collection.length - 1;

    const item = collection[viewerIndex];
    const showDesc = $("bc-show-desc") ? $("bc-show-desc").checked : true;
    const showPrice = $("bc-show-price") ? $("bc-show-price").checked : true;

    $("bc-slide-order").textContent = `${viewerIndex + 1} / ${collection.length}`;
    $("bc-slide-sku").textContent = `SKU ${item.sku} • ${item.brand}`;
    $("bc-slide-title").textContent = item.desc;
    $("bc-slide-desc").textContent = showDesc ? item.desc : "";
    $("bc-slide-price").textContent = showPrice ? formatRupiah(item.price) : "";

    renderBarcodeInto($("bc-slide-svg"), item.activeCode, "slide");

    // Status tombol Sebelumnya / Berikutnya
    const prevBtn = $("btn-bc-slide-prev");
    const nextBtn = $("btn-bc-slide-next");
    const atStart = viewerIndex === 0;
    const atEnd = viewerIndex === collection.length - 1;

    prevBtn.disabled = atStart;
    prevBtn.classList.toggle("opacity-40", atStart);
    nextBtn.disabled = atEnd;
    nextBtn.classList.toggle("opacity-40", atEnd);

    // Render titik indikator urutan (maksimal 12 titik agar tetap rapi)
    const dotsWrap = $("bc-slide-dots");
    dotsWrap.innerHTML = "";
    if (collection.length > 1 && collection.length <= 12) {
      collection.forEach((_, i) => {
        const dot = document.createElement("button");
        dot.type = "button";
        dot.className = `h-2 rounded-full transition-all ${
          i === viewerIndex ? "w-5 bg-burgundy" : "w-2 bg-beige"
        }`;
        dot.addEventListener("click", () => {
          viewerIndex = i;
          renderSlideViewer();
        });
        dotsWrap.appendChild(dot);
      });
    }
  }

  function openSlideViewer(index) {
    if (!collection.length) return;
    ensureSlideModal();
    viewerIndex = index;
    viewerOpen = true;
    $("bc-slide-modal").classList.remove("hidden");
    document.body.classList.add("overflow-hidden");
    renderSlideViewer();
  }

  function closeSlideViewer() {
    viewerOpen = false;
    $("bc-slide-modal")?.classList.add("hidden");
    document.body.classList.remove("overflow-hidden");
  }

  function stepSlide(dir) {
    if (!collection.length) return;
    const next = viewerIndex + dir;
    if (next < 0 || next >= collection.length) return;
    viewerIndex = next;
    renderSlideViewer();
  }

  // ---------- Render Koleksi Barcode ----------
  function renderCollection() {
    const panel = $("bc-scan-collection");
    const grid = $("bc-col-grid");
    const countEl = $("bc-col-count");
    const modeBtn = $("btn-bc-col-mode");
    if (!panel || !grid) return;

    countEl.textContent = String(collection.length);
    if (modeBtn) {
      modeBtn.textContent = useSkuAsDefault ? "Tampil: Kode SKU" : "Tampil: Barcode Scan";
    }

    if (!collection.length) {
      panel.classList.add("hidden");
      grid.innerHTML = "";
      if (viewerOpen) closeSlideViewer();
      return;
    }

    panel.classList.remove("hidden");
    const showDesc = $("bc-show-desc") ? $("bc-show-desc").checked : true;
    const showPrice = $("bc-show-price") ? $("bc-show-price").checked : true;

    grid.innerHTML = "";
    collection.forEach((item, idx) => {
      const card = document.createElement("div");
      card.className = "p-4 rounded-2xl bg-ivory border border-beige flex flex-col justify-between gap-3";

      const variants = item.barcodes && item.barcodes.length ? item.barcodes : [item.sku];
      const optionsHtml = variants
        .map((code) => {
          const label = code === item.sku ? `${esc(code)} (SKU)` : esc(code);
          const selected = code === item.activeCode ? "selected" : "";
          return `<option value="${esc(code)}" ${selected}>${label}</option>`;
        })
        .join("");

      card.innerHTML = `
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="text-[11px] font-semibold text-burgundy tabular-nums">SKU ${esc(item.sku)} • ${esc(item.brand)}</p>
            <p class="font-display font-bold text-xs sm:text-sm text-ink line-clamp-2 mt-0.5">${esc(item.desc)}</p>
          </div>
          <button type="button" class="col-del w-7 h-7 rounded-full bg-cream border border-beige flex items-center justify-center text-warmgray hover:text-burgundy shrink-0" title="Hapus">
            <i data-lucide="x" class="w-3.5 h-3.5"></i>
          </button>
        </div>

        <div class="col-barcode-box bg-white rounded-xl border border-beige p-3 flex flex-col items-center justify-center text-center cursor-pointer active:scale-[0.99] transition" title="Sentuh untuk memperbesar & slide">
          ${showDesc ? `<p class="text-[11px] font-bold text-black mb-1 line-clamp-2">${esc(item.desc)}</p>` : ""}
          <svg class="col-svg max-w-full"></svg>
          ${showPrice ? `<p class="text-xs font-extrabold text-black mt-1 tabular-nums">${formatRupiah(item.price)}</p>` : ""}
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <select class="col-variant flex-1 min-w-[140px] px-3 py-1.5 rounded-full bg-cream border border-beige text-xs font-semibold tabular-nums">
            ${optionsHtml}
          </select>
          <button type="button" class="col-fs px-3 py-1.5 rounded-full bg-cream border border-beige text-xs font-semibold text-ink hover:border-burgundy">
            Penuh
          </button>
          <button type="button" class="col-png px-3 py-1.5 rounded-full bg-cream border border-beige text-xs font-semibold text-ink hover:border-burgundy">
            PNG
          </button>
        </div>
      `;

      renderBarcodeInto(card.querySelector(".col-svg"), item.activeCode, "card");

      // Sentuh gambar barcode -> buka panel slide di urutan kartu ini
      card.querySelector(".col-barcode-box").addEventListener("click", () => {
        openSlideViewer(idx);
      });

      card.querySelector(".col-variant").addEventListener("change", (e) => {
        item.activeCode = e.target.value;
        saveCollection();
        renderBarcodeInto(card.querySelector(".col-svg"), item.activeCode, "card");
        if (viewerOpen && viewerIndex === idx) renderSlideViewer();
      });

      card.querySelector(".col-fs").addEventListener("click", () => {
        $("fs-desc").textContent = showDesc ? item.desc : "";
        $("fs-price").textContent = showPrice ? formatRupiah(item.price) : "";
        $("fullscreen-modal").classList.remove("hidden");
        renderBarcodeInto($("fs-barcode-svg"), item.activeCode, "full");
      });

      card.querySelector(".col-png").addEventListener("click", () => {
        const canvas = document.createElement("canvas");
        JsBarcode(canvas, item.activeCode, {
          format: "CODE128",
          background: "#FFFFFF",
          lineColor: "#000000",
          width: 3,
          height: 110,
          margin: 16,
          displayValue: true,
          fontSize: 18,
        });
        const a = document.createElement("a");
        a.download = `barcode-${item.activeCode}.png`;
        a.href = canvas.toDataURL("image/png");
        a.click();
        showToast(`PNG ${item.activeCode} diunduh.`);
      });

      card.querySelector(".col-del").addEventListener("click", () => {
        collection.splice(idx, 1);
        saveCollection();
        renderCollection();
      });

      grid.appendChild(card);
    });

    if (window.lucide) window.lucide.createIcons();
    if (viewerOpen) renderSlideViewer();
  }

  // ---------- Kamera Scan Mandiri (Auto-Simpan & Auto-Tutup) ----------
  function updateModalCounter(feedbackText, isError = false) {
    const counter = $("bc-scan-counter");
    const fb = $("bc-scan-feedback");
    if (counter) counter.textContent = `${collection.length} SKU terkumpul`;
    if (fb && feedbackText) {
      fb.textContent = feedbackText;
      fb.className = `px-3.5 py-2 rounded-xl border text-xs text-center truncate ${
        isError
          ? "bg-burgundy/10 border-burgundy text-burgundy font-semibold"
          : "bg-ivory border-beige text-ink font-medium"
      }`;
    }
  }

  async function onScanDetected(decodedText) {
    const code = String(decodedText || "").trim();
    const now = Date.now();
    if (!code || isBusy) return;
    if (code === lastErrorCode && now - lastErrorAt < 1800) return;

    isBusy = true;
    try {
      const product = await window.MasterDB.findExactProduct(code);
      if (!product) {
        lastErrorCode = code;
        lastErrorAt = now;
        updateModalCounter(`Tidak ditemukan di master: ${code}`, true);
        isBusy = false;
        return;
      }

      playBeep();
      const barcodes = product.barcodes && product.barcodes.length ? product.barcodes : [product.sku];
      const preferredCode = useSkuAsDefault ? product.sku : (product.matchedCode || code);

      const existingIdx = collection.findIndex((i) => i.sku === product.sku);
      let toastMsg = "";
      if (existingIdx >= 0) {
        const existing = collection.splice(existingIdx, 1)[0];
        existing.scannedCode = product.matchedCode || code;
        existing.activeCode = preferredCode;
        existing.barcodes = barcodes;
        collection.unshift(existing);
        toastMsg = `Diperbarui: ${product.sku}`;
      } else {
        collection.unshift({
          sku: product.sku,
          desc: product.desc,
          price: product.price,
          brand: product.brand,
          scannedCode: product.matchedCode || code,
          activeCode: preferredCode,
          barcodes,
        });
        toastMsg = `Tersimpan: ${product.sku}`;
      }

      saveCollection();
      renderCollection();

      await closeCollectorScanner(true);
      showToast(toastMsg);
    } catch (err) {
      updateModalCounter(`Error membaca data: ${err.message}`, true);
    } finally {
      isBusy = false;
    }
  }

  async function openCollectorScanner() {
    isBusy = false;
    lastErrorCode = "";
    lastErrorAt = 0;

    $("bc-scanner-modal").classList.remove("hidden");
    updateModalCounter("Arahkan kamera ke barcode barang...", false);

    try {
      scanner = new Html5Qrcode("bc-qr-reader", {
        experimentalFeatures: { useBarCodeDetectorIfSupported: true },
      });
      await scanner.start(
        { facingMode: "environment" },
        { fps: 12, qrbox: { width: 260, height: 140 } },
        onScanDetected
      );
    } catch (_) {
      showToast("Gagal membuka kamera. Pastikan izin kamera aktif.");
      await closeCollectorScanner(false);
    }
  }

  async function closeCollectorScanner(scrollToResult = false) {
    if (scanner) {
      try {
        await scanner.stop();
        scanner.clear();
      } catch (_) {}
      scanner = null;
    }
    $("bc-scanner-modal").classList.add("hidden");
    if (scrollToResult && collection.length) {
      $("bc-scan-collection").scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function printAllCollected() {
    if (!collection.length) return showToast("Belum ada SKU di koleksi scan.");
    const sheet = $("print-sheet");
    const grid = $("print-grid");
    const preset = $("print-preset") ? $("print-preset").value : "a4";
    const showDesc = $("bc-show-desc") ? $("bc-show-desc").checked : true;
    const showPrice = $("bc-show-price") ? $("bc-show-price").checked : true;

    sheet.className = preset === "thermal" ? "mode-thermal" : "mode-a4";
    grid.innerHTML = "";

    collection.forEach((item) => {
      const box = document.createElement("div");
      box.className = "print-label";
      box.innerHTML = `
        ${showDesc ? `<div style="font-size:9px;font-weight:700;line-height:1.2;margin-bottom:2px;">${esc(item.desc)}</div>` : ""}
        <svg class="p-col-svg" style="max-width:100%;height:auto;"></svg>
        ${showPrice ? `<div style="font-size:10px;font-weight:800;margin-top:2px;">${formatRupiah(item.price)}</div>` : ""}
      `;
      grid.appendChild(box);
      JsBarcode(box.querySelector(".p-col-svg"), item.activeCode, {
        format: "CODE128",
        background: "#FFFFFF",
        lineColor: "#000000",
        width: preset === "thermal" ? 1.3 : 1.5,
        height: preset === "thermal" ? 36 : 45,
        margin: 4,
        fontSize: 10,
      });
    });

    window.print();
  }

  function init() {
    $("btn-finish-bc-scanner")?.classList.add("hidden");

    $("btn-bc-scan")?.addEventListener("click", openCollectorScanner);
    $("btn-bc-col-scan-more")?.addEventListener("click", openCollectorScanner);
    $("btn-close-bc-scanner")?.addEventListener("click", () => closeCollectorScanner(false));

    $("btn-bc-col-mode")?.addEventListener("click", () => {
      useSkuAsDefault = !useSkuAsDefault;
      collection.forEach((item) => {
        item.activeCode = useSkuAsDefault ? item.sku : (item.scannedCode || item.sku);
      });
      saveCollection();
      renderCollection();
    });

    $("btn-bc-col-print")?.addEventListener("click", printAllCollected);

    $("btn-bc-col-clear")?.addEventListener("click", () => {
      collection = [];
      saveCollection();
      renderCollection();
      showToast("Koleksi scan dibersihkan.");
    });

    $("bc-format-select")?.addEventListener("change", renderCollection);
    $("bc-show-price")?.addEventListener("change", renderCollection);
    $("bc-show-desc")?.addEventListener("change", renderCollection);

    renderCollection();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
