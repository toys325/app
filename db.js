const DB_NAME = "KatalogMasterDB";
const DB_VERSION = 1;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains("products")) {
        const pStore = db.createObjectStore("products", { keyPath: "sku" });
        pStore.createIndex("by_brand", "brand", { unique: false });
      }
      if (!db.objectStoreNames.contains("barcodes")) {
        const bStore = db.createObjectStore("barcodes", { keyPath: "barcode" });
        bStore.createIndex("by_sku", "sku", { unique: false });
        bStore.createIndex("by_norm", "norm", { unique: false });
      }
      if (!db.objectStoreNames.contains("meta")) {
        db.createObjectStore("meta", { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function normalizeBarcode(code) {
  return String(code || "").trim().replace(/^0+/, "") || "0";
}

function formatMasterDate(ddmmyy) {
  if (!ddmmyy || ddmmyy.length !== 6 || ddmmyy === "000000") return "Belum ada data";
  const months = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  const dd = ddmmyy.slice(0, 2);
  const mm = parseInt(ddmmyy.slice(2, 4), 10) - 1;
  const yy = "20" + ddmmyy.slice(4, 6);
  return `${dd} ${months[mm] || ddmmyy.slice(2, 4)} ${yy}`;
}

async function writeBatch(db, storeName, items) {
  if (!items.length) return;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);
    for (let i = 0; i < items.length; i++) {
      store.put(items[i]);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function clearStore(db, storeName) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getMeta(key) {
  const db = await openDB();
  return new Promise((resolve) => {
    const tx = db.transaction("meta", "readonly");
    const req = tx.objectStore("meta").get(key);
    req.onsuccess = () => resolve(req.result ? req.result.value : null);
    req.onerror = () => resolve(null);
  });
}

async function setMeta(db, key, value) {
  return writeBatch(db, "meta", [{ key, value }]);
}

// Ekstrak teks producta & productb dari Blob master.zip
async function extractAhiFromZip(zipBlob, onProgress) {
  onProgress?.("Membuka master.zip...", 8);
  const zip = await JSZip.loadAsync(zipBlob);
  let fileA = null;
  let fileB = null;
  let dateCode = "000000";

  zip.forEach((relativePath, entry) => {
    if (entry.dir) return;
    const name = relativePath.split("/").pop();
    const matchA = name.match(/^producta(\d{6})\.ahi$/i);
    const matchB = name.match(/^productb(\d{6})\.ahi$/i);
    if (matchA) {
      fileA = entry;
      dateCode = matchA[1];
    } else if (matchB) {
      fileB = entry;
      if (dateCode === "000000") dateCode = matchB[1];
    }
  });

  if (!fileA) {
    throw new Error("File productaDDMMYY.ahi tidak ditemukan di dalam master.zip");
  }

  onProgress?.("Membaca file producta...", 18);
  const textA = await fileA.async("string");
  onProgress?.("Membaca file productb...", 26);
  const textB = fileB ? await fileB.async("string") : "";

  return { textA, textB, dateCode };
}

// Parse & simpan ke IndexedDB secara streaming per batch agar ringan di HP
async function importAhiTexts(textA, textB, dateCode, onProgress) {
  const db = await openDB();
  const batchSize = window.APP_CONFIG?.IDB_BATCH_SIZE || 3000;

  onProgress?.("Membersihkan database lama...", 30);
  await clearStore(db, "products");
  await clearStore(db, "barcodes");

  // 1. Proses producta
  let skuCount = 0;
  let barcodeCount = 0;
  let pBatch = [];
  let bBatch = [];
  let pos = 0;
  const lenA = textA.length;

  while (pos < lenA) {
    let next = textA.indexOf("\n", pos);
    if (next === -1) next = lenA;
    const line = textA.slice(pos, next).trim();
    pos = next + 1;

    if (!line) continue;
    const cols = line.split("|");
    const sku = (cols[0] || "").trim();
    if (!sku) continue;

    const desc1 = (cols[1] || "").trim();
    const desc2 = (cols[2] || "").trim();
    const desc = desc2 ? `${desc1} ${desc2}` : desc1;
    const price = parseInt(cols[3], 10) || 0;
    const primaryBarcode = (cols[16] || "").trim();
    const brand = (cols[24] || "").trim() || "-";
    const dept = (cols[6] || "").trim() || "-";

    pBatch.push({
      sku,
      skuUpper: sku.toUpperCase(),
      desc,
      descLower: desc.toLowerCase(),
      price,
      primaryBarcode,
      brand,
      dept,
    });
    skuCount++;

    if (primaryBarcode) {
      bBatch.push({
        barcode: primaryBarcode,
        norm: normalizeBarcode(primaryBarcode),
        sku,
      });
      barcodeCount++;
    }

    if (pBatch.length >= batchSize) {
      await writeBatch(db, "products", pBatch);
      pBatch = [];
      if (bBatch.length >= batchSize) {
        await writeBatch(db, "barcodes", bBatch);
        bBatch = [];
      }
      const pct = 30 + Math.round((pos / lenA) * 35);
      onProgress?.(`Menyimpan produk (${skuCount.toLocaleString("id-ID")} SKU)...`, pct);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  await writeBatch(db, "products", pBatch);
  await writeBatch(db, "barcodes", bBatch);
  pBatch = [];
  bBatch = [];

  // 2. Proses productb
  if (textB) {
    let posB = 0;
    const lenB = textB.length;
    while (posB < lenB) {
      let next = textB.indexOf("\n", posB);
      if (next === -1) next = lenB;
      const line = textB.slice(posB, next).trim();
      posB = next + 1;

      if (!line) continue;
      const sep = line.indexOf("|");
      if (sep === -1) continue;
      const sku = line.slice(0, sep).trim();
      const barcode = line.slice(sep + 1).trim();
      if (!sku || !barcode) continue;

      bBatch.push({
        barcode,
        norm: normalizeBarcode(barcode),
        sku,
      });
      barcodeCount++;

      if (bBatch.length >= batchSize) {
        await writeBatch(db, "barcodes", bBatch);
        bBatch = [];
        const pct = 65 + Math.round((posB / lenB) * 30);
        onProgress?.(`Menyimpan barcode (${barcodeCount.toLocaleString("id-ID")})...`, pct);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    await writeBatch(db, "barcodes", bBatch);
  }

  const meta = {
    date: dateCode,
    skuCount,
    barcodeCount,
    syncedAt: new Date().toISOString(),
  };
  await setMeta(db, "masterInfo", meta);
  onProgress?.("Selesai! Database lokal siap dipakai offline.", 100);
  return meta;
}

// Cari persis berdasarkan barcode (termasuk leading zero) atau SKU
async function findExactProduct(rawInput) {
  const q = String(rawInput || "").trim();
  if (!q) return null;
  const db = await openDB();

  // 1. Cek kecocokan persis di store barcodes
  let barcodeRec = await new Promise((resolve) => {
    const tx = db.transaction("barcodes", "readonly");
    const req = tx.objectStore("barcodes").get(q);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => resolve(null);
  });

  // 2. Jika tidak ketemu, cek versi tanpa leading zero
  if (!barcodeRec) {
    const norm = normalizeBarcode(q);
    barcodeRec = await new Promise((resolve) => {
      const tx = db.transaction("barcodes", "readonly");
      const req = tx.objectStore("barcodes").index("by_norm").get(norm);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  }

  const targetSku = barcodeRec ? barcodeRec.sku : q;

  // 3. Ambil detail produk dari store products
  let product = await new Promise((resolve) => {
    const tx = db.transaction("products", "readonly");
    const req = tx.objectStore("products").get(targetSku);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => resolve(null);
  });

  // Fallback jika huruf besar/kecil SKU berbeda
  if (!product && !barcodeRec) {
    product = await new Promise((resolve) => {
      const tx = db.transaction("products", "readonly");
      const req = tx.objectStore("products").get(targetSku.toUpperCase());
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  }

  if (!product) return null;

  const barcodes = await getBarcodesBySku(product.sku, product.primaryBarcode);
  return { ...product, barcodes, matchedCode: barcodeRec ? barcodeRec.barcode : product.sku };
}

// Ambil seluruh variasi barcode milik satu SKU (untuk tab Cetak Barcode)
async function getBarcodesBySku(sku, primaryBarcode = "") {
  const db = await openDB();
  const rows = await new Promise((resolve) => {
    const tx = db.transaction("barcodes", "readonly");
    const req = tx.objectStore("barcodes").index("by_sku").getAll(sku);
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => resolve([]);
  });

  const set = new Set();
  rows.forEach((r) => set.add(r.barcode));
  if (primaryBarcode) set.add(primaryBarcode);
  set.add(sku);
  return Array.from(set);
}

// Pencarian kata kunci deskripsi / potongan SKU (maksimal 30 hasil agar instan)
async function searchProductsByText(keyword, limit = 30) {
  const kw = String(keyword || "").trim().toLowerCase();
  if (kw.length < 2) return [];
  const db = await openDB();
  const results = [];

  return new Promise((resolve) => {
    const tx = db.transaction("products", "readonly");
    const req = tx.objectStore("products").openCursor();
    req.onsuccess = (e) => {
      const cursor = e.target.result;
      if (!cursor || results.length >= limit) {
        resolve(results);
        return;
      }
      const p = cursor.value;
      if (
        p.descLower.includes(kw) ||
        p.skuUpper.toLowerCase().includes(kw) ||
        p.brand.toLowerCase().includes(kw)
      ) {
        results.push(p);
      }
      cursor.continue();
    };
    req.onerror = () => resolve(results);
  });
}

window.MasterDB = {
  formatMasterDate,
  getMeta,
  extractAhiFromZip,
  importAhiTexts,
  findExactProduct,
  getBarcodesBySku,
  searchProductsByText,
};
