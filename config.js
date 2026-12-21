window.APP_CONFIG = {
  APP_NAME: "Katalog Master",
  // Ganti dengan username/nama-repo GitHub Anda
  GITHUB_REPO: "toys325/app",
  DATA_BRANCH: "master-data",
  // Ganti dengan URL Cloudflare Worker Anda dari Tahap 2
  WORKER_URL: "https://katalog-master-relay.toys325.workers.dev",
  // Jumlah baris per batch saat simpan ke IndexedDB (aman untuk ratusan ribu baris)
  IDB_BATCH_SIZE: 3000,
};
