(() => {
  const STORAGE_KEY = "km_bc_scan_collection";
  const $ = (id) => document.getElementById(id);

  let collection = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
  let useSkuAsDefault = false;
  let scanner = null;
  let lastErrorCode = "";
  let lastErrorAt = 0;
  let isBusy = false;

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

  function renderBarcodeInto(el, code, big = false) {
    if (!el || !code) return;
    const fmtSelect = $("bc-format-select");
    let fmt = fmtSelect ? fmtSelect.value : "CODE128";
    if (fmt === "EAN13" && !/^\d{12,13}$/.test(code)) {
      fmt = "CODE128";
    }
    try {
      JsBarcode(el, code, {
        format: fmt,
        background: "#FFFFFF",
        lineColor: "#000000",
        width: big ? 2.6 : 1.9,
        height: big ? 110 : 68,
        margin: 10,
        displayValue: true,
        fontSize: big ? 18 : 13,
      });
    } catch (_) {
      JsBarcode(el, code, {
        format: "CODE128",
        background: "#FFFFFF",
        lineColor: "#000000",
        width: big ? 2.6 : 1.9,
        height: big ? 110 : 68,
        margin: 10,
        displayValue: true,
        fontSize: big ? 18 : 13,
      });
    }
  }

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

        <div class="bg-white rounded-xl border border-beige p-3 flex flex-col items-center justify-center text-center">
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

      renderBarcodeInto(card.querySelector(".col-svg"), item.activeCode, false);

      card.querySelector(".col-variant").addEventListener("change", (e) => {
        item.activeCode = e.target.value;
        saveCollection();
        renderBarcodeInto(card.querySelector(".col-svg"), item.activeCode, false);
      });

      card.querySelector(".col-fs").addEventListener("click", () => {
        $("fs-desc").textContent = showDesc ? item.desc : "";
        $("fs-price").textContent = showPrice ? formatRupiah(item.price) : "";
        $("fullscreen-modal").classList.remove("hidden");
        renderBarcodeInto($("fs-barcode-svg"), item.activeCode, true);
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
  }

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

      // Langsung tutup kamera & tampilkan hasil tanpa tekan tombol manual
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
    // Sembunyikan tombol manual "Selesai & Tampilkan Barcode" agar modal lebih ringkas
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
