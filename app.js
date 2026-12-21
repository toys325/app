(() => {
  const CFG = window.APP_CONFIG;
  const DB = window.MasterDB;

  let currentProduct = null;
  let activeResTab = navigator.onLine ? "online" : "offline";
  let bcProduct = null;
  let bcActiveCode = "";
  let html5Qr = null;

  let favorites = JSON.parse(localStorage.getItem("km_favorites") || "[]");
  let historyList = JSON.parse(localStorage.getItem("km_history") || "[]");
  let printQueue = JSON.parse(localStorage.getItem("km_print_queue") || "[]");

  const $ = (id) => document.getElementById(id);

  // ---------- Utilitas ----------
  function formatRupiah(num) {
    return "Rp" + (Number(num) || 0).toLocaleString("id-ID");
  }

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add("hidden"), 2800);
  }

  function playBeep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = 1400;
      gain.gain.value = 0.15;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.09);
      if (navigator.vibrate) navigator.vibrate(70);
    } catch (_) {}
  }

  function buildRuparupaUrls(sku, desc) {
    const combined = `${sku} ${desc}`.trim();
    const slug = combined.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const term = encodeURIComponent(combined.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
    return {
      full: `https://www.ruparupa.com/jual/${slug}?itm_source=search&itm_campaign=direct_search&itm_term=${term}&itm_device=mobile&query=${term}&searchMethod=typing&searchMethodLocation=home`,
      skuOnly: `https://www.ruparupa.com/jual/${encodeURIComponent(sku)}`,
    };
  }

  // ---------- Navigasi & Status Jaringan ----------
  function switchView(name) {
    document.querySelectorAll(".view-section").forEach((s) => s.classList.add("hidden"));
    $(`view-${name}`).classList.remove("hidden");

    document.querySelectorAll(".nav-btn").forEach((b) => {
      const active = b.dataset.nav === name;
      b.classList.toggle("bg-burgundy", active);
      b.classList.toggle("text-cream", active);
      b.classList.toggle("text-warmgray", !active);
    });
    document.querySelectorAll(".mob-nav").forEach((b) => {
      const active = b.dataset.nav === name;
      b.classList.toggle("text-burgundy", active);
      b.classList.toggle("text-warmgray", !active);
    });

    if (name === "saved") renderFavorites();
    if (name === "master") refreshMasterStats();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function updateNetworkUI() {
    const online = navigator.onLine;
    $("net-dot").className = `w-2 h-2 rounded-full ${online ? "bg-emerald-600" : "bg-burgundy"}`;
    $("net-text").textContent = online ? "Online" : "Offline";
    $("offline-banner").classList.toggle("hidden", online);
    $("online-offline-notice").classList.toggle("hidden", online);

    // Otomatis pindah ke tab Offline saat sinyal hilang
    if (!online && currentProduct) {
      setResultTab("offline");
    }
  }

  // ---------- Dual-Tab Detail Produk ----------
  function setResultTab(tab) {
    activeResTab = tab;
    const isOnline = tab === "online";
    $("panel-res-online").classList.toggle("hidden", !isOnline);
    $("panel-res-offline").classList.toggle("hidden", isOnline);

    $("tab-res-online").className = `py-2 px-4 rounded-full text-xs sm:text-sm font-semibold transition flex items-center justify-center gap-1.5 ${
      isOnline ? "bg-burgundy text-cream shadow-sm" : "text-warmgray hover:text-ink"
    }`;
    $("tab-res-offline").className = `py-2 px-4 rounded-full text-xs sm:text-sm font-semibold transition flex items-center justify-center gap-1.5 ${
      !isOnline ? "bg-burgundy text-cream shadow-sm" : "text-warmgray hover:text-ink"
    }`;
  }

  function showProductDetail(product) {
    currentProduct = product;
    $("product-detail-wrap").classList.remove("hidden");
    $("res-sku").textContent = `SKU ${product.sku}`;
    $("res-brand").textContent = product.brand;
    $("res-desc").textContent = product.desc;
    $("res-price-preview").textContent = formatRupiah(product.price);

    const urls = buildRuparupaUrls(product.sku, product.desc);
    $("link-ruparupa-full").href = urls.full;
    $("link-ruparupa-sku").href = urls.skuOnly;

    $("off-price").textContent = formatRupiah(product.price);
    $("off-sku").textContent = product.sku;
    $("off-brand").textContent = product.brand;
    $("off-dept").textContent = product.dept;

    const bcWrap = $("off-barcodes");
    bcWrap.innerHTML = "";
    (product.barcodes || [product.sku]).forEach((code) => {
      const btn = document.createElement("button");
      btn.className = "px-3 py-1 rounded-full bg-cream border border-beige text-xs font-medium tabular-nums hover:border-burgundy";
      btn.textContent = code;
      btn.onclick = () => openInBarcodeStudio(product, code);
      bcWrap.appendChild(btn);
    });

    updateFavButton();
    // Jika offline langsung tampil tab Offline, jika online tab Primer Online
    setResultTab(navigator.onLine ? "online" : "offline");
    pushHistory(product);
  }

  // ---------- Pencarian ----------
  async function handleSearch(query) {
    const q = String(query || "").trim();
    if (!q) return;

    const exact = await DB.findExactProduct(q);
    if (exact) {
      $("search-list-wrap").classList.add("hidden");
      showProductDetail(exact);
      return;
    }

    const list = await DB.searchProductsByText(q, 30);
    if (list.length === 1) {
      const full = await DB.findExactProduct(list[0].sku);
      $("search-list-wrap").classList.add("hidden");
      showProductDetail(full);
      return;
    }

    $("product-detail-wrap").classList.add("hidden");
    const grid = $("search-list-grid");
    grid.innerHTML = "";
    $("search-list-wrap").classList.remove("hidden");
    $("search-list-count").textContent = `${list.length} ditemukan`;

    if (!list.length) {
      grid.innerHTML = `<div class="col-span-full card-editorial p-6 text-center text-sm text-warmgray">Produk tidak ditemukan di data master lokal. Pastikan master sudah disinkronkan.</div>`;
      return;
    }

    list.forEach((item) => {
      const card = document.createElement("button");
      card.className = "card-editorial p-4 text-left hover:border-burgundy transition flex flex-col justify-between gap-2";
      card.innerHTML = `
        <div>
          <span class="text-[11px] font-semibold text-warmgray tabular-nums">${item.sku} • ${item.brand}</span>
          <p class="font-display font-bold text-sm text-ink mt-0.5 line-clamp-2">${item.desc}</p>
        </div>
        <p class="font-display font-bold text-base text-burgundy tabular-nums">${formatRupiah(item.price)}</p>
      `;
      card.onclick = async () => {
        const full = await DB.findExactProduct(item.sku);
        if (full) showProductDetail(full);
      };
      grid.appendChild(card);
    });
  }

  // ---------- Riwayat & Favorit ----------
  function pushHistory(product) {
    historyList = [
      { sku: product.sku, desc: product.desc, price: product.price, brand: product.brand },
      ...historyList.filter((h) => h.sku !== product.sku),
    ].slice(0, 12);
    localStorage.setItem("km_history", JSON.stringify(historyList));
    renderHistory();
  }

  function renderHistory() {
    const grid = $("history-grid");
    grid.innerHTML = "";
    if (!historyList.length) {
      grid.innerHTML = `<p class="col-span-full text-xs text-warmgray">Belum ada riwayat pencarian.</p>`;
      return;
    }
    historyList.forEach((h) => {
      const btn = document.createElement("button");
      btn.className = "card-editorial p-3.5 text-left hover:border-burgundy transition";
      btn.innerHTML = `
        <p class="text-[11px] text-warmgray tabular-nums">${h.sku}</p>
        <p class="font-semibold text-xs text-ink line-clamp-1 mt-0.5">${h.desc}</p>
        <p class="font-bold text-xs text-burgundy tabular-nums mt-1">${formatRupiah(h.price)}</p>
      `;
      btn.onclick = () => {
        $("search-input").value = h.sku;
        handleSearch(h.sku);
      };
      grid.appendChild(btn);
    });
  }

  function updateFavButton() {
    if (!currentProduct) return;
    const saved = favorites.some((f) => f.sku === currentProduct.sku);
    const btn = $("btn-fav-toggle");
    btn.classList.toggle("text-burgundy", saved);
    btn.classList.toggle("border-burgundy", saved);
    btn.classList.toggle("text-warmgray", !saved);
  }

  function toggleFavorite() {
    if (!currentProduct) return;
    const idx = favorites.findIndex((f) => f.sku === currentProduct.sku);
    if (idx >= 0) {
      favorites.splice(idx, 1);
      showToast("Dihapus dari Tersimpan");
    } else {
      favorites.unshift({
        sku: currentProduct.sku,
        desc: currentProduct.desc,
        price: currentProduct.price,
        brand: currentProduct.brand,
      });
      showToast("Disimpan ke Favorit");
    }
    localStorage.setItem("km_favorites", JSON.stringify(favorites));
    updateFavButton();
  }

  function renderFavorites() {
    $("saved-count").textContent = `${favorites.length} item`;
    const grid = $("saved-grid");
    grid.innerHTML = "";
    if (!favorites.length) {
      grid.innerHTML = `<div class="col-span-full card-editorial p-8 text-center text-sm text-warmgray">Belum ada produk tersimpan. Tekan ikon hati pada hasil scan untuk menyimpan.</div>`;
      return;
    }
    favorites.forEach((item) => {
      const div = document.createElement("div");
      div.className = "card-editorial p-4 flex flex-col justify-between gap-3";
      div.innerHTML = `
        <div>
          <span class="text-[11px] text-warmgray tabular-nums">${item.sku} • ${item.brand}</span>
          <h4 class="font-display font-bold text-sm text-ink mt-0.5">${item.desc}</h4>
          <p class="font-display font-bold text-base text-burgundy tabular-nums mt-1">${formatRupiah(item.price)}</p>
        </div>
        <div class="flex gap-2">
          <button class="open-item flex-1 py-2 rounded-full bg-ivory border border-beige text-xs font-semibold">Buka</button>
          <button class="del-item px-3 py-2 rounded-full bg-ivory border border-beige text-xs text-burgundy">Hapus</button>
        </div>
      `;
      div.querySelector(".open-item").onclick = async () => {
        switchView("scan");
        $("search-input").value = item.sku;
        await handleSearch(item.sku);
      };
      div.querySelector(".del-item").onclick = () => {
        favorites = favorites.filter((f) => f.sku !== item.sku);
        localStorage.setItem("km_favorites", JSON.stringify(favorites));
        renderFavorites();
      };
      grid.appendChild(div);
    });
  }

  // ---------- Kamera Scanner Nyata ----------
  async function openScanner() {
    $("scanner-modal").classList.remove("hidden");
    try {
      html5Qr = new Html5Qrcode("qr-reader", {
        experimentalFeatures: { useBarCodeDetectorIfSupported: true },
      });
      await html5Qr.start(
        { facingMode: "environment" },
        { fps: 12, qrbox: { width: 260, height: 140 } },
        async (decodedText) => {
          playBeep();
          await closeScanner();
          $("search-input").value = decodedText;
          handleSearch(decodedText);
        }
      );
    } catch (err) {
      showToast("Gagal membuka kamera. Pastikan izin kamera aktif.");
      await closeScanner();
    }
  }

  async function closeScanner() {
    if (html5Qr) {
      try {
        await html5Qr.stop();
        html5Qr.clear();
      } catch (_) {}
      html5Qr = null;
    }
    $("scanner-modal").classList.add("hidden");
  }

  // ---------- Studio Cetak Barcode (JsBarcode) ----------
  function openInBarcodeStudio(product, preferredCode = "") {
    bcProduct = product;
    const list = product.barcodes && product.barcodes.length ? product.barcodes : [product.sku];
    bcActiveCode = preferredCode || list[0];

    $("bc-item-sku").textContent = `SKU ${product.sku} • ${product.brand}`;
    $("bc-item-desc").textContent = product.desc;
    $("bc-item-price").textContent = formatRupiah(product.price);

    const chips = $("bc-variant-chips");
    chips.innerHTML = "";
    list.forEach((code) => {
      const btn = document.createElement("button");
      const active = code === bcActiveCode;
      btn.className = `px-3 py-1.5 rounded-full text-xs font-semibold tabular-nums transition ${
        active ? "bg-burgundy text-cream" : "bg-beige text-ink hover:bg-burgundy/20"
      }`;
      btn.textContent = code === product.sku ? `${code} (SKU)` : code;
      btn.onclick = () => {
        bcActiveCode = code;
        openInBarcodeStudio(product, code);
      };
      chips.appendChild(btn);
    });

    renderBarcodeSvg("barcode-svg", bcActiveCode);
    switchView("barcode");
  }

  function renderBarcodeSvg(svgId, code, big = false) {
    if (!code) return;
    let fmt = $("bc-format-select").value;
    if (fmt === "EAN13" && !/^\d{12,13}$/.test(code)) {
      fmt = "CODE128";
    }
    try {
      JsBarcode(`#${svgId}`, code, {
        format: fmt,
        background: "#FFFFFF",
        lineColor: "#000000",
        width: big ? 2.6 : 2,
        height: big ? 110 : 75,
        margin: 12,
        displayValue: true,
        fontSize: big ? 18 : 14,
      });
    } catch (_) {
      JsBarcode(`#${svgId}`, code, {
        format: "CODE128",
        background: "#FFFFFF",
        lineColor: "#000000",
        width: big ? 2.6 : 2,
        height: big ? 110 : 75,
        margin: 12,
        displayValue: true,
      });
    }

    const showDesc = $("bc-show-desc").checked;
    const showPrice = $("bc-show-price").checked;
    if (svgId === "barcode-svg" && bcProduct) {
      $("bc-preview-desc").textContent = showDesc ? bcProduct.desc : "";
      $("bc-preview-price").textContent = showPrice ? formatRupiah(bcProduct.price) : "";
    }
  }

  function downloadBarcodePng() {
    if (!bcActiveCode) return showToast("Pilih produk terlebih dahulu.");
    const canvas = document.createElement("canvas");
    JsBarcode(canvas, bcActiveCode, {
      format: "CODE128",
      background: "#FFFFFF",
      lineColor: "#000000",
      width: 3,
      height: 110,
      margin: 16,
      displayValue: true,
      fontSize: 18,
    });
    const link = document.createElement("a");
    link.download = `barcode-${bcActiveCode}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
    showToast("Gambar PNG diunduh.");
  }

  function renderQueue() {
    $("queue-count").textContent = printQueue.reduce((s, i) => s + i.qty, 0);
    const wrap = $("queue-list");
    wrap.innerHTML = "";
    if (!printQueue.length) {
      wrap.innerHTML = `<p class="py-6 text-center text-xs text-warmgray">Antrean cetak masih kosong.</p>`;
      return;
    }
    printQueue.forEach((item, idx) => {
      const row = document.createElement("div");
      row.className = "py-3 flex items-center justify-between gap-3";
      row.innerHTML = `
        <div class="min-w-0">
          <p class="text-xs font-bold text-ink truncate">${item.desc}</p>
          <p class="text-[11px] text-warmgray tabular-nums">${item.barcode} • ${formatRupiah(item.price)}</p>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <button class="q-dec w-7 h-7 rounded-full bg-ivory border border-beige text-xs font-bold">-</button>
          <span class="text-xs font-bold tabular-nums w-6 text-center">${item.qty}</span>
          <button class="q-inc w-7 h-7 rounded-full bg-ivory border border-beige text-xs font-bold">+</button>
          <button class="q-del text-xs text-burgundy ml-1">Hapus</button>
        </div>
      `;
      row.querySelector(".q-dec").onclick = () => {
        if (item.qty > 1) item.qty--;
        else printQueue.splice(idx, 1);
        saveQueue();
      };
      row.querySelector(".q-inc").onclick = () => {
        item.qty++;
        saveQueue();
      };
      row.querySelector(".q-del").onclick = () => {
        printQueue.splice(idx, 1);
        saveQueue();
      };
      wrap.appendChild(row);
    });
  }

  function saveQueue() {
    localStorage.setItem("km_print_queue", JSON.stringify(printQueue));
    renderQueue();
  }

  function triggerPrintQueue() {
    if (!printQueue.length) return showToast("Antrean cetak masih kosong.");
    const sheet = $("print-sheet");
    const grid = $("print-grid");
    const preset = $("print-preset").value;
    const showDesc = $("bc-show-desc").checked;
    const showPrice = $("bc-show-price").checked;

    sheet.className = preset === "thermal" ? "mode-thermal" : "mode-a4";
    grid.innerHTML = "";

    let counter = 0;
    printQueue.forEach((item) => {
      for (let i = 0; i < item.qty; i++) {
        counter++;
        const id = `p-svg-${counter}`;
        const box = document.createElement("div");
        box.className = "print-label";
        box.innerHTML = `
          ${showDesc ? `<div style="font-size:9px;font-weight:700;line-height:1.2;margin-bottom:2px;">${item.desc}</div>` : ""}
          <svg id="${id}" style="max-width:100%;height:auto;"></svg>
          ${showPrice ? `<div style="font-size:10px;font-weight:800;margin-top:2px;">${formatRupiah(item.price)}</div>` : ""}
        `;
        grid.appendChild(box);
        JsBarcode(`#${id}`, item.barcode, {
          format: "CODE128",
          background: "#FFFFFF",
          lineColor: "#000000",
          width: preset === "thermal" ? 1.3 : 1.5,
          height: preset === "thermal" ? 36 : 45,
          margin: 4,
          fontSize: 10,
        });
      }
    });

    window.print();
  }

  // ---------- Sinkronisasi GitHub & Commit Cloudflare Worker ----------
  function setSyncProgress(text, pct, visible = true) {
    $("sync-progress-box").classList.toggle("hidden", !visible);
    $("sync-status-text").textContent = text;
    $("sync-pct-text").textContent = `${pct}%`;
    $("sync-bar").style.width = `${pct}%`;
  }

  async function refreshMasterStats() {
    const info = await DB.getMeta("masterInfo");
    if (!info) {
      $("master-badge").textContent = "Master belum diunduh";
      $("stat-date").textContent = "-";
      $("stat-sku").textContent = "0";
      $("stat-barcode").textContent = "0";
      return null;
    }
    const label = DB.formatMasterDate(info.date);
    $("master-badge").textContent = `Master: ${label} • ${info.skuCount.toLocaleString("id-ID")} SKU`;
    $("stat-date").textContent = label;
    $("stat-sku").textContent = info.skuCount.toLocaleString("id-ID");
    $("stat-barcode").textContent = info.barcodeCount.toLocaleString("id-ID");
    return info;
  }

  async function syncFromGithub(force = false) {
    if (!navigator.onLine) {
      if (force) showToast("Sedang offline. Sinkronisasi butuh internet.");
      return;
    }
    const rawBase = `https://raw.githubusercontent.com/${CFG.GITHUB_REPO}/${CFG.DATA_BRANCH}`;
    try {
      const verRes = await fetch(`${rawBase}/version.json?t=${Date.now()}`);
      if (!verRes.ok) throw new Error("version.json belum tersedia di GitHub.");
      const remoteVer = await verRes.json();
      const localInfo = await DB.getMeta("masterInfo");

      if (!remoteVer.date || remoteVer.date === "000000") {
        if (force) showToast("Master di GitHub masih kosong. Upload dulu dari tab Master.");
        return;
      }

      if (!force && localInfo && localInfo.date === remoteVer.date && localInfo.skuCount === remoteVer.skuCount) {
        return; // Sudah versi terbaru
      }

      switchView("master");
      setSyncProgress(`Mengunduh master.zip (${DB.formatMasterDate(remoteVer.date)})...`, 5, true);
      const zipRes = await fetch(`${rawBase}/master.zip?t=${Date.now()}`);
      if (!zipRes.ok) throw new Error("Gagal mengunduh master.zip.");
      const zipBlob = await zipRes.blob();

      const { textA, textB, dateCode } = await DB.extractAhiFromZip(zipBlob, (m, p) => setSyncProgress(m, p, true));
      await DB.importAhiTexts(textA, textB, dateCode, (m, p) => setSyncProgress(m, p, true));
      await refreshMasterStats();
      showToast(`Master ${DB.formatMasterDate(dateCode)} berhasil disinkronkan!`);
    } catch (err) {
      if (force) showToast(`Sinkron gagal: ${err.message}`);
      setSyncProgress("", 0, false);
    }
  }

  async function prepareZipFromFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) throw new Error("Pilih minimal 1 file master.");

    if (files.length === 1 && files[0].name.toLowerCase().endsWith(".zip")) {
      const zipBlob = files[0];
      const extracted = await DB.extractAhiFromZip(zipBlob, (m, p) => setSyncProgress(m, p, true));
      return { zipBlob, ...extracted };
    }

    // Jika pengguna memilih 2 file .ahi, bungkus otomatis jadi master.zip
    const fileA = files.find((f) => /^producta\d{6}\.ahi$/i.test(f.name));
    const fileB = files.find((f) => /^productb\d{6}\.ahi$/i.test(f.name));
    if (!fileA) {
      throw new Error("Nama file harus berformat productaDDMMYY.ahi (dan productbDDMMYY.ahi).");
    }

    setSyncProgress("Membaca & mengompresi file .ahi ke master.zip...", 15, true);
    const dateCode = fileA.name.match(/(\d{6})/)[1];
    const textA = await fileA.text();
    const textB = fileB ? await fileB.text() : "";

    const zip = new JSZip();
    zip.file(fileA.name, textA);
    if (fileB) zip.file(fileB.name, textB);
    const zipBlob = await zip.generateAsync({
      type: "blob",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });

    return { zipBlob, textA, textB, dateCode };
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(",")[1]);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  async function handleAdminCommit(e) {
    e.preventDefault();
    const files = $("admin-files").files;
    const password = $("admin-password").value;
    const btn = $("btn-commit-master");

    try {
      btn.disabled = true;
      const { zipBlob, textA, textB, dateCode } = await prepareZipFromFiles(files);
      const meta = await DB.importAhiTexts(textA, textB, dateCode, (m, p) => setSyncProgress(m, Math.min(p, 75), true));

      setSyncProgress("Mengunggah master.zip ke Cloudflare Worker...", 82, true);
      const base64 = await blobToBase64(zipBlob);
      const res = await fetch(CFG.WORKER_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Admin-Password": password,
          "X-Master-Date": meta.date,
          "X-Sku-Count": String(meta.skuCount),
          "X-Barcode-Count": String(meta.barcodeCount),
        },
        body: JSON.stringify({ content: base64, encoding: "base64" }),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Commit ditolak server.");
      }

      setSyncProgress("Berhasil commit ke GitHub & tersimpan di HP ini!", 100, true);
      await refreshMasterStats();
      $("admin-password").value = "";
      showToast("Commit master ke GitHub berhasil!");
    } catch (err) {
      showToast(`Gagal: ${err.message}`);
      setSyncProgress("", 0, false);
    } finally {
      btn.disabled = false;
    }
  }

  async function handleLocalImportOnly() {
    const files = $("admin-files").files;
    try {
      const { textA, textB, dateCode } = await prepareZipFromFiles(files);
      await DB.importAhiTexts(textA, textB, dateCode, (m, p) => setSyncProgress(m, p, true));
      await refreshMasterStats();
      showToast("Data master berhasil diimpor ke HP ini.");
    } catch (err) {
      showToast(err.message);
      setSyncProgress("", 0, false);
    }
  }

  // ---------- Inisialisasi Event ----------
  function init() {
    $("app-title").textContent = CFG.APP_NAME;
    document.title = CFG.APP_NAME;
    lucide.createIcons();

    document.querySelectorAll("[data-nav]").forEach((btn) => {
      btn.onclick = () => switchView(btn.dataset.nav);
    });

    $("search-form").onsubmit = (e) => {
      e.preventDefault();
      handleSearch($("search-input").value);
    };
    $("search-input").oninput = (e) => {
      $("btn-clear-search").classList.toggle("hidden", !e.target.value);
    };
    $("btn-clear-search").onclick = () => {
      $("search-input").value = "";
      $("btn-clear-search").classList.add("hidden");
      $("search-list-wrap").classList.add("hidden");
    };

    $("btn-open-scanner").onclick = openScanner;
    $("btn-close-scanner").onclick = closeScanner;

    $("tab-res-online").onclick = () => setResultTab("online");
    $("tab-res-offline").onclick = () => setResultTab("offline");
    $("btn-retry-online").onclick = updateNetworkUI;
    $("btn-fav-toggle").onclick = toggleFavorite;
    $("btn-goto-print").onclick = () => currentProduct && openInBarcodeStudio(currentProduct);

    $("btn-clear-history").onclick = () => {
      historyList = [];
      localStorage.removeItem("km_history");
      renderHistory();
    };

    // Studio Barcode
    $("bc-search-form").onsubmit = async (e) => {
      e.preventDefault();
      const found = await DB.findExactProduct($("bc-search-input").value);
      if (!found) return showToast("SKU / barcode tidak ditemukan.");
      openInBarcodeStudio(found);
    };
    $("bc-format-select").onchange = () => renderBarcodeSvg("barcode-svg", bcActiveCode);
    $("bc-show-price").onchange = () => renderBarcodeSvg("barcode-svg", bcActiveCode);
    $("bc-show-desc").onchange = () => renderBarcodeSvg("barcode-svg", bcActiveCode);
    $("btn-bc-png").onclick = downloadBarcodePng;

    $("btn-bc-fullscreen").onclick = () => {
      if (!bcActiveCode) return showToast("Pilih produk terlebih dahulu.");
      $("fs-desc").textContent = $("bc-show-desc").checked && bcProduct ? bcProduct.desc : "";
      $("fs-price").textContent = $("bc-show-price").checked && bcProduct ? formatRupiah(bcProduct.price) : "";
      $("fullscreen-modal").classList.remove("hidden");
      renderBarcodeSvg("fs-barcode-svg", bcActiveCode, true);
    };
    $("btn-close-fullscreen").onclick = () => $("fullscreen-modal").classList.add("hidden");

    $("btn-bc-add-queue").onclick = () => {
      if (!bcProduct || !bcActiveCode) return showToast("Pilih produk terlebih dahulu.");
      const existing = printQueue.find((i) => i.barcode === bcActiveCode);
      if (existing) existing.qty++;
      else printQueue.push({ sku: bcProduct.sku, desc: bcProduct.desc, price: bcProduct.price, barcode: bcActiveCode, qty: 1 });
      saveQueue();
      showToast("Ditambahkan ke Antrean Cetak");
    };

    $("mode-quick-btn").onclick = () => {
      $("bc-quick-panel").classList.remove("hidden");
      $("bc-queue-panel").classList.add("hidden");
      $("mode-quick-btn").className = "px-3.5 py-1.5 rounded-full text-xs font-semibold bg-burgundy text-cream";
      $("mode-queue-btn").className = "px-3.5 py-1.5 rounded-full text-xs font-semibold text-warmgray";
    };
    $("mode-queue-btn").onclick = () => {
      $("bc-quick-panel").classList.add("hidden");
      $("bc-queue-panel").classList.remove("hidden");
      $("mode-queue-btn").className = "px-3.5 py-1.5 rounded-full text-xs font-semibold bg-burgundy text-cream";
      $("mode-quick-btn").className = "px-3.5 py-1.5 rounded-full text-xs font-semibold text-warmgray";
      renderQueue();
    };

    $("btn-clear-queue").onclick = () => {
      printQueue = [];
      saveQueue();
    };
    $("btn-print-now").onclick = triggerPrintQueue;

    // Master & Sync
    $("btn-sync-github").onclick = () => syncFromGithub(true);
    $("btn-sync-quick").onclick = () => syncFromGithub(true);
    $("admin-upload-form").onsubmit = handleAdminCommit;
    $("btn-import-local-only").onclick = handleLocalImportOnly;

    window.addEventListener("online", updateNetworkUI);
    window.addEventListener("offline", updateNetworkUI);

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }

    updateNetworkUI();
    switchView("scan");
    renderHistory();
    renderQueue();
    refreshMasterStats().then(() => syncFromGithub(false));
  }

  document.addEventListener("DOMContentLoaded", init);
})();
