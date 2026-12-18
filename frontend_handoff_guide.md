# Frontend Handoff — AUTO Backend API & WebSocket Guide

Dokumen ini menjadi acuan integrasi Web Admin Dashboard **AUTO (OBD-II Engine Predictive Maintenance & Smart Vehicle Monitoring System)** dengan backend NestJS yang sudah selesai dibangun hingga **Fase 5**.

---

## Daftar Isi

1. [Setup Backend Lokal & Akun Seed](#1-setup-backend-lokal--akun-seed)
2. [Autentikasi, RBAC & Aturan Header](#2-autentikasi-rbac--aturan-header)
3. [Daftar Endpoint REST API (Web Admin Dashboard)](#3-daftar-endpoint-rest-api-web-admin-dashboard)
4. [Kontrak WebSocket Real-Time (`/telemetry`)](#4-kontrak-websocket-real-time-telemetry)
5. [Daftar Enum & Catatan Teknis Data (Frontend Gotchas)](#5-daftar-enum--catatan-teknis-data-frontend-gotchas)
6. [Panduan Uji Dashboard Tanpa Mobil Fisik](#6-panduan-uji-dashboard-tanpa-mobil-fisik)

---

## 1. Setup Backend Lokal & Akun Seed

### A. Menjalankan Server Backend

Pastikan **Docker Desktop** sudah berjalan, lalu jalankan perintah berikut di folder `backend/`:

```bash
cd backend
docker compose up -d      # Menyalakan PostgreSQL (port 5433) & Redis (port 6379)
npm install
npm run seed              # Mengisi akun Admin, Driver, dan 1 kendaraan dummy
npm run start:dev         # Menjalankan server NestJS (port 3000)
```

### B. Alamat Layanan Lokal

| Layanan | URL | Keterangan |
| :--- | :--- | :--- |
| **REST API Base URL** | `http://localhost:3000/api/v1` | Prefix global seluruh endpoint REST |
| **Swagger OpenAPI** | `http://localhost:3000/api/docs` | Dokumentasi interaktif & skema DTO lengkap |
| **WebSocket Namespace** | `http://localhost:3000/telemetry` | Streaming sensor live & notifikasi alert |

### C. Kredensial & Data Dummy (Hasil `npm run seed`)

| Entitas | Detail | UUID |
| :--- | :--- | :--- |
| **Akun Admin** | `admin@auto.local` / `Admin123!` | `00000000-0000-4000-8000-000000000001` |
| **Akun Driver** | `driver@auto.local` / `Driver123!` | `11111111-1111-4111-8111-111111111111` |
| **Kendaraan Uji** | `B 1234 OBD` — Toyota Avanza (2022) | `22222222-2222-4222-8222-222222222222` |

---

## 2. Autentikasi, RBAC & Aturan Header

Sistem kini dilindungi penuh secara global oleh `APP_GUARD` (`JwtAuthGuard` → `PermissionsGuard`) serta ABAC level record (`CaslAbilityFactory`) dan WebSocket guard pada `/telemetry`.

1. **Login & Payload User:** Kirim `POST /api/v1/auth/login` dengan `{ "email", "password" }`. Server membalas `{ accessToken, refreshToken, user }` (`accessToken` default `7d`, `refreshToken` default `30d` dengan *atomic rotation* dan *reuse detection*).
   - `user.role` (`"ADMIN"` atau `"DRIVER"`) tetap dipertahankan untuk kompatibilitas mundur aplikasi mobile (`AUTO-mobile`).
   - `user.isActive` (`boolean`), `user.roles` (`string[]`, mis. `["admin"]` atau `["driver"]`), dan `user.permissions` (`string[]`) disertakan pada `/auth/login`, `/auth/verify-email`, dan `/auth/me`.
   - Jika akun dinonaktifkan (`isActive: false`), server menolak login maupun request token aktif dengan `401 Unauthorized`.
   - Jika email belum diverifikasi, server membalas `403` dengan `{ "message": "...", "code": "EMAIL_NOT_VERIFIED" }`.
2. **Validasi Role/Permission di Frontend:** Dashboard admin sebaiknya memeriksa `user.roles.includes('admin')` (atau `user.permissions.includes('admin.view')`) dan tetap kompatibel dengan `user.role === 'ADMIN'`. Endpoint `/admin/*`, `/roles/*`, `/permissions/*`, dan daftar `/users` mengembalikan `403 Forbidden` jika diakses oleh `driver`.
3. **Isolasi Data Driver (ABAC `.own`):** Driver hanya dapat mengakses kendaraan, telemetri, DTC/alert, tiket perawatan, dan profil miliknya sendiri. Permintaan ke resource milik driver lain otomatis ditolak dengan `403 Forbidden`.
4. **Wajib Kirim Bearer Token di Semua Request:** Pasang header `Authorization: Bearer <ACCESS_TOKEN>` pada seluruh endpoint terlindungi (hanya `GET /api/v1` dan `/auth/{register,verify-email,resend-otp,login}` yang berstatus `@Public()`).

> Dokumentasi teknis lengkap arsitektur, daftar 47 permission, dan matriks RBAC/ABAC tersedia di [docs/RBAC_ABAC.md](./docs/RBAC_ABAC.md).

---

## 3. Daftar Endpoint REST API (Web Admin Dashboard)

Gunakan Swagger (`/api/docs`) untuk melihat skema lengkap request/response. Berikut pemetaan endpoint utama per halaman dashboard:

### A. Autentikasi

| Method & Path | Akses | Fungsi |
| :--- | :--- | :--- |
| `POST /auth/register` | Publik | Daftar akun DRIVER; mengirim OTP 6 digit ke email. Balasan `{ email, message }` — **belum ada token** |
| `POST /auth/verify-email` | Publik | Kirim `{ email, code }` (OTP 6 digit, berlaku 5 menit) → `{ accessToken, refreshToken, user }` |
| `POST /auth/resend-otp` | Publik | Kirim ulang OTP, jeda minimal 60 detik (`429` jika terlalu cepat) |
| `POST /auth/login` | Publik | Login dan dapatkan `accessToken`, `refreshToken` + objek `user` |
| `POST /auth/refresh` | Publik | Kirim `{ refreshToken }` → rotasi token atomik `{ accessToken, refreshToken, user }` (`401` jika kedaluwarsa/dicabut/terjadi reuse) |
| `POST /auth/logout` | Bearer | Kirim `{ refreshToken }` → cabut refresh token sesi saat ini secara idempoten |
| `POST /auth/logout-all` | Bearer | Cabut seluruh refresh token aktif milik user di semua perangkat (`revokedCount`) |
| `GET /auth/me` | Bearer | Ambil profil sesi aktif (untuk verifikasi token saat *reload*) |

### B. Dashboard Overview & Analitik (`AdminDashboardModule`)

| Method & Path | Query Params | Fungsi & Output Utama |
| :--- | :--- | :--- |
| `GET /admin/overview` | — | KPI armada: `totalVehicles`, `totalDrivers`, `onlineVehicles`, `offlineVehicles`, `healthBreakdown` (`normal`, `warning`, `critical`), `activeAlertsCount`, `criticalAlertsCount`, `unresolvedDtcCount`, `pendingMaintenanceCount`, `pendingCatalogVehicles` |
| `GET /admin/fleet-live` | `connectionStatus`, `healthStatus`, `search` | Daftar seluruh mobil (PostgreSQL + snapshot sensor terakhir Redis), lengkap dengan `connectionStatus` (`ONLINE`/`OFFLINE`), `liveTelemetry`, `healthScore`, `activeAlertsCount`, `unresolvedDtcCount`, dan info `owner` |
| `GET /admin/analytics/anomalies` | `days` (`1`–`90`, default `7`) | Data siap grafik: `dailyTrend` (*zero-filled* per tanggal `YYYY-MM-DD`), `bySource`, `bySeverity`, dan `topAffectedVehicles` (maks. 5) |
| `GET /admin/alerts/recent` | `limit` (default `20`), `onlyUnacknowledged` | Feed notifikasi `AnomalyAlert` terbaru lintas armada beserta info ringkas kendaraan |

### C. Detail Telemetri Kendaraan (`TelemetryModule`)

| Method & Path | Query Params | Fungsi |
| :--- | :--- | :--- |
| `GET /telemetry/vehicles/:vehicleId/live` | — | Snapshot sensor live dari Redis (jika sedang offline, otomatis mengembalikan status `OFFLINE` + log terakhir dari PostgreSQL) |
| `GET /telemetry/vehicles/:vehicleId/logs` | `limit` (default `100`), `tripId` | Riwayat *time-series* OBD-II untuk grafik historis dan tabel log |

### D. Diagnostik Anomali & DTC (`DiagnosticsModule`)

| Method & Path | Query Params / Body | Fungsi |
| :--- | :--- | :--- |
| `GET /diagnostics/vehicles/:vehicleId/alerts` | `onlyUnacknowledged`, `limit` | Riwayat alert kendaraan beserta `metricsSnapshot` (JSON sensor saat kejadian) |
| `PATCH /diagnostics/alerts/:id/acknowledge` | — | Tandai alert sudah ditinjau Admin (otomatis menghitung ulang `healthScore` mobil) |
| `GET /diagnostics/vehicles/:vehicleId/dtc` | `onlyUnresolved` | Riwayat kode error ECU (`P0300`, `P0217`, `P0562`, dll.) |
| `PATCH /diagnostics/dtc/:id/resolve` | — | Tandai kode DTC sudah diperbaiki (otomatis menghitung ulang `healthScore` mobil) |

### E. Tiket Perawatan (`MaintenanceModule`)

| Method & Path | Query Params / Body | Fungsi |
| :--- | :--- | :--- |
| `GET /maintenance` | `vehicleId`, `status`, `type` | Daftar seluruh tiket perawatan (otomatis maupun manual) |
| `GET /maintenance/vehicles/:vehicleId` | — | Riwayat tiket perawatan satu kendaraan |
| `POST /maintenance` | `CreateMaintenanceDto` | Buat jadwal servis manual dari Dashboard Admin |
| `PATCH /maintenance/:id/status` | `{ "status": "SCHEDULED" }` | Ubah status tiket (saat diubah ke `COMPLETED`, kolom `completedAt` terisi otomatis) |

### F. Manajemen Armada, Pengguna & RBAC (`VehiclesModule`, `UsersModule`, `RolesModule`, `PermissionsModule`)

| Method & Path | Query / Body | Fungsi |
| :--- | :--- | :--- |
| `POST /vehicles/identify` | `multipart/form-data` (`image`) | Identifikasi merek/model kendaraan via foto (`vehicle.identify`, diizinkan untuk `admin` & `driver`); menyertakan `matchedCatalogs` untuk status `MATCHED` / `LOW_CONFIDENCE` (`[]` bila unsupported/no-vehicle) |
| `POST /vehicles/decode-vin` | `{ "vin": "MHKA4DA2J00000001" }` | Decode VIN hybrid 3-lapis (`LOCAL_RULE` → `NHTSA_VPIC` + Redis → `LOCAL_WMI`); validasi 17 karakter ISO 3779 tanpa menolak CKD Indonesia |
| `GET /vehicles`, `GET /vehicles/:id` | `healthStatus`, `search`, `userId` | Daftar & detail kendaraan beserta `catalog` dan `verificationStatus` (`driver` otomatis terisolasi ke kendaraannya sendiri) |
| `POST /vehicles`, `PATCH /vehicles/:id`, `DELETE /vehicles/:id` | `CreateVehicleDto` (`catalogId` / `vin` / legacy) | Tambah, ubah, hapus kendaraan (`catalogId` mengunci `brand`/`model`/`engineCapacityCc`; mode `vin` memicu auto-pending bila unresolved; `409` jika `licensePlate`/`vin` duplikat) |
| `GET /vehicle-catalogs`, `GET /vehicle-catalogs/:id` | `brand`, `search`, `visionClassName`, `fuelType`, `includeInactive` | Katalog varian resmi kendaraan (`vehicle_catalog.view`; `includeInactive=true` melempar `403` untuk non-admin; `vinRules` hanya tampil untuk admin) |
| `POST/PATCH/DELETE /vehicle-catalogs*`, `vin-rules`, `pending-vehicles`, `resolve-vin` | `vehicle_catalog.manage` | CRUD katalog (*soft-deactivate*), aturan prefix VIN (`4-9` char), antrean `PENDING_CATALOG`, dan resolusi atomik (`409` jika prefix bentrok ke katalog lain) |
| `GET /users`, `GET /users/:id`, `PATCH /users/:id`, `DELETE /users/:id` | `role`, `search` | Manajemen user (`GET /users` & `DELETE /users/:id` hanya Admin; `driver` hanya akses profil sendiri; `400` jika admin menghapus/menonaktifkan akun sendiri) |
| `GET /users/:id/roles`, `POST /users/:id/roles`, `DELETE /users/:id/roles/:roleId` | `{ roleIds: string[] }` | Kelola assignment role milik user (`user.manage`, otomatis sinkronkan `users.role` & invalidasi cache) |
| `GET/POST/PATCH/DELETE /roles`, `/roles/:id/users/*`, `/roles/:id/permissions/*` | — | Manajemen role, relasi user-role, dan role-permission (`role.manage`; role inti `admin` & `driver` dilindungi) |
| `GET/POST/PATCH/DELETE /permissions` | `module`, `search` | Manajemen katalog permission (`permission.manage`; format `<module>.<action>[.own]`) |

---

## 4. Kontrak WebSocket Real-Time (`/telemetry`)

Swagger tidak mendokumentasikan jalur WebSocket. Gunakan **`socket.io-client` v4** untuk terhubung ke namespace `/telemetry`.

### A. Inisialisasi & Langganan Room

```typescript
import { io } from 'socket.io-client';

const socket = io('http://localhost:3000/telemetry', {
  transports: ['websocket'],
  // Wajib JWT Bearer token; koneksi tanpa token/akun non-aktif ditolak 401
  auth: { token: accessToken },
});

socket.on('connect', () => {
  // 1. Admin Dashboard: stream seluruh armada (memerlukan akses global admin.view / telemetry.view)
  socket.emit('admin:subscribe_fleet');

  // 2. Admin Dashboard: stream 1 kendaraan (akses global)
  socket.emit('admin:subscribe_vehicle', {
    vehicleId: '22222222-2222-4222-8222-222222222222',
  });

  // 3. Driver / Pemilik Mobil (ABAC .own): subscribe live stream kendaraan milik sendiri
  // socket.emit('telemetry:subscribe_vehicle', { vehicleId: '...' });
});
```

### B. Event yang Dipancarkan Server ke Dashboard Admin

#### 1. Event `telemetry:live`

Dikirim setiap **~2 detik** saat adapter OBD-II/simulator mengirim data:

```json
{
  "vehicleId": "22222222-2222-4222-8222-222222222222",
  "tripId": "6193a68b-05b0-4156-b3c0-824545baea0b",
  "status": "ONLINE",
  "recordedAt": "2026-12-07T07:15:30.000Z",
  "engineRpm": 2450,
  "vehicleSpeedKmh": 62.5,
  "engineLoadPct": 48.2,
  "coolantTempC": 89.4,
  "controlModuleVoltageV": 13.98,
  "intakeAirTempC": 36.0,
  "massAirFlowGps": 14.2,
  "ambientAirTempC": 31.0,
  "throttlePositionPct": 28.4
}
```

#### 2. Event `anomaly:alert`

Dikirim instan saat Rule Engine, ML, atau DTC mendeteksi anomali baru (gunakan untuk memunculkan *toast notification* dan menyegarkan query `overview`/`alerts`/`maintenance`):

```json
{
  "id": "a7f3c210-1234-4bcd-9876-abcdef123456",
  "vehicleId": "22222222-2222-4222-8222-222222222222",
  "tripId": "6193a68b-05b0-4156-b3c0-824545baea0b",
  "source": "RULE_ENGINE",
  "severity": "CRITICAL",
  "title": "Indikasi Overheating Mesin Kritis",
  "description": "Suhu coolant mencapai 109.5°C (melebihi ambang kritis 105°C).",
  "metricsSnapshot": {
    "coolantTempC": 109.5,
    "engineRpm": 3120,
    "engineLoadPct": 68.4,
    "controlModuleVoltageV": 13.92
  },
  "isAcknowledged": false,
  "createdAt": "2026-12-07T07:16:02.000Z"
}
```

---

## 5. Daftar Enum & Catatan Teknis Data (Frontend Gotchas)

### A. Standar Enum Backend

| Enum | Nilai yang Valid |
| :--- | :--- |
| **`Role`** | `ADMIN`, `DRIVER` |
| **`FuelType`** | `PETROL`, `DIESEL`, `HYBRID`, `EV` |
| **`VehicleVerificationStatus`** | `VERIFIED`, `PENDING_CATALOG` |
| **`VehicleHealthStatus`** | `NORMAL` (skor 80–100), `WARNING` (skor 50–79), `CRITICAL` (skor 0–49) |
| **`AlertSeverity`** | `LOW`, `MEDIUM`, `HIGH`, `CRITICAL` |
| **`AlertSource`** | `RULE_ENGINE`, `ML_MODEL`, `OBD_DTC` |
| **`MaintenanceType`** | `OIL_CHANGE`, `COOLANT_FLUSH`, `BATTERY_CHECK`, `SPARK_PLUG_REPLACEMENT`, `AIR_FILTER_CLEANING`, `GENERAL_INSPECTION`, `ECU_DIAGNOSTIC` |
| **`MaintenanceStatus`** | `PENDING`, `SCHEDULED`, `IN_PROGRESS`, `COMPLETED`, `OVERDUE` |

### B. Hal Penting Saat Parsing Data di UI

1. **Seluruh PID Sensor Bersifat Nullable (`number | null`):**
   Mobil asli tidak selalu mendukung semua 9 PID (misalnya mobil tanpa sensor MAF akan mengirim `massAirFlowGps: null`). Selalu tampilkan fallback `-` atau `N/A` pada kartu metrik dan aktifkan `connectNulls` di grafik.
2. **Tipe Data `TelemetryLog.id` adalah `string`:**
   Kolom `BigInt` dari PostgreSQL diserialisasi sebagai string angka (contoh: `"104582"`) agar aman dari batas presisi `Number` di JavaScript.
3. **Field RBAC & Token Auth:**
   Respons `/auth/login`, `/auth/verify-email`, dan `/auth/refresh` mengembalikan `{ accessToken, refreshToken, user }`; seluruh respons auth (termasuk `/auth/me`) menyertakan `user.role` (`'ADMIN' | 'DRIVER'`), `user.isActive` (`boolean`), `user.roles` (`string[]`), dan `user.permissions` (`string[]`).
4. **Tipe Data `MaintenanceRecord.costEstimate` adalah `number | null`:**
   Sudah dikonversi dari `Prisma.Decimal` oleh backend.
4. **TTL Status Online & Cooldown Alert:**
   - Mobil dianggap `ONLINE` di Redis selama **60 detik** sejak paket terakhir diterima. Jika stream berhenti, tandai status beralih ke `OFFLINE` setelah 60 detik tanpa update `telemetry:live` (atau *refetch* `/admin/fleet-live`).
   - Rule Engine memiliki *cooldown* **300 detik (5 menit)** per aturan per mobil agar alert yang sama tidak membanjiri layar setiap 2 detik.

---

## 6. Panduan Uji Dashboard Tanpa Mobil Fisik

Tim frontend dapat mensimulasikan kendaraan berjalan, kondisi *overheat*, aki lemah, hingga kode error ECU tanpa memerlukan mobil fisik.

### A. Simulator Telemetri OBD-II

```bash
cd backend

# 1. Simulasi berkendara normal (RPM, speed, coolant realistis tiap 2 detik)
node scripts/obd-simulator.ts 22222222-2222-4222-8222-222222222222 --scenario normal

# 2. Simulasi OVERHEAT (memicu event anomaly:alert CRITICAL + tiket COOLANT_FLUSH otomatis)
node scripts/obd-simulator.ts 22222222-2222-4222-8222-222222222222 --scenario overheat

# 3. Simulasi AKI / ALTERNATOR LEMAH (memicu alert CRITICAL + tiket BATTERY_CHECK otomatis)
node scripts/obd-simulator.ts 22222222-2222-4222-8222-222222222222 --scenario low-battery

# 4. Simulasi OVER-RPM (menyentuh 6700-7100 RPM, memicu alert HIGH)
node scripts/obd-simulator.ts 22222222-2222-4222-8222-222222222222 --scenario high-rpm
```

### B. Simulasi Masuknya Kode Error DTC (Uji Halaman Diagnostik)

```bash
curl -X POST "http://localhost:3000/api/v1/diagnostics/dtc/sync" \
  -H "Content-Type: application/json" \
  -d '{"vehicleId":"22222222-2222-4222-8222-222222222222","codes":["P0300","P0562"]}'
```

### C. Reset Cooldown Redis

Jika ingin memicu alert skenario yang sama berulang kali tanpa menunggu 5 menit:

```bash
docker compose exec redis redis-cli FLUSHDB
```