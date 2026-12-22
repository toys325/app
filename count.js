(() => {
  const ITEMS_KEY = "km_count_items_v1";
  const SETTINGS_KEY = "km_count_settings_v1";
  const LOCS_KEY = "km_count_locations_v1";
  const $ = (id) => document.getElementById(id);

  const DEFAULT_SETTINGS = {
    scanMode: "fast",          // "fast" (+1 otomatis) | "qty" (input manual)
    autoCloseFastScan: true,   // Tutup kamera otomatis setelah scan berhasil
    cooldownMs: 1500,          // Jeda scan kode sama pada mode cepat
    enableLocation: true,      // Kolom lokasi opsional
    allowUnknown: true,        // Izinkan catat barcode tidak terdaftar
    duplicateAction: "add",    // "add" (tambah) | "replace" (timpa) pada mode Qty
    showValue: true,           // Tampilkan estimasi nilai (Rp)
    soundEnabled: true,        // Bunyi beep & getar
    exportIncludePrice: true,  // Sertakan harga & subtotal saat ekspor/WA
    exportIncludeTime: true,   // Sertakan waktu hitung saat ekspor
    exportFormat: "xlsx",      // "xlsx" | "csv" | "wa"
  };

  let settings = loadSettings();
  let items = loadJson(ITEMS_KEY, []);
  let recentLocations = loadJson(LOCS_KEY, ["Display", "Gudang", "Rak Utama"]);
  let activeLocation = "";
  let filterText = "";
  let groupBySku = false;
  let lastAction = null; // Untuk Undo cepat

  // State kamera & modal Qty
  let scanner = null;
  let lastScanCode = "";
  let lastScanAt = 0;
  let lastAnyAt = 0;
  let isProcessing = false;
  let pendingQtyContext = null; // { product, scannedCode, loc, isUnknown, fromCamera }

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function loadSettings() {
    return { ...DEFAULT_SETTINGS, ...loadJson(SETTINGS_KEY, {}) };
  }

  function saveSettings() {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  }

  function saveItems() {
    localStorage.setItem(ITEMS_KEY, JSON.stringify(items));
  }

  function saveLocationHistory(loc) {
    const clean = String(loc || "").trim();
    if (!clean) return;
    recentLocations = [clean, ...recentLocations.filter((l) => l.toLowerCase() !== clean.toLowerCase())].slice(0, 8);
    localStorage.setItem(LOCS_KEY, JSON.stringify(recentLocations));
  }

  function esc(str) {
    return String(str ?? "").replace(/[&<>"']/g, (c) => ({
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

  function formatDateTime(iso) {
    const d = iso ? new Date(iso) : new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${String(d.getFullYear()).slice(-2)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function showToast(msg) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add("hidden"), 2600);
  }

  function playBeep(isError = false) {
    if (!settings.soundEnabled) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = isError ? "sawtooth" : "sine";
      osc.frequency.value = isError ? 340 : 1480;
      gain.gain.value = 0.14;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + (isError ? 0.16 : 0.08));
      if (navigator.vibrate) navigator.vibrate(isError ? [90, 50, 90] : 60);
    } catch (_) {}
  }

  function makeItemKey(sku, loc) {
    const locKey = settings.enableLocation ? String(loc || "").trim().toLowerCase() : "";
    return `${String(sku).toUpperCase()}__${locKey}`;
  }

  // ---------- Inject Struktur UI Tab Count & Modal ----------
  function mountUI() {
    const section = $("view-count");
    if (!section) return;

    section.innerHTML = `
      <!-- Kartu Header, Mode Scan & Input -->
      <div class="card-editorial p-5 md:p-6 space-y-4">
        <div class="flex items-start justify-between gap-3">
          <div>
            <p class="text-xs uppercase tracking-wider text-warmgray font-semibold">Hitung Stok Offline</p>
            <h2 class="font-display font-bold text-xl md:text-2xl text-ink">Count Barang</h2>
          </div>
          <button type="button" id="cnt-btn-settings" class="px-3.5 py-2 rounded-full bg-ivory border border-beige text-xs font-semibold text-ink hover:border-burgundy transition flex items-center gap-1.5 shrink-0">
            <i data-lucide="sliders-horizontal" class="w-3.5 h-3.5 text-burgundy"></i> Pengaturan
          </button>
        </div>

        <!-- Sakelar Cepat Mode Scan -->
        <div class="bg-beige/70 p-1 rounded-full grid grid-cols-2 gap-1 max-w-md">
          <button type="button" id="cnt-mode-fast" class="py-2 px-3 rounded-full text-xs font-semibold transition flex items-center justify-center gap-1.5">
            <i data-lucide="zap" class="w-3.5 h-3.5"></i> Cepat (+1 Otomatis)
          </button>
          <button type="button" id="cnt-mode-qty" class="py-2 px-3 rounded-full text-xs font-semibold transition flex items-center justify-center gap-1.5">
            <i data-lucide="hash" class="w-3.5 h-3.5"></i> Input Qty Manual
          </button>
        </div>

        <!-- Kolom Lokasi Opsional -->
        <div id="cnt-location-wrap" class="space-y-2">
          <div class="flex items-center justify-between">
            <label for="cnt-location-input" class="text-xs font-semibold text-warmgray flex items-center gap-1.5">
              <i data-lucide="map-pin" class="w-3.5 h-3.5 text-burgundy"></i> Lokasi / Rak <span class="font-normal">(Opsional)</span>
            </label>
            <button type="button" id="cnt-clear-loc" class="hidden text-[11px] text-burgundy font-semibold">Kosongkan</button>
          </div>
          <input
            id="cnt-location-input"
            type="text"
            autocomplete="off"
            placeholder="Contoh: Display A, Rak 02, Gudang (kosongkan jika tidak perlu)"
            class="w-full px-4 py-2.5 rounded-full bg-ivory border border-beige text-sm text-ink placeholder:text-warmgray focus:outline-none focus:border-burgundy"
          />
          <div id="cnt-loc-chips" class="flex flex-wrap gap-1.5"></div>
        </div>

        <!-- Input Manual + Tombol Scan -->
        <form id="cnt-manual-form" class="flex flex-col sm:flex-row gap-2.5 pt-1">
          <div class="relative flex-1">
            <i data-lucide="barcode" class="w-4 h-4 text-warmgray absolute left-4 top-1/2 -translate-y-1/2"></i>
            <input
              id="cnt-code-input"
              type="text"
              autocomplete="off"
              placeholder="Ketik SKU atau barcode lalu Tambah..."
              class="w-full pl-11 pr-4 py-3 rounded-full bg-ivory border border-beige text-sm text-ink placeholder:text-warmgray focus:outline-none focus:border-burgundy"
            />
          </div>
          <div class="flex gap-2">
            <button type="submit" class="flex-1 sm:flex-none px-5 py-3 rounded-full bg-ink text-cream text-sm font-semibold hover:opacity-90 transition">
              Tambah
            </button>
            <button type="button" id="cnt-btn-scan" class="flex-1 sm:flex-none px-5 py-3 rounded-full bg-burgundy text-cream text-sm font-semibold hover:bg-muted-red transition flex items-center justify-center gap-2">
              <i data-lucide="camera" class="w-4 h-4"></i> Scan
            </button>
          </div>
        </form>
      </div>

      <!-- Ringkasan & Kontrol Ekspor -->
      <div class="card-editorial p-5 space-y-4">
        <div id="cnt-stats-grid" class="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div class="p-3.5 rounded-2xl bg-ivory border border-beige">
            <p class="text-[11px] text-warmgray">Total SKU Unik</p>
            <p id="cnt-stat-sku" class="font-display font-bold text-lg text-ink tabular-nums mt-0.5">0</p>
          </div>
          <div class="p-3.5 rounded-2xl bg-ivory border border-beige">
            <p class="text-[11px] text-warmgray">Total Qty Fisik</p>
            <p id="cnt-stat-qty" class="font-display font-bold text-lg text-burgundy tabular-nums mt-0.5">0</p>
          </div>
          <div id="cnt-stat-value-box" class="col-span-2 sm:col-span-1 p-3.5 rounded-2xl bg-ivory border border-beige">
            <p class="text-[11px] text-warmgray">Estimasi Nilai</p>
            <p id="cnt-stat-value" class="font-display font-bold text-lg text-ink tabular-nums mt-0.5">Rp0</p>
          </div>
        </div>

        <!-- Dropdown Output (Excel, CSV, Salin Teks WA) + Undo & Reset -->
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-beige">
          <div class="flex items-center gap-2 flex-1">
            <select id="cnt-export-format" class="flex-1 sm:flex-none px-4 py-2.5 rounded-full bg-ivory border border-beige text-xs font-semibold text-ink focus:outline-none focus:border-burgundy">
              <option value="xlsx">Excel (.xlsx)</option>
              <option value="csv">CSV (.csv)</option>
              <option value="wa">Salin Teks WA</option>
            </select>
            <button type="button" id="cnt-btn-export" class="px-5 py-2.5 rounded-full bg-burgundy text-cream text-xs font-semibold hover:bg-muted-red transition flex items-center gap-1.5 shrink-0">
              <i data-lucide="share" class="w-3.5 h-3.5"></i> <span id="cnt-export-label">Ekspor</span>
            </button>
          </div>

          <div class="flex items-center gap-2 justify-end">
            <button type="button" id="cnt-btn-undo" class="hidden px-3.5 py-2 rounded-full bg-ivory border border-beige text-xs font-semibold text-ink hover:border-burgundy flex items-center gap-1.5">
              <i data-lucide="undo-2" class="w-3.5 h-3.5"></i> Undo
            </button>
            <button type="button" id="cnt-btn-reset" class="px-3.5 py-2 rounded-full bg-ivory border border-beige text-xs font-semibold text-warmgray hover:text-burgundy flex items-center gap-1.5">
              <i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Reset
            </button>
          </div>
        </div>
      </div>

      <!-- Daftar Hasil Count -->
      <div class="space-y-3">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div class="flex items-center gap-2">
            <h3 class="font-display font-bold text-base text-ink">Daftar Hitungan</h3>
            <span id="cnt-list-badge" class="px-2.5 py-0.5 rounded-full bg-beige text-[11px] font-semibold text-ink tabular-nums">0 baris</span>
          </div>
          <div class="flex items-center gap-2">
            <button type="button" id="cnt-btn-group-toggle" class="hidden px-3 py-1.5 rounded-full bg-cream border border-beige text-[11px] font-semibold text-ink hover:border-burgundy shrink-0">
              Tampil: Per Lokasi
            </button>
            <input
              id="cnt-filter-input"
              type="text"
              placeholder="Filter SKU / nama / lokasi..."
              class="w-full sm:w-56 px-3.5 py-1.5 rounded-full bg-cream border border-beige text-xs text-ink placeholder:text-warmgray focus:outline-none focus:border-burgundy"
            />
          </div>
        </div>

        <div id="cnt-list-container" class="space-y-2.5"></div>
      </div>
    `;

    // Pasang modal-modal khusus Count ke body
    const modalsWrap = document.createElement("div");
    modalsWrap.id = "cnt-modals-root";
    modalsWrap.innerHTML = `
      <!-- Modal Kamera Scanner Count -->
      <div id="cnt-scanner-modal" class="hidden fixed inset-0 z-50 bg-ink/80 backdrop-blur-sm flex items-center justify-center p-4">
        <div class="card-editorial w-full max-w-md p-4 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <div>
              <h3 id="cnt-scan-title" class="font-display font-bold text-base text-ink">Scan Count Cepat (+1)</h3>
              <p id="cnt-scan-sub" class="text-[11px] text-burgundy font-semibold tabular-nums">0 SKU • 0 Qty</p>
            </div>
            <button type="button" id="cnt-close-scanner" class="w-8 h-8 rounded-full bg-beige flex items-center justify-center text-ink">
              <i data-lucide="x" class="w-4 h-4"></i>
            </button>
          </div>
          <div id="cnt-qr-reader" class="w-full rounded-2xl overflow-hidden bg-black min-h-[250px]"></div>
          <div id="cnt-scan-feedback" class="px-3.5 py-2 rounded-xl bg-ivory border border-beige text-xs text-warmgray text-center truncate">
            Arahkan kamera ke barcode barang...
          </div>
          <div class="flex gap-2">
            <button type="button" id="cnt-scan-undo" class="hidden px-4 py-2.5 rounded-full bg-ivory border border-beige text-xs font-semibold text-ink">
              Undo
            </button>
            <button type="button" id="cnt-done-scanner" class="flex-1 py-2.5 rounded-full bg-burgundy text-cream text-xs font-semibold hover:bg-muted-red">
              Selesai Scan
            </button>
          </div>
        </div>
      </div>

      <!-- Modal Input Qty Manual -->
      <div id="cnt-qty-modal" class="hidden fixed inset-0 z-50 bg-ink/80 backdrop-blur-sm flex items-center justify-center p-4">
        <div class="card-editorial w-full max-w-md p-5 space-y-4">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-1.5 mb-1">
                <span id="cnt-qty-sku" class="px-2.5 py-0.5 rounded-full bg-beige text-[11px] font-bold text-ink tabular-nums"></span>
                <span id="cnt-qty-unknown-badge" class="hidden px-2.5 py-0.5 rounded-full bg-burgundy/15 text-[11px] font-bold text-burgundy">Tidak Terdaftar</span>
                <span id="cnt-qty-loc-badge" class="hidden px-2.5 py-0.5 rounded-full bg-ivory border border-beige text-[11px] font-medium text-warmgray"></span>
              </div>
              <h3 id="cnt-qty-desc" class="font-display font-bold text-base text-ink leading-snug"></h3>
            </div>
            <button type="button" id="cnt-qty-close" class="w-8 h-8 rounded-full bg-beige flex items-center justify-center text-ink shrink-0">
              <i data-lucide="x" class="w-4 h-4"></i>
            </button>
          </div>

          <!-- Input nama kustom khusus barang tidak terdaftar -->
          <div id="cnt-qty-custom-name-wrap" class="hidden">
            <label class="text-[11px] font-semibold text-warmgray block mb-1">Catatan / Nama Barang (Opsional)</label>
            <input id="cnt-qty-custom-name" type="text" placeholder="Barang Tidak Terdaftar" class="w-full px-3.5 py-2 rounded-xl bg-ivory border border-beige text-xs text-ink focus:outline-none focus:border-burgundy" />
          </div>

          <!-- Info jika sudah pernah dihitung -->
          <div id="cnt-qty-existing-box" class="hidden p-3 rounded-2xl bg-ivory border border-beige space-y-2">
            <p class="text-xs text-ink">Sudah tercatat sebanyak <strong id="cnt-qty-existing-val" class="text-burgundy tabular-nums">0</strong> pcs.</p>
            <div class="grid grid-cols-2 gap-1.5">
              <button type="button" id="cnt-dup-add" class="py-1.5 rounded-full text-xs font-semibold transition">Tambahkan (+)</button>
              <button type="button" id="cnt-dup-replace" class="py-1.5 rounded-full text-xs font-semibold transition">Timpa Jumlah</button>
            </div>
          </div>

          <!-- Kontrol Angka Qty -->
          <div class="space-y-2.5">
            <label class="text-xs font-semibold text-warmgray block text-center">Masukkan Jumlah (Qty)</label>
            <div class="flex items-center justify-center gap-3">
              <button type="button" id="cnt-qty-minus" class="w-11 h-11 rounded-full bg-ivory border border-beige text-lg font-bold text-ink hover:border-burgundy">-</button>
              <input id="cnt-qty-input" type="number" min="1" step="1" value="1" class="w-28 py-2.5 rounded-2xl bg-ivory border border-beige text-center font-display font-extrabold text-2xl text-burgundy tabular-nums focus:outline-none focus:border-burgundy" />
              <button type="button" id="cnt-qty-plus" class="w-11 h-11 rounded-full bg-ivory border border-beige text-lg font-bold text-ink hover:border-burgundy">+</button>
            </div>
            <div class="flex justify-center gap-2">
              <button type="button" data-quick-add="5" class="cnt-qadd px-3 py-1 rounded-full bg-beige/70 text-xs font-semibold text-ink">+5</button>
              <button type="button" data-quick-add="10" class="cnt-qadd px-3 py-1 rounded-full bg-beige/70 text-xs font-semibold text-ink">+10</button>
              <button type="button" data-quick-add="24" class="cnt-qadd px-3 py-1 rounded-full bg-beige/70 text-xs font-semibold text-ink">+24</button>
            </div>
          </div>

          <div class="flex gap-2 pt-1">
            <button type="button" id="cnt-qty-save" class="flex-1 py-2.5 rounded-full bg-ink text-cream text-xs sm:text-sm font-semibold">Simpan</button>
            <button type="button" id="cnt-qty-save-scan" class="flex-1 py-2.5 rounded-full bg-burgundy text-cream text-xs sm:text-sm font-semibold hover:bg-muted-red">Simpan &amp; Scan Lagi</button>
          </div>
        </div>
      </div>

      <!-- Modal Pengaturan Count -->
      <div id="cnt-settings-modal" class="hidden fixed inset-0 z-50 bg-ink/80 backdrop-blur-sm flex items-center justify-center p-4">
        <div class="card-editorial w-full max-w-md max-h-[88vh] overflow-y-auto p-5 space-y-4">
          <div class="flex items-center justify-between sticky top-0 bg-cream pb-2 border-b border-beige">
            <div>
              <p class="text-[11px] uppercase tracking-wider text-burgundy font-semibold">Kustomisasi</p>
              <h3 class="font-display font-bold text-base text-ink">Pengaturan Count</h3>
            </div>
            <button type="button" id="cnt-settings-close" class="w-8 h-8 rounded-full bg-beige flex items-center justify-center text-ink">
              <i data-lucide="x" class="w-4 h-4"></i>
            </button>
          </div>

          <div class="space-y-3.5 text-xs">
            <div>
              <label class="font-semibold text-ink block mb-1">Mode Scan Default</label>
              <select id="set-scan-mode" class="w-full px-3.5 py-2 rounded-xl bg-ivory border border-beige font-medium">
                <option value="fast">Mode Cepat (+1 Otomatis, kamera terus menyala)</option>
                <option value="qty">Mode Input Qty Manual (muncul popup jumlah)</option>
              </select>
            </div>

            <div>
              <label class="font-semibold text-ink block mb-1">Jeda Scan Kode Sama (Mode Cepat)</label>
              <select id="set-cooldown" class="w-full px-3.5 py-2 rounded-xl bg-ivory border border-beige font-medium">
                <option value="1000">1,0 detik (Sangat cepat)</option>
                <option value="1500">1,5 detik (Standar)</option>
                <option value="2500">2,5 detik (Aman anti dobel)</option>
                <option value="3500">3,5 detik (Ekstra aman)</option>
              </select>
            </div>

            <div>
              <label class="font-semibold text-ink block mb-1">Aturan Duplikat Default (Mode Input Qty)</label>
              <select id="set-dup-action" class="w-full px-3.5 py-2 rounded-xl bg-ivory border border-beige font-medium">
                <option value="add">Tambahkan ke Qty sebelumnya (+)</option>
                <option value="replace">Timpa / Ganti Qty sebelumnya</option>
              </select>
            </div>

            <div class="space-y-2.5 pt-2 border-t border-beige">
            
            <label class="flex items-center justify-between gap-3 cursor-pointer">
                <span>
                  <strong class="block text-ink">Tutup Kamera Setelah Scan</strong>
                  <span class="text-[11px] text-warmgray">Otomatis tutup panel pada Mode Cepat (+1) agar tidak salah scan</span>
                </span>
                <input id="set-auto-close" type="checkbox" class="w-4 h-4 accent-burgundy" />
              </label>
              
              <label class="flex items-center justify-between gap-3 cursor-pointer">
                <span>
                  <strong class="block text-ink">Aktifkan Kolom Lokasi / Rak</strong>
                  <span class="text-[11px] text-warmgray">Catat lokasi opsional per hasil scan</span>
                </span>
                <input id="set-enable-loc" type="checkbox" class="w-4 h-4 accent-burgundy" />
              </label>

              <label class="flex items-center justify-between gap-3 cursor-pointer">
                <span>
                  <strong class="block text-ink">Izinkan Barcode Tidak Terdaftar</strong>
                  <span class="text-[11px] text-warmgray">Tetap catat kode yang tidak ada di master</span>
                </span>
                <input id="set-allow-unknown" type="checkbox" class="w-4 h-4 accent-burgundy" />
              </label>

              <label class="flex items-center justify-between gap-3 cursor-pointer">
                <span>
                  <strong class="block text-ink">Tampilkan Estimasi Nilai (Rp)</strong>
                  <span class="text-[11px] text-warmgray">Hitung total nilai berdasarkan harga master</span>
                </span>
                <input id="set-show-value" type="checkbox" class="w-4 h-4 accent-burgundy" />
              </label>

              <label class="flex items-center justify-between gap-3 cursor-pointer">
                <span>
                  <strong class="block text-ink">Suara Beep &amp; Getar</strong>
                  <span class="text-[11px] text-warmgray">Umpan balik setiap scan berhasil/gagal</span>
                </span>
                <input id="set-sound" type="checkbox" class="w-4 h-4 accent-burgundy" />
              </label>
            </div>

            <div class="space-y-2.5 pt-2 border-t border-beige">
              <p class="font-semibold text-warmgray uppercase text-[11px]">Format Output (Excel / CSV / WA)</p>
              <label class="flex items-center justify-between gap-3 cursor-pointer">
                <span class="text-ink font-medium">Sertakan Harga &amp; Subtotal</span>
                <input id="set-exp-price" type="checkbox" class="w-4 h-4 accent-burgundy" />
              </label>
              <label class="flex items-center justify-between gap-3 cursor-pointer">
                <span class="text-ink font-medium">Sertakan Waktu Hitung</span>
                <input id="set-exp-time" type="checkbox" class="w-4 h-4 accent-burgundy" />
              </label>
            </div>
          </div>

          <div class="flex gap-2 pt-2 border-t border-beige">
            <button type="button" id="cnt-settings-reset" class="px-4 py-2.5 rounded-full bg-ivory border border-beige text-xs font-semibold text-warmgray hover:text-burgundy">
              Default
            </button>
            <button type="button" id="cnt-settings-save" class="flex-1 py-2.5 rounded-full bg-burgundy text-cream text-xs font-semibold hover:bg-muted-red">
              Simpan Pengaturan
            </button>
          </div>
        </div>
      </div>

      <!-- Modal Konfirmasi Reset -->
      <div id="cnt-reset-modal" class="hidden fixed inset-0 z-50 bg-ink/80 backdrop-blur-sm flex items-center justify-center p-4">
        <div class="card-editorial w-full max-w-sm p-5 space-y-4 text-center">
          <div class="w-11 h-11 rounded-full bg-burgundy/10 text-burgundy mx-auto flex items-center justify-center">
            <i data-lucide="alert-triangle" class="w-5 h-5"></i>
          </div>
          <div>
            <h3 class="font-display font-bold text-base text-ink">Reset Semua Data Count?</h3>
            <p class="text-xs text-warmgray mt-1">Seluruh daftar hitungan saat ini akan dihapus permanen. Pastikan Anda sudah mengekspor atau menyalin hasilnya.</p>
          </div>
          <div class="flex gap-2">
            <button type="button" id="cnt-reset-cancel" class="flex-1 py-2.5 rounded-full bg-ivory border border-beige text-xs font-semibold text-ink">Batal</button>
            <button type="button" id="cnt-reset-confirm" class="flex-1 py-2.5 rounded-full bg-burgundy text-cream text-xs font-semibold">Ya, Hapus Semua</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modalsWrap);
    if (window.lucide) window.lucide.createIcons();
  }

  // ---------- Penerapan Pengaturan ke UI ----------
  function applySettingsToUI() {
    const isFast = settings.scanMode === "fast";
    $("cnt-mode-fast").className = `py-2 px-3 rounded-full text-xs font-semibold transition flex items-center justify-center gap-1.5 ${
      isFast ? "bg-burgundy text-cream shadow-sm" : "text-warmgray hover:text-ink"
    }`;
    $("cnt-mode-qty").className = `py-2 px-3 rounded-full text-xs font-semibold transition flex items-center justify-center gap-1.5 ${
      !isFast ? "bg-burgundy text-cream shadow-sm" : "text-warmgray hover:text-ink"
    }`;

    $("cnt-location-wrap").classList.toggle("hidden", !settings.enableLocation);
    $("cnt-stat-value-box").classList.toggle("hidden", !settings.showValue);
    $("cnt-stats-grid").className = settings.showValue
      ? "grid grid-cols-2 sm:grid-cols-3 gap-3"
      : "grid grid-cols-2 gap-3";

    $("cnt-export-format").value = settings.exportFormat;
    updateExportButtonLabel();
    renderLocationChips();
    renderList();
  }

  function updateExportButtonLabel() {
    const fmt = $("cnt-export-format").value;
    $("cnt-export-label").textContent = fmt === "wa" ? "Salin WA" : "Unduh";
  }

  function renderLocationChips() {
    const wrap = $("cnt-loc-chips");
    if (!wrap) return;
    wrap.innerHTML = "";
    recentLocations.forEach((loc) => {
      const active = activeLocation.trim().toLowerCase() === loc.toLowerCase();
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `px-3 py-1 rounded-full text-[11px] font-semibold transition ${
        active ? "bg-burgundy text-cream" : "bg-beige/70 text-ink hover:bg-burgundy/15"
      }`;
      btn.textContent = loc;
      btn.onclick = () => {
        activeLocation = active ? "" : loc;
        $("cnt-location-input").value = activeLocation;
        $("cnt-clear-loc").classList.toggle("hidden", !activeLocation);
        renderLocationChips();
      };
      wrap.appendChild(btn);
    });
  }

  // ---------- Logika Penyimpanan & Undo ----------
  function commitItemQty({ sku, barcode, desc, brand, price, location, isUnknown }, deltaOrValue, mode = "add") {
    const locClean = settings.enableLocation ? String(location || "").trim() : "";
    if (locClean) saveLocationHistory(locClean);

    const key = makeItemKey(sku, locClean);
    const idx = items.findIndex((i) => i.key === key);
    const nowIso = new Date().toISOString();
    let finalQty = 0;

    if (idx >= 0) {
      const prevQty = items[idx].qty;
      const item = items.splice(idx, 1)[0];
      item.qty = mode === "replace" ? deltaOrValue : prevQty + deltaOrValue;
      item.barcode = barcode || item.barcode;
      if (desc) item.desc = desc;
      item.updatedAt = nowIso;
      items.unshift(item);
      finalQty = item.qty;
      lastAction = { type: "update", key, prevQty };
    } else {
      const newItem = {
        key,
        sku,
        barcode: barcode || sku,
        desc: desc || "Barang Tidak Terdaftar",
        brand: brand || "-",
        price: Number(price) || 0,
        location: locClean,
        qty: deltaOrValue,
        isUnknown: Boolean(isUnknown),
        updatedAt: nowIso,
      };
      items.unshift(newItem);
      finalQty = newItem.qty;
      lastAction = { type: "insert", key };
    }

    saveItems();
    renderLocationChips();
    renderList();
    updateScanModalStats();
    return finalQty;
  }

  function undoLastAction() {
    if (!lastAction) return;
    const idx = items.findIndex((i) => i.key === lastAction.key);
    if (idx >= 0) {
      if (lastAction.type === "insert") {
        items.splice(idx, 1);
      } else {
        items[idx].qty = lastAction.prevQty;
      }
      saveItems();
    }
    lastAction = null;
    renderList();
    updateScanModalStats();
    showToast("Scan terakhir dibatalkan (Undo).");
  }

  // ---------- Proses Kode dari Scan / Input Manual ----------
  async function processCode(rawCode, fromCamera = false) {
    const code = String(rawCode || "").trim();
    if (!code) return;

    const product = await window.MasterDB.findExactProduct(code);
    const loc = settings.enableLocation ? $("cnt-location-input").value.trim() : "";

    if (!product && !settings.allowUnknown) {
      playBeep(true);
      const msg = `Tidak ada di master: ${code}`;
      if (fromCamera) setScanFeedback(msg, true);
      else showToast(msg);
      return;
    }

    const payload = product
      ? {
          sku: product.sku,
          barcode: product.matchedCode || code,
          desc: product.desc,
          brand: product.brand,
          price: product.price,
          location: loc,
          isUnknown: false,
        }
      : {
          sku: code,
          barcode: code,
          desc: "Barang Tidak Terdaftar",
          brand: "Tidak Terdaftar",
          price: 0,
          location: loc,
          isUnknown: true,
        };

    playBeep(false);

    // Mode Cepat (+1 Otomatis)
    if (settings.scanMode === "fast") {
      const newQty = commitItemQty(payload, 1, "add");
      const info = `${payload.sku} (${payload.isUnknown ? "Tidak Terdaftar" : payload.desc}) → Qty: ${newQty}`;
      if (fromCamera) {
        if (settings.autoCloseFastScan) {
          await closeScanner();
          showToast(`${payload.sku} → Qty: ${newQty}`);
        } else {
          setScanFeedback(info, false);
        }
      } else {
        showToast(`${payload.sku} → Qty: ${newQty}`);
      }
      return;
    }

    // Mode Input Qty Manual
    if (fromCamera) {
      await closeScanner();
    }
    openQtyModal(payload, fromCamera);
  }

  // ---------- Modal Input Qty Manual ----------
  let qtyDupMode = "add";

  function openQtyModal(payload, fromCamera) {
    pendingQtyContext = { ...payload, fromCamera };
    qtyDupMode = settings.duplicateAction;

    const key = makeItemKey(payload.sku, payload.location);
    const existing = items.find((i) => i.key === key);

    $("cnt-qty-sku").textContent = `SKU ${payload.sku}`;
    $("cnt-qty-desc").textContent = existing ? existing.desc : payload.desc;
    $("cnt-qty-unknown-badge").classList.toggle("hidden", !payload.isUnknown);

    if (payload.location) {
      $("cnt-qty-loc-badge").textContent = payload.location;
      $("cnt-qty-loc-badge").classList.remove("hidden");
    } else {
      $("cnt-qty-loc-badge").classList.add("hidden");
    }

    $("cnt-qty-custom-name-wrap").classList.toggle("hidden", !payload.isUnknown);
    $("cnt-qty-custom-name").value =
      payload.isUnknown && existing && existing.desc !== "Barang Tidak Terdaftar" ? existing.desc : "";

    if (existing) {
      $("cnt-qty-existing-val").textContent = String(existing.qty);
      $("cnt-qty-existing-box").classList.remove("hidden");
      updateDupButtons();
    } else {
      $("cnt-qty-existing-box").classList.add("hidden");
    }

    $("cnt-qty-input").value = "1";
    $("cnt-qty-modal").classList.remove("hidden");
    setTimeout(() => {
      $("cnt-qty-input").focus();
      $("cnt-qty-input").select();
    }, 60);
  }

  function updateDupButtons() {
    const isAdd = qtyDupMode === "add";
    $("cnt-dup-add").className = `py-1.5 rounded-full text-xs font-semibold transition ${
      isAdd ? "bg-burgundy text-cream" : "bg-cream border border-beige text-warmgray"
    }`;
    $("cnt-dup-replace").className = `py-1.5 rounded-full text-xs font-semibold transition ${
      !isAdd ? "bg-burgundy text-cream" : "bg-cream border border-beige text-warmgray"
    }`;
  }

  function closeQtyModal() {
    pendingQtyContext = null;
    $("cnt-qty-modal").classList.add("hidden");
  }

  function saveQtyModal(reopenCamera) {
    if (!pendingQtyContext) return;
    const qtyVal = Math.max(1, parseInt($("cnt-qty-input").value, 10) || 1);
    const ctx = { ...pendingQtyContext };

    if (ctx.isUnknown) {
      const custom = $("cnt-qty-custom-name").value.trim();
      if (custom) ctx.desc = custom;
    }

    const totalQty = commitItemQty(ctx, qtyVal, qtyDupMode);
    closeQtyModal();
    showToast(`${ctx.sku} tersimpan (Qty: ${totalQty})`);

    if (reopenCamera) {
      openScanner();
    }
  }

  // ---------- Kamera Scanner Count ----------
  function setScanFeedback(text, isError = false) {
    const fb = $("cnt-scan-feedback");
    if (!fb) return;
    fb.textContent = text;
    fb.className = `px-3.5 py-2 rounded-xl border text-xs text-center truncate ${
      isError
        ? "bg-burgundy/10 border-burgundy text-burgundy font-semibold"
        : "bg-ivory border-beige text-ink font-medium"
    }`;
  }

  function updateScanModalStats() {
    const skuCount = new Set(items.map((i) => i.sku)).size;
    const totalQty = items.reduce((s, i) => s + i.qty, 0);
    const sub = $("cnt-scan-sub");
    if (sub) {
      const locInfo = settings.enableLocation && activeLocation ? ` • ${activeLocation}` : "";
      sub.textContent = `${skuCount} SKU • ${totalQty} Qty${locInfo}`;
    }
    $("cnt-scan-undo")?.classList.toggle("hidden", !lastAction);
  }

  async function openScanner() {
    lastScanCode = "";
    lastScanAt = 0;
    lastAnyAt = 0;
    isProcessing = false;

    const isFast = settings.scanMode === "fast";
    const stayOpen = isFast && !settings.autoCloseFastScan;
    $("cnt-scan-title").textContent = isFast ? "Scan Count Cepat (+1)" : "Scan untuk Input Qty";
    $("cnt-done-scanner").textContent = stayOpen ? "Selesai Scan" : "Batal";
    updateScanModalStats();
    setScanFeedback(
      stayOpen ? "Arahkan kamera, setiap scan otomatis +1..." : "Arahkan kamera ke barcode barang...",
      false
    );
    $("cnt-scanner-modal").classList.remove("hidden");

    try {
      scanner = new Html5Qrcode("cnt-qr-reader", {
        experimentalFeatures: { useBarCodeDetectorIfSupported: true },
      });
      await scanner.start(
        { facingMode: "environment" },
        { fps: 12, qrbox: { width: 260, height: 140 } },
        async (decodedText) => {
          const code = String(decodedText || "").trim();
          const now = Date.now();
          if (!code || isProcessing) return;
          if (code === lastScanCode && now - lastScanAt < settings.cooldownMs) return;
          if (now - lastAnyAt < 650) return;

          isProcessing = true;
          lastScanCode = code;
          lastScanAt = now;
          lastAnyAt = now;

          try {
            await processCode(code, true);
          } finally {
            isProcessing = false;
          }
        }
      );
    } catch (_) {
      showToast("Gagal membuka kamera. Pastikan izin kamera aktif.");
      await closeScanner();
    }
  }

  async function closeScanner() {
    if (scanner) {
      try {
        await scanner.stop();
        scanner.clear();
      } catch (_) {}
      scanner = null;
    }
    $("cnt-scanner-modal").classList.add("hidden");
  }

  // ---------- Render Daftar & Statistik ----------
  function getDisplayRows() {
    let rows = items;

    if (groupBySku) {
      const map = new Map();
      items.forEach((it) => {
        const cur = map.get(it.sku);
        if (cur) {
          cur.qty += it.qty;
          if (it.location && !cur.locations.includes(it.location)) cur.locations.push(it.location);
        } else {
          map.set(it.sku, {
            ...it,
            locations: it.location ? [it.location] : [],
          });
        }
      });
      rows = Array.from(map.values());
    }

    const kw = filterText.trim().toLowerCase();
    if (kw) {
      rows = rows.filter(
        (r) =>
          r.sku.toLowerCase().includes(kw) ||
          r.barcode.toLowerCase().includes(kw) ||
          r.desc.toLowerCase().includes(kw) ||
          (r.location || "").toLowerCase().includes(kw)
      );
    }
    return rows;
  }

  function renderList() {
    const skuCount = new Set(items.map((i) => i.sku)).size;
    const totalQty = items.reduce((s, i) => s + i.qty, 0);
    const totalValue = items.reduce((s, i) => s + i.qty * (Number(i.price) || 0), 0);

    $("cnt-stat-sku").textContent = skuCount.toLocaleString("id-ID");
    $("cnt-stat-qty").textContent = totalQty.toLocaleString("id-ID");
    $("cnt-stat-value").textContent = formatRupiah(totalValue);
    $("cnt-btn-undo").classList.toggle("hidden", !lastAction);

    const hasLocations = items.some((i) => i.location);
    const groupBtn = $("cnt-btn-group-toggle");
    groupBtn.classList.toggle("hidden", !hasLocations);
    groupBtn.textContent = groupBySku ? "Tampil: Gabung SKU" : "Tampil: Per Lokasi";

    const rows = getDisplayRows();
    $("cnt-list-badge").textContent = `${rows.length} baris`;
    const container = $("cnt-list-container");
    container.innerHTML = "";

    if (!rows.length) {
      container.innerHTML = `
        <div class="card-editorial p-8 text-center text-sm text-warmgray">
          ${items.length ? "Tidak ada item yang cocok dengan filter." : "Belum ada barang yang dihitung. Tekan <strong>Scan</strong> atau ketik SKU untuk mulai menghitung."}
        </div>
      `;
      return;
    }

    rows.forEach((item) => {
      const card = document.createElement("div");
      card.className = "card-editorial p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3";

      const locLabel = groupBySku
        ? item.locations && item.locations.length
          ? item.locations.join(", ")
          : ""
        : item.location;

      const subtotalHtml =
        settings.showValue && item.price > 0
          ? `<span class="text-warmgray">• ${formatRupiah(item.price * item.qty)}</span>`
          : "";

      card.innerHTML = `
        <div class="min-w-0 space-y-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="px-2.5 py-0.5 rounded-full bg-beige text-[11px] font-bold text-ink tabular-nums">${esc(item.sku)}</span>
            ${item.isUnknown ? `<span class="px-2 py-0.5 rounded-full bg-burgundy/15 text-[10px] font-bold text-burgundy">Tidak Terdaftar</span>` : ""}
            ${locLabel ? `<span class="px-2.5 py-0.5 rounded-full bg-ivory border border-beige text-[11px] font-semibold text-burgundy">${esc(locLabel)}</span>` : ""}
          </div>
          <p class="font-display font-bold text-sm text-ink leading-snug line-clamp-2">${esc(item.desc)}</p>
          <p class="text-[11px] text-warmgray tabular-nums">
            BC: ${esc(item.barcode)} ${subtotalHtml} • ${formatDateTime(item.updatedAt)}
          </p>
        </div>

        <div class="flex items-center justify-between sm:justify-end gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-beige">
          ${
            groupBySku
              ? `<span class="px-4 py-1.5 rounded-full bg-burgundy/10 text-burgundy font-display font-extrabold text-sm tabular-nums">${item.qty} pcs</span>`
              : `
            <div class="flex items-center gap-1.5">
              <button type="button" class="cnt-dec w-8 h-8 rounded-full bg-ivory border border-beige text-sm font-bold text-ink hover:border-burgundy">-</button>
              <button type="button" class="cnt-edit-qty min-w-[46px] px-2.5 py-1 rounded-full bg-burgundy/10 text-burgundy font-display font-extrabold text-sm tabular-nums" title="Ketuk untuk ubah angka">${item.qty}</button>
              <button type="button" class="cnt-inc w-8 h-8 rounded-full bg-ivory border border-beige text-sm font-bold text-ink hover:border-burgundy">+</button>
            </div>
            <button type="button" class="cnt-del w-8 h-8 rounded-full bg-ivory border border-beige flex items-center justify-center text-warmgray hover:text-burgundy" title="Hapus baris">
              <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
            </button>
          `
          }
        </div>
      `;

      if (!groupBySku) {
        card.querySelector(".cnt-dec").onclick = () => {
          const target = items.find((i) => i.key === item.key);
          if (!target) return;
          if (target.qty > 1) {
            target.qty--;
            target.updatedAt = new Date().toISOString();
          } else {
            items = items.filter((i) => i.key !== item.key);
          }
          saveItems();
          renderList();
        };

        card.querySelector(".cnt-inc").onclick = () => {
          const target = items.find((i) => i.key === item.key);
          if (!target) return;
          target.qty++;
          target.updatedAt = new Date().toISOString();
          saveItems();
          renderList();
        };

        card.querySelector(".cnt-edit-qty").onclick = () => {
          const val = prompt(`Ubah Qty untuk ${item.sku}:`, String(item.qty));
          if (val === null) return;
          const num = parseInt(val, 10);
          if (!num || num < 1) return showToast("Qty harus angka minimal 1.");
          const target = items.find((i) => i.key === item.key);
          if (target) {
            target.qty = num;
            target.updatedAt = new Date().toISOString();
            saveItems();
            renderList();
          }
        };

        card.querySelector(".cnt-del").onclick = () => {
          items = items.filter((i) => i.key !== item.key);
          saveItems();
          renderList();
        };
      }

      container.appendChild(card);
    });

    if (window.lucide) window.lucide.createIcons();
  }

  // ---------- Ekspor Output: Excel (.xlsx), CSV (.csv), Salin Teks WA ----------
  function buildExportTable() {
    const includeLoc = settings.enableLocation || items.some((i) => i.location);
    const headers = ["No"];
    if (includeLoc) headers.push("Lokasi");
    headers.push("SKU", "Barcode", "Deskripsi", "Status", "Qty");
    if (settings.exportIncludePrice) headers.push("Harga", "Subtotal");
    if (settings.exportIncludeTime) headers.push("Waktu");

    const source = groupBySku ? getDisplayRows() : items;
    const rows = source.map((it, idx) => {
      const locVal = groupBySku ? (it.locations || []).join(", ") : it.location || "-";
      const row = [idx + 1];
      if (includeLoc) row.push(locVal);
      row.push(
        String(it.sku),
        String(it.barcode),
        String(it.desc),
        it.isUnknown ? "Tidak Terdaftar" : "Master",
        Number(it.qty)
      );
      if (settings.exportIncludePrice) {
        row.push(Number(it.price) || 0, (Number(it.price) || 0) * Number(it.qty));
      }
      if (settings.exportIncludeTime) {
        row.push(formatDateTime(it.updatedAt));
      }
      return row;
    });

    return { headers, rows };
  }

  function fileStamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  }

  function exportExcel() {
    const { headers, rows } = buildExportTable();
    const aoa = [headers, ...rows];

    // Gunakan SheetJS untuk file .xlsx asli (jaga leading zero sebagai teks)
    if (window.XLSX) {
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      const skuCol = headers.indexOf("SKU");
      const bcCol = headers.indexOf("Barcode");
      for (let r = 1; r < aoa.length; r++) {
        [skuCol, bcCol].forEach((c) => {
          if (c < 0) return;
          const ref = XLSX.utils.encode_cell({ r, c });
          if (ws[ref]) {
            ws[ref].t = "s";
            ws[ref].v = String(ws[ref].v);
          }
        });
      }
      ws["!cols"] = headers.map((h) => ({
        wch: h === "Deskripsi" ? 36 : h === "Barcode" ? 20 : h === "Waktu" ? 16 : 14,
      }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Hasil Count");
      XLSX.writeFile(wb, `count-barang-${fileStamp()}.xlsx`);
      showToast("File Excel (.xlsx) berhasil diunduh.");
      return;
    }

    // Fallback offline jika SheetJS belum ter-cache: HTML .xls dengan proteksi leading zero
    const htmlRows = aoa
      .map((row, rIdx) => {
        const tag = rIdx === 0 ? "th" : "td";
        return (
          "<tr>" +
          row
            .map((cell, cIdx) => {
              const isCode = headers[cIdx] === "SKU" || headers[cIdx] === "Barcode";
              const style = isCode ? ' style="mso-number-format:\'\\@\';"' : "";
              return `<${tag}${style}>${esc(cell)}</${tag}>`;
            })
            .join("") +
          "</tr>"
        );
      })
      .join("");

    const blob = new Blob(
      [`\uFEFF<html><head><meta charset="UTF-8"></head><body><table border="1">${htmlRows}</table></body></html>`],
      { type: "application/vnd.ms-excel;charset=utf-8;" }
    );
    triggerDownload(blob, `count-barang-${fileStamp()}.xls`);
    showToast("File Excel (.xls) berhasil diunduh.");
  }

  function exportCsv() {
    const { headers, rows } = buildExportTable();
    const csvCell = (val, isCode) => {
      const s = String(val ?? "").replace(/"/g, '""');
      // Cegah Excel menghilangkan leading zero saat membuka CSV
      if (isCode && /^0\d+/.test(s)) return `="${s}"`;
      return `"${s}"`;
    };

    const lines = [
      headers.map((h) => csvCell(h, false)).join(","),
      ...rows.map((row) =>
        row
          .map((val, cIdx) => csvCell(val, headers[cIdx] === "SKU" || headers[cIdx] === "Barcode"))
          .join(",")
      ),
    ];

    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    triggerDownload(blob, `count-barang-${fileStamp()}.csv`);
    showToast("File CSV berhasil diunduh.");
  }

  async function copyWhatsappText() {
    const source = groupBySku ? getDisplayRows() : items;
    const skuCount = new Set(items.map((i) => i.sku)).size;
    const totalQty = items.reduce((s, i) => s + i.qty, 0);
    const totalValue = items.reduce((s, i) => s + i.qty * (Number(i.price) || 0), 0);

    const lines = [
      `*HASIL COUNT BARANG*`,
      `Waktu: ${formatDateTime()}`,
      `Total: *${skuCount} SKU* | *${totalQty} Qty*${settings.exportIncludePrice ? ` | *${formatRupiah(totalValue)}*` : ""}`,
      `────────────────────`,
    ];

    source.forEach((it, idx) => {
      const locTag = groupBySku
        ? it.locations && it.locations.length
          ? `[${it.locations.join(", ")}] `
          : ""
        : it.location
          ? `[${it.location}] `
          : "";
      const unknownTag = it.isUnknown ? " *(Tidak Terdaftar)*" : "";
      const priceTag = settings.exportIncludePrice && it.price > 0 ? ` | ${formatRupiah(it.price * it.qty)}` : "";
      lines.push(`${idx + 1}. ${locTag}*${it.sku}* — ${it.desc}${unknownTag}`);
      lines.push(`   Qty: *${it.qty}*${priceTag}`);
    });

    const text = lines.join("\n");
    try {
      await navigator.clipboard.writeText(text);
    } catch (_) {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    showToast("Teks format WhatsApp berhasil disalin!");
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function handleExport() {
    if (!items.length) return showToast("Daftar count masih kosong.");
    const fmt = $("cnt-export-format").value;
    settings.exportFormat = fmt;
    saveSettings();

    if (fmt === "xlsx") exportExcel();
    else if (fmt === "csv") exportCsv();
    else copyWhatsappText();
  }

  // ---------- Modal Pengaturan ----------
  function openSettingsModal() {
    $("set-scan-mode").value = settings.scanMode;
    $("set-cooldown").value = String(settings.cooldownMs);
    $("set-dup-action").value = settings.duplicateAction;
    $("set-enable-loc").checked = settings.enableLocation;
    $("set-allow-unknown").checked = settings.allowUnknown;
    $("set-show-value").checked = settings.showValue;
    $("set-sound").checked = settings.soundEnabled;
    $("set-exp-price").checked = settings.exportIncludePrice;
    $("set-exp-time").checked = settings.exportIncludeTime;
    $("cnt-settings-modal").classList.remove("hidden");
    $("set-auto-close").checked = settings.autoCloseFastScan;
  }

  function saveSettingsFromModal() {
    settings = {
      ...settings,
      scanMode: $("set-scan-mode").value,
      cooldownMs: Number($("set-cooldown").value) || 1500,
      duplicateAction: $("set-dup-action").value,
      enableLocation: $("set-enable-loc").checked,
      allowUnknown: $("set-allow-unknown").checked,
      showValue: $("set-show-value").checked,
      soundEnabled: $("set-sound").checked,
      exportIncludePrice: $("set-exp-price").checked,
      exportIncludeTime: $("set-exp-time").checked,
      autoCloseFastScan: $("set-auto-close").checked,
    };
    saveSettings();
    applySettingsToUI();
    $("cnt-settings-modal").classList.add("hidden");
    showToast("Pengaturan Count disimpan.");
  }

  // ---------- Inisialisasi ----------
  function init() {
    if (!$("view-count")) return;
    mountUI();

    // Sakelar mode cepat di header Count
    $("cnt-mode-fast").onclick = () => {
      settings.scanMode = "fast";
      saveSettings();
      applySettingsToUI();
    };
    $("cnt-mode-qty").onclick = () => {
      settings.scanMode = "qty";
      saveSettings();
      applySettingsToUI();
    };

    // Input lokasi opsional
    $("cnt-location-input").oninput = (e) => {
      activeLocation = e.target.value;
      $("cnt-clear-loc").classList.toggle("hidden", !activeLocation);
      renderLocationChips();
    };
    $("cnt-clear-loc").onclick = () => {
      activeLocation = "";
      $("cnt-location-input").value = "";
      $("cnt-clear-loc").classList.add("hidden");
      renderLocationChips();
    };

    // Input manual & kamera
    $("cnt-manual-form").onsubmit = async (e) => {
      e.preventDefault();
      const input = $("cnt-code-input");
      const val = input.value.trim();
      if (!val) return;
      input.value = "";
      await processCode(val, false);
    };
    $("cnt-btn-scan").onclick = openScanner;
    $("cnt-close-scanner").onclick = closeScanner;
    $("cnt-done-scanner").onclick = closeScanner;
    $("cnt-scan-undo").onclick = undoLastAction;

    // Modal Input Qty
    $("cnt-qty-close").onclick = closeQtyModal;
    $("cnt-dup-add").onclick = () => {
      qtyDupMode = "add";
      updateDupButtons();
    };
    $("cnt-dup-replace").onclick = () => {
      qtyDupMode = "replace";
      updateDupButtons();
    };
    $("cnt-qty-minus").onclick = () => {
      const el = $("cnt-qty-input");
      el.value = String(Math.max(1, (parseInt(el.value, 10) || 1) - 1));
    };
    $("cnt-qty-plus").onclick = () => {
      const el = $("cnt-qty-input");
      el.value = String((parseInt(el.value, 10) || 0) + 1);
    };
    document.querySelectorAll(".cnt-qadd").forEach((btn) => {
      btn.onclick = () => {
        const el = $("cnt-qty-input");
        el.value = String((parseInt(el.value, 10) || 0) + Number(btn.dataset.quickAdd));
      };
    });
    $("cnt-qty-save").onclick = () => saveQtyModal(false);
    $("cnt-qty-save-scan").onclick = () => saveQtyModal(true);

    // Ekspor, Undo, Reset, Filter & Pengelompokan
    $("cnt-export-format").onchange = () => {
      settings.exportFormat = $("cnt-export-format").value;
      saveSettings();
      updateExportButtonLabel();
    };
    $("cnt-btn-export").onclick = handleExport;
    $("cnt-btn-undo").onclick = undoLastAction;

    $("cnt-btn-reset").onclick = () => {
      if (!items.length) return showToast("Daftar count sudah kosong.");
      $("cnt-reset-modal").classList.remove("hidden");
    };
    $("cnt-reset-cancel").onclick = () => $("cnt-reset-modal").classList.add("hidden");
    $("cnt-reset-confirm").onclick = () => {
      items = [];
      lastAction = null;
      saveItems();
      renderList();
      $("cnt-reset-modal").classList.add("hidden");
      showToast("Semua data count berhasil direset.");
    };

    $("cnt-filter-input").oninput = (e) => {
      filterText = e.target.value;
      renderList();
    };
    $("cnt-btn-group-toggle").onclick = () => {
      groupBySku = !groupBySku;
      renderList();
    };

    // Pengaturan
    $("cnt-btn-settings").onclick = openSettingsModal;
    $("cnt-settings-close").onclick = () => $("cnt-settings-modal").classList.add("hidden");
    $("cnt-settings-save").onclick = saveSettingsFromModal;
    $("cnt-settings-reset").onclick = () => {
      settings = { ...DEFAULT_SETTINGS };
      saveSettings();
      openSettingsModal();
      applySettingsToUI();
      showToast("Pengaturan dikembalikan ke default.");
    };

    applySettingsToUI();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
