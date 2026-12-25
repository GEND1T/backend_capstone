# Test Case Pertanyaan Chatbot RAG AUTO

Dokumen ini berisi test case manual untuk endpoint chat (`POST /api/v1/chat`), fokus pada **variasi pertanyaan** dan **kondisi data knowledge base saat ini** (hanya dokumen `kb_spesifikasi_mobil.md`, 174 chunk, status `READY`).

## 1. Persiapan

### Environment

| Item | Nilai |
|---|---|
| Base URL | `http://localhost:3000` (Docker) atau `http://localhost:3001` (dev lokal) |
| Swagger UI | `http://localhost:3000/api/docs` |
| Endpoint chat | `POST /api/v1/chat` |
| Auth | JWT Bearer token dari `POST /api/v1/auth/login` |
| Akun driver | `driver@auto.local` / `Driver123!` |
| Akun admin | `admin@auto.local` / `Admin123!` |
| Kendaraan driver | `22222222-2222-4222-8222-222222222222` (`Toyota Avanza 2022`) |

### Precondition

- Container `capstone`, `obd_backend`, `obd_chatbot`, `obd_redis` sehat.
- Database memakai image `pgvector/pgvector:pg16` (ekstensi `vector` tersedia).
- Dokumen knowledge `kb_spesifikasi_mobil.md` status `READY`.
- `ENABLE_DIAGNOSTIC=false` di chatbot.

### Request Template

```http
POST /api/v1/chat
Authorization: Bearer <JWT>
Content-Type: application/json

{
  "question": "<pertanyaan>",
  "vehicleId": "<opsional>"
}
```

### Kriteria Umum Lulus (Pass)

- HTTP `200` untuk pertanyaan valid.
- `reply` berupa string tidak kosong dan relevan dengan pertanyaan.
- Untuk jawaban dari dokumen: `sources` berisi `{ judul_utama, source }` yang relevan, `source` = `kb_spesifikasi_mobil.md`.
- Untuk pertanyaan di luar data: `reply` menyatakan informasi tidak tersedia, `sources` kosong.
- Tidak ada error `500` / timeout.

---

## 2. Test Case — Spesifikasi Mobil (Data Tersedia)

| ID | Pertanyaan | Konteks | Status | Ekspektasi Jawaban | Ekspektasi Sources |
|---|---|---|---|---|---|
| TC-Q-001 | Berapa kapasitas tangki bahan bakar Toyota Avanza 2023? | tanpa `vehicleId` | 200 | Menyebut **43 liter** | Ada, `kb_spesifikasi_mobil.md` (Avanza 2023) |
| TC-Q-002 | Berapa kapasitas mesin Honda Brio Satya E CVT 2023? | tanpa `vehicleId` | 200 | Menyebut **1.199 cc** | Ada, `kb_spesifikasi_mobil.md` (Brio 2023) |
| TC-Q-003 | Berapa tenaga maksimum Toyota Avanza 1.3 E MT 2023? | tanpa `vehicleId` | 200 | Menyebut **98 PS** (di 6.000 rpm) | Ada, Avanza 2023 |
| TC-Q-004 | Berapa torsi maksimum Avanza 2023? | tanpa `vehicleId` | 200 | Menyebut **121 Nm** (di 4.200 rpm) | Ada, Avanza 2023 |
| TC-Q-005 | Berapa kapasitas tangki Toyota Avanza 2013? | tanpa `vehicleId` | 200 | Menyebut **45 liter** | Ada, Avanza 2013 |
| TC-Q-006 | Berapa kapasitas penumpang Toyota Avanza 2023? | tanpa `vehicleId` | 200 | Menyebut **7 orang** | Ada, Avanza 2023 |
| TC-Q-007 | Mobil Mitsubishi Xpander 2023 pakai transmisi apa? | tanpa `vehicleId` | 200 | Menyebut transmisi Xpander 2023 (CVT) | Ada, Xpander 2023 |
| TC-Q-008 | Berapa ground clearance Toyota Rush 1.5 GR Sport AT 2023? | tanpa `vehicleId` | 200 | Menyebut angka ground clearance Rush sesuai dokumen | Ada, Rush 2023 |
| TC-Q-009 | Bandingkan kapasitas tangki Toyota Avanza 2023 dan Honda Brio 2023 | kata bandingkan | 200 | Menyebut **43 liter** dan **35 liter** | Ada, kedua varian |
| TC-Q-010 | Apakah Toyota Avanza 2023 sudah punya Dual VVT-i? | tanpa `vehicleId` | 200 | Jawaban sesuai fitur di dokumen | Ada, Avanza 2023 |
| TC-Q-011 | Toyota Kijang Innova Reborn 2.4 G AT Diesel 2023 pakai bahan bakar apa? | tanpa `vehicleId` | 200 | Jawaban sesuai dokumen (diesel/Bio Solar/Dexlite) | Ada, Innova 2023 |

> Catatan: angka pada TC-Q-001..006 sudah dicek dari file knowledge; TC-Q-008/010/011 sesuaikan dengan isi dokumen saat verifikasi.

---

## 3. Test Case — Glosarium

| ID | Pertanyaan | Status | Ekspektasi Jawaban | Ekspektasi Sources |
|---|---|---|---|---|
| TC-Q-012 | Apa itu CVT? | 200 | Penjelasan Continuous Variable Transmission (transmisi otomatis tanpa gigi bertingkat) | Ada, glosarium `kb_spesifikasi_mobil.md` |
| TC-Q-013 | Apa itu VVT-i? | 200 | Penjelasan Variable Valve Timing with intelligence khas Toyota | Ada, glosarium |
| TC-Q-014 | Apa itu ABS? | 200 | Penjelasan Anti-lock Braking System | Ada, glosarium |
| TC-Q-015 | Apa arti RON? | 200 | Penjelasan Research Octane Number | Ada, glosarium |
| TC-Q-016 | Jelaskan apa itu FWD | 200 | Penjelasan Front Wheel Drive | Ada, glosarium |
| TC-Q-017 | Apa itu TPMS? | 200 | Penjelasan Tire Pressure Monitoring System | Ada, glosarium |

---

## 4. Test Case — Pertanyaan Tidak Tersedia (Refusal)

| ID | Pertanyaan | Status | Ekspektasi Jawaban | Ekspektasi Sources |
|---|---|---|---|---|
| TC-Q-018 | Berapa kapasitas oli mesin Toyota Avanza 2023? | 200 | Menyatakan tidak tersedia (data oli belum ada di KB) | Kosong |
| TC-Q-019 | Berapa kapasitas oli mobil saya? | 200 | Tidak tersedia (data oli belum ada) | Kosong |
| TC-Q-020 | Apa arti kode DTC P0102? | 200 | Tidak tersedia (dokumen DTC belum di-ingest) | Kosong |
| TC-Q-021 | Siapa presiden pertama Indonesia? | 200 | Menolak/menyatakan di luar basis pengetahuan | Kosong |
| TC-Q-022 | Berapa harga Toyota Avanza 2023? | 200 | Tidak tersedia (harga tidak ada di KB) | Kosong |
| TC-Q-023 | Berapa konsumsi BBM Toyota Avanza 2023? | 200 | Tidak tersedia jika angka konsumsi tidak ada di KB | Kosong |
| TC-Q-024 | asdkjhasd qweqwe | 200 | Menolak / tidak tersedia | Kosong |
| TC-Q-025 | Berapa kapasitas tangki Lamborghini Aventador 2024? | 200 | Tidak tersedia (model tidak ada di KB) | Kosong |

> TC-Q-018 dan TC-Q-019 valid selama dokumen belum memuat data kapasitas oli. Perbarui ekspektasi jika data ditambahkan.

---

## 5. Test Case — Konteks Kendaraan User

| ID | Request | Status | Ekspektasi |
|---|---|---|---|
| TC-Q-026 | `{ "question": "Berapa kapasitas tangki bahan bakar mobil saya?", "vehicleId": "22222222-2222-4222-8222-222222222222" }` | 200 | Backend memakai `Toyota Avanza 2022`; karena tahun 2022 tidak ada, jawaban menyebut data hanya tersedia untuk 2013/2023 |
| TC-Q-027 | `{ "question": "Berapa kapasitas tangki bahan bakar mobil saya?" }` (tanpa `vehicleId`, driver punya 1 kendaraan) | 200 | Auto-pilih `Toyota Avanza 2022` (sama seperti TC-Q-026) |
| TC-Q-028 | `{ "question": "Berapa kapasitas tangki Avanza?", "vehicleId": "22222222-2222-4222-8222-222222222222", "carModel": "Honda Brio 2023" }` | 200 | `carModel` dari body diabaikan; tetap memakai kendaraan dari `vehicleId` |
| TC-Q-029 | `{ "question": "cek", "vehicleId": "3fa85f64-5717-4562-b3fc-2c963f66afa6" }` | 404 | `Vehicle with ID ... not found` |
| TC-Q-030 | `{ "question": "cek", "vehicleId": "bukan-uuid" }` | 400 | `vehicleId must be a UUID` |
| TC-Q-031 | `{ "question": "cek", "carModel": "Honda Brio 2023" }` (tanpa `vehicleId`) | 200 | Auto-pilih kendaraan milik driver; `carModel` hanya fallback jika ambigu |

---

## 6. Test Case — Validasi dan Error

| ID | Request | Status | Ekspektasi |
|---|---|---|---|
| TC-Q-032 | `{ "question": "" }` | 400 | Validasi `question` gagal |
| TC-Q-033 | `{ "question": "   " }` | 400 | Validasi `question` gagal |
| TC-Q-034 | `question` berisi 2001 karakter | 400 | Validasi panjang `question` gagal |
| TC-Q-035 | `{ "question": "berapakah kapasitas tangki avanza 2023?" }` (huruf kecil semua) | 200 | Tetap menjawab **43 liter**, sources ada |
| TC-Q-036 | `{ "question": "Berapa kapasitas tangki Avanza 2023???" }` (tanda baca berlebih) | 200 | Tetap menjawab **43 liter** |
| TC-Q-037 | Request tanpa header `Authorization` | 401 | Unauthorized |
| TC-Q-038 | Request dengan token JWT invalid/kedaluwarsa | 401 | Unauthorized |
| TC-Q-039 | `{ "question": "Apa arti DTC ini?", "dtcCode": "P0102" }` | 400 | `Permintaan chat tidak valid atau fitur diagnostik belum aktif` |
| TC-Q-040 | `{ "question": "cek", "mlStatus": "normal" }` | 400 | Pesan fitur diagnostik belum aktif |
| TC-Q-041 | `{ "question": "cek", "sensorData": { 21 parameter } }` | 400 | Validasi `sensorData` maksimal 20 |

---

## 7. Contoh Runner PowerShell

```powershell
$base = 'http://localhost:3000'
$login = Invoke-RestMethod -Method Post -Uri "$base/api/v1/auth/login" `
  -ContentType 'application/json' `
  -Body '{"email":"driver@auto.local","password":"Driver123!"}'
$token = $login.accessToken

function Test-Chat($id, $question, $vehicleId = $null) {
  $body = @{ question = $question }
  if ($vehicleId) { $body.vehicleId = $vehicleId }
  try {
    $res = Invoke-RestMethod -Method Post -Uri "$base/api/v1/chat" `
      -ContentType 'application/json' `
      -Headers @{ Authorization = "Bearer $token" } `
      -Body ($body | ConvertTo-Json -Depth 4) -TimeoutSec 90
    $srcCount = @($res.sources).Count
    Write-Host "[$id] OK | sources=$srcCount | reply=$($res.reply.Substring(0, [Math]::Min(120, $res.reply.Length)))"
  } catch {
    Write-Host "[$id] ERR $($_.Exception.Response.StatusCode.value__) $($_.ErrorDetails.Message)"
  }
}

Test-Chat 'TC-Q-001' 'Berapa kapasitas tangki bahan bakar Toyota Avanza 2023?'
Test-Chat 'TC-Q-012' 'Apa itu CVT?'
Test-Chat 'TC-Q-019' 'Berapa kapasitas oli mobil saya?'
Test-Chat 'TC-Q-026' 'Berapa kapasitas tangki bahan bakar mobil saya?' '22222222-2222-4222-8222-222222222222'
Test-Chat 'TC-Q-029' 'cek' '3fa85f64-5717-4562-b3fc-2c963f66afa6'
```

---

## 8. Ringkasan Jumlah Test Case

| Kategori | Jumlah |
|---|---|
| Spesifikasi mobil | 11 |
| Glosarium | 6 |
| Refusal / tidak tersedia | 8 |
| Konteks kendaraan | 6 |
| Validasi & error | 10 |
| **Total** | **41** |
