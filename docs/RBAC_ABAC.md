# Arsitektur & Referensi RBAC / ABAC Backend AUTO

Dokumen ini menjelaskan implementasi penuh sistem **Role-Based Access Control (RBAC)** dan **Attribute-Based Access Control (ABAC)** pada backend NestJS **AUTO** (Fase 1–4).

---

## 1. Gambaran Arsitektur

Backend AUTO memisahkan **identitas token** dari **hak akses dinamis di database**:

1. **JWT Tipis (`{ sub: userId }`):**
   - `AuthService` menandatangani token hanya dengan payload `{ sub: user.id }` (`JwtPayload` di `src/modules/auth/strategies/jwt.strategy.ts`).
   - Perubahan role, pencabutan permission, atau penonaktifan akun (`isActive = false`) langsung berlaku tanpa menunggu token lama kedaluwarsa.

2. **Skema RBAC PostgreSQL (Prisma):**
   - `users` (menambahkan kolom `is_active` dan tetap mempertahankan `role` enum `ADMIN | DRIVER` untuk kompatibilitas mundur `AUTO-mobile`).
   - `roles` (`RbacRole`), `permissions` (`Permission`), `user_roles` (`UserRole`, many-to-many multi-role), dan `role_permissions` (`RolePermission`, many-to-many).

3. **In-Memory Cache (`RbacCacheService`):**
   - Dikelola secara global di `RbacModule` (`src/core/rbac/rbac-cache.service.ts`).
   - Menyimpan mapping `userId -> { id, email, name, role, isActive, roles, permissions }` dengan TTL configurable melalui `RBAC_CACHE_TTL_SECONDS` (default `30` detik) serta *in-flight deduplication*.
   - **Invalidasi Instan:** Setiap mutasi `user_roles`, `isActive`, `roles`, atau `permissions` memanggil `invalidateUser(userId)` atau `invalidateAll()`.
   - **Sinkronisasi `AUTO-mobile`:** Helper `syncUserPrimaryRole()` menjaga kolom `users.role` tetap sinkron (`Role.ADMIN` jika user memiliki role aktif `'admin'`, selain itu `Role.DRIVER`).

4. **Global Guards (`APP_GUARD` di `AppModule`):**
   - **Urutan 1 — `JwtAuthGuard`:** Meloloskan route bertanda `@Public()`; selain itu memvalidasi JWT dan mengecek `isActive` lewat `JwtStrategy` + `RbacCacheService` (mengembalikan `401 Unauthorized` jika token invalid, user tidak ditemukan, atau `isActive === false`).
   - **Urutan 2 — `PermissionsGuard`:** Meloloskan route `@Public()` atau route tanpa `@RequirePermissions(...)`; mengecek seluruh permission yang diminta `@RequirePermissions(...)` terhadap gabungan permission dari semua role aktif user dengan dukungan:
     - Exact match (`<module>.<action>` atau `<module>.<action>.own`)
     - Global wildcard (`all.manage`, `*.*`)
     - Module wildcard (`<module>.manage`, `<module>.*`)
     - **ABAC fallback `.own`:** Saat handler meminta `<module>.<action>`, pemegang `<module>.<action>.own` diizinkan melewati `PermissionsGuard` agar kepemilikan record diverifikasi di Service via `CaslAbilityFactory`.

5. **CASL ABAC (`CaslAbilityFactory`):**
   - Dibangun dengan `@casl/ability` (`src/common/casl/casl-ability.factory.ts`).
   - `AppAction`: `'view' | 'create' | 'edit' | 'delete' | 'identify' | 'decode_vin' | 'ingest' | 'simulate' | 'acknowledge' | 'manage'`.
   - `AppSubject`: `'Vehicle' | 'VehicleCatalog' | 'TelemetrySession' | 'DiagnosticAlert' | 'MaintenanceLog' | 'AdminDashboard' | 'User' | 'Role' | 'Permission' | 'all'`.
   - Aturan konversi:
     - `all.manage` / `*.*` → `can('manage', 'all')`
     - `<module>.manage` / `<module>.*` → `can('manage', Subject)`
     - `<module>.<action>` → `can(action, Subject)` (akses global lintas user)
     - `<module>.<action>.own` → `can(action, Subject, { userId: user.id })` *(khusus subject `User`: `{ id: user.id }`)*
   - Helper `hasUnscopedAccess(ability, action, subjectName)` membedakan izin global tanpa kondisi dari izin `.own` (digunakan untuk filter query list dan proteksi `GET /users`).

6. **Proteksi WebSocket `/telemetry` (`TelemetryGateway`):**
   - **`handleConnection`:** Verifikasi JWT dari `handshake.auth.token` atau header `Authorization: Bearer ...`, memuat RBAC via `RbacCacheService.getUserRbac(payload.sub)`, menolak koneksi (`401` + `disconnect`) jika token invalid atau `isActive === false`, serta menginisialisasi `client.data.authorizedVehicleIds = new Set<string>()`.
   - **Cache Kepemilikan Per-Aksi:** Setiap event vehicle-level menyimpan key **`${action}:${vehicleId}`** (`ingest:${vehicleId}` atau `view:${vehicleId}`) di `client.data.authorizedVehicleIds` setelah verifikasi CASL pertama kali berhasil — sehingga aliran paket telemetri berfrekuensi tinggi tidak memicu query DB berulang dan izin `view` tidak pernah membocorkan izin `ingest`.

---

## 2. Daftar 2 Role Aktif & Pengaman Anti-Self-Lockout

| Role | Status | Deskripsi | Catatan |
| :--- | :--- | :--- | :--- |
| **`admin`** | Inti (Protected) | Administrator armada & RBAC penuh | Tidak boleh dihapus, diubah namanya, atau dinonaktifkan; admin tidak boleh menonaktifkan/menghapus akun sendiri atau mencabut role `admin` dari dirinya sendiri (`400 Bad Request`). |
| **`driver`** | Inti (Default Registrasi) | Pengemudi/pemilik kendaraan | Otomatis ditautkan ke `user_roles` saat `POST /auth/register`; tidak boleh dihapus atau diubah namanya. |

---

## 3. Daftar Lengkap 50 Permission & Matriks Role vs Permission

Sumber kebenaran kode: `src/common/constants/rbac.constants.ts`.

| Modul | Permission | Deskripsi | `admin` | `driver` |
| :--- | :--- | :--- | :---: | :---: |
| **vehicle** | `vehicle.view` | Lihat semua kendaraan | ✅ | — |
| **vehicle** | `vehicle.view.own` | Lihat kendaraan milik sendiri | — | ✅ |
| **vehicle** | `vehicle.create` | Tambah kendaraan untuk user mana pun | ✅ | — |
| **vehicle** | `vehicle.create.own` | Tambah kendaraan milik sendiri | — | ✅ |
| **vehicle** | `vehicle.edit` | Ubah data kendaraan mana pun | ✅ | — |
| **vehicle** | `vehicle.edit.own` | Ubah data kendaraan milik sendiri | — | ✅ |
| **vehicle** | `vehicle.delete` | Hapus kendaraan mana pun | ✅ | — |
| **vehicle** | `vehicle.delete.own` | Hapus kendaraan milik sendiri | — | ✅ |
| **vehicle** | `vehicle.identify` | Identifikasi kendaraan dari foto (`vision-service`) | ✅ | ✅ |
| **vehicle** | `vehicle.decode_vin` | Decode VIN hybrid 3-lapis untuk pendaftaran kendaraan | ✅ | ✅ |
| **vehicle** | `vehicle.manage` | Kelola penuh modul kendaraan | ✅ | — |
| **vehicle_catalog** | `vehicle_catalog.view` | Lihat katalog kendaraan aktif dan varian model | ✅ | ✅ |
| **vehicle_catalog** | `vehicle_catalog.manage` | Kelola master katalog kendaraan, aturan VIN, dan antrean verifikasi | ✅ | — |
| **telemetry** | `telemetry.view` | Lihat data telemetri semua kendaraan | ✅ | — |
| **telemetry** | `telemetry.view.own` | Lihat data telemetri kendaraan milik sendiri | — | ✅ |
| **telemetry** | `telemetry.ingest` | Kirim telemetri & kelola trip semua kendaraan | ✅ | — |
| **telemetry** | `telemetry.ingest.own` | Kirim telemetri & kelola trip kendaraan milik sendiri | — | ✅ |
| **telemetry** | `telemetry.simulate` | Jalankan simulasi telemetri OBD-II | ✅ | — |
| **telemetry** | `telemetry.manage` | Kelola penuh modul telemetri | ✅ | — |
| **diagnostic** | `diagnostic.view` | Lihat DTC dan alert semua kendaraan | ✅ | — |
| **diagnostic** | `diagnostic.view.own` | Lihat DTC dan alert kendaraan milik sendiri | — | ✅ |
| **diagnostic** | `diagnostic.create` | Sinkronisasi DTC semua kendaraan | ✅ | — |
| **diagnostic** | `diagnostic.create.own` | Sinkronisasi DTC kendaraan milik sendiri | — | ✅ |
| **diagnostic** | `diagnostic.edit` | Resolve DTC semua kendaraan | ✅ | — |
| **diagnostic** | `diagnostic.edit.own` | Resolve DTC kendaraan milik sendiri | — | ✅ |
| **diagnostic** | `diagnostic.acknowledge` | Acknowledge alert semua kendaraan | ✅ | — |
| **diagnostic** | `diagnostic.acknowledge.own` | Acknowledge alert kendaraan milik sendiri | — | ✅ |
| **diagnostic** | `diagnostic.manage` | Kelola penuh modul diagnostik | ✅ | — |
| **maintenance** | `maintenance.view` | Lihat tiket perawatan semua kendaraan | ✅ | — |
| **maintenance** | `maintenance.view.own` | Lihat tiket perawatan kendaraan milik sendiri | — | ✅ |
| **maintenance** | `maintenance.create` | Buat tiket perawatan semua kendaraan | ✅ | — |
| **maintenance** | `maintenance.create.own` | Buat tiket perawatan kendaraan milik sendiri | — | ✅ |
| **maintenance** | `maintenance.edit` | Ubah status tiket perawatan semua kendaraan | ✅ | — |
| **maintenance** | `maintenance.edit.own` | Ubah status tiket perawatan kendaraan milik sendiri | — | ✅ |
| **maintenance** | `maintenance.delete` | Hapus tiket perawatan semua kendaraan | ✅ | — |
| **maintenance** | `maintenance.delete.own` | Hapus tiket perawatan kendaraan milik sendiri | — | — |
| **maintenance** | `maintenance.manage` | Kelola penuh modul perawatan | ✅ | — |
| **admin** | `admin.view` | Lihat overview dan analitik dashboard admin | ✅ | — |
| **admin** | `admin.manage` | Kelola penuh dashboard admin | ✅ | — |
| **user** | `user.view` | Lihat semua akun user | ✅ | — |
| **user** | `user.view.own` | Lihat profil user sendiri | — | ✅ |
| **user** | `user.edit` | Ubah profil user mana pun | ✅ | — |
| **user** | `user.edit.own` | Ubah profil user sendiri | — | ✅ |
| **user** | `user.delete` | Hapus akun user | ✅ | — |
| **user** | `user.manage` | Kelola penuh user dan assignment role | ✅ | — |
| **role** | `role.view` | Lihat daftar role dan izinnya | ✅ | — |
| **role** | `role.manage` | Kelola penuh role dan mapping permission | ✅ | — |
| **permission** | `permission.view` | Lihat katalog permission | ✅ | — |
| **permission** | `permission.manage` | Kelola penuh katalog permission | ✅ | — |
| **all** | `all.manage` | Super permission penuh ke seluruh sistem AUTO | ✅ | — |

> Total: **50 permissions** unik (`admin`: **34**, `driver`: **18**, total mapping `role_permissions`: **52**).

---

## 4. Matriks Endpoint REST & Event WebSocket `/telemetry`

Prefix REST global: `/api/v1`.

### A. Public & Auth Endpoints
| Method & Path | Guard / Permission | Keterangan |
| :--- | :--- | :--- |
| `GET /` | `@Public()` | Health / root endpoint |
| `POST /auth/register` | `@Public()` | Registrasi user baru (otomatis link ke role `driver`) + kirim OTP |
| `POST /auth/verify-email` | `@Public()` | Verifikasi OTP → kembalikan `accessToken` (`{ sub }`), `refreshToken` (SHA-256 disimpan di `refresh_tokens`), dan `user` (`role`, `roles`, `permissions`) |
| `POST /auth/resend-otp` | `@Public()` | Kirim ulang OTP |
| `POST /auth/login` | `@Public()` | Login → tolak jika `isActive === false`, kembalikan `accessToken`, `refreshToken`, dan `user` |
| `POST /auth/refresh` | `@Public()` | Rotasi atomik `{ refreshToken }` → terbitkan `{ accessToken, refreshToken, user }`; tolak `401` + cabut semua sesi bila terdeteksi *reuse* atau *race condition* |
| `POST /auth/logout` | JWT Aktif | Cabut `refreshToken` sesi saat ini secara idempoten (`{ loggedOut: true, message }`) |
| `POST /auth/logout-all` | JWT Aktif | Cabut seluruh `refreshToken` aktif user pada semua perangkat (`{ loggedOut: true, revokedCount, message }`) |
| `GET /auth/me` | JWT Aktif | Profil user + `role`, `roles`, `permissions`, `_count.vehicles` |

### B. Vehicles, Telemetry, Diagnostics, Maintenance & Admin Dashboard
| Method & Path | `@RequirePermissions` | Aturan CASL ABAC (Service) |
| :--- | :--- | :--- |
| `POST /vehicles/identify` | `vehicle.identify` | Diizinkan untuk pemegang `vehicle.identify` (`admin` & `driver`); memperkaya `matchedCatalogs` untuk `MATCHED` / `LOW_CONFIDENCE` |
| `POST /vehicles/decode-vin` | `vehicle.decode_vin` | Decode VIN hybrid 3-lapis (`LOCAL_RULE` → `NHTSA_VPIC` + Redis → `LOCAL_WMI`) |
| `GET /vehicles` | `vehicle.view` | `admin`: semua/filter `userId`; `driver`: otomatis difilter `userId = currentUser.id` |
| `GET /vehicles/:id` | `vehicle.view` | `Vehicle` `{ userId }` |
| `POST /vehicles` | `vehicle.create` | `Vehicle` `{ userId: dto.userId ?? currentUser.id }`; dukung Mode `catalogId`, Mode `vin`, & Mode Transisi Legacy |
| `PATCH /vehicles/:id` | `vehicle.edit` | `Vehicle` `{ userId: existing.userId }`; pindah `userId` hanya untuk unscoped `vehicle.edit`; kirim `catalogId` mengunci snapshot |
| `DELETE /vehicles/:id` | `vehicle.delete` | `Vehicle` `{ userId: existing.userId }` |
| `GET /vehicle-catalogs` | `vehicle_catalog.view` | Daftar katalog; `includeInactive=true` melempar `403 Forbidden` jika user bukan pemegang `vehicle_catalog.manage` |
| `GET /vehicle-catalogs/:id` | `vehicle_catalog.view` | Detail katalog (`vinRules` hanya disertakan untuk pemegang `vehicle_catalog.manage`) |
| `POST /vehicle-catalogs`, `PATCH /vehicle-catalogs/:id`, `DELETE /vehicle-catalogs/:id` | `vehicle_catalog.manage` | CRUD katalog & *soft-deactivate* (`isActive = false`) |
| `GET/POST /vehicle-catalogs/:id/vin-rules`, `DELETE /vehicle-catalogs/vin-rules/:ruleId` | `vehicle_catalog.manage` | Manajemen aturan prefix VIN (`4-9` karakter ISO 3779, `wmi` 3 karakter) |
| `GET /vehicle-catalogs/pending-vehicles`, `POST /vehicle-catalogs/resolve-vin` | `vehicle_catalog.manage` | Antrean `PENDING_CATALOG` & resolusi atomik (idempoten pada rule sama, `409` bila rule menunjuk katalog lain) |
| `POST /telemetry/trips/start` | `telemetry.ingest` | `TelemetrySession` `{ userId: vehicle.userId }` |
| `PATCH /telemetry/trips/:tripId/end` | `telemetry.ingest` | `TelemetrySession` `{ userId: trip.vehicle.userId }` |
| `POST /telemetry/ingest` | `telemetry.ingest` | Validasi seluruh `vehicleId` pada batch untuk `.own` |
| `GET /telemetry/vehicles/:vehicleId/live` | `telemetry.view` | `TelemetrySession` `{ userId: vehicle.userId }` sebelum baca Redis/PG |
| `GET /telemetry/vehicles/:vehicleId/logs` | `telemetry.view` | `TelemetrySession` `{ userId: vehicle.userId }` |
| `POST /diagnostics/dtc/sync` | `diagnostic.create` | `DiagnosticAlert` `{ userId: vehicle.userId }` |
| `GET /diagnostics/vehicles/:vehicleId/dtc` | `diagnostic.view` | `DiagnosticAlert` `{ userId: vehicle.userId }` |
| `PATCH /diagnostics/dtc/:id/resolve` | `diagnostic.edit` | `DiagnosticAlert` `{ userId: dtc.vehicle.userId }` |
| `GET /diagnostics/vehicles/:vehicleId/alerts` | `diagnostic.view` | `DiagnosticAlert` `{ userId: vehicle.userId }` |
| `PATCH /diagnostics/alerts/:id/acknowledge` | `diagnostic.acknowledge` | `DiagnosticAlert` `{ userId: alert.vehicle.userId }` |
| `GET /maintenance` | `maintenance.view` | `admin`: semua; `driver`: otomatis difilter `vehicle.userId = currentUser.id` |
| `GET /maintenance/vehicles/:vehicleId` | `maintenance.view` | `MaintenanceLog` `{ userId: vehicle.userId }` |
| `POST /maintenance` | `maintenance.create` | `MaintenanceLog` `{ userId: vehicle.userId }` |
| `PATCH /maintenance/:id/status` | `maintenance.edit` | `MaintenanceLog` `{ userId: record.vehicle.userId }` |
| `GET /admin/*` (`overview`, `fleet-live`, `analytics/anomalies`, `alerts/recent`) | `admin.view` | Hanya `admin` / pemegang `admin.view` |

### C. Manajemen User, Role & Permission (RBAC Admin)
| Method & Path | `@RequirePermissions` | Perilaku & Cache Invalidation |
| :--- | :--- | :--- |
| `GET /users` | `user.view` | `hasUnscopedAccess('view', 'User')` wajib `true` (`driver` mendapat `403 Forbidden`) |
| `GET /users/:id` | `user.view` | `User` `{ id }` (`driver` hanya profil sendiri) |
| `PATCH /users/:id` | `user.edit` | `User` `{ id }`; ubah `isActive` butuh `user.manage`, anti-self-deactivation `400`; `isActive = false` juga mencabut seluruh `refresh_tokens` aktif di `$transaction` + `invalidateUser(id)` |
| `DELETE /users/:id` | `user.delete` | Tolak hapus diri sendiri (`400`), `invalidateUser(id)` |
| `GET /users/:id/roles` | `user.manage` | Daftar role user |
| `POST /users/:id/roles` | `user.manage` | Assign `roleIds[]` aktif, `syncUserPrimaryRole`, `invalidateUser(id)` |
| `DELETE /users/:id/roles/:roleId` | `user.manage` | Tolak cabut `admin` dari diri sendiri (`400`), `syncUserPrimaryRole`, `invalidateUser(id)` |
| `GET /roles`, `GET /roles/:id`, `POST /roles`, `PATCH /roles/:id`, `DELETE /roles/:id` | `role.manage` | Lindungi `'admin'` & `'driver'`, `invalidateAll()` pada mutasi |
| `GET /roles/:id/users`, `POST /roles/:id/users/:userId`, `DELETE /roles/:id/users/:userId` | `role.manage` | Anti-self-lockout `400`, `syncUserPrimaryRole`, `invalidateUser(userId)` |
| `GET /roles/:id/permissions`, `POST /roles/:id/permissions`, `POST /roles/:id/permissions/:permissionId`, `DELETE /roles/:id/permissions/:permissionId` | `role.manage` | `invalidateAll()` |
| `GET /permissions`, `GET /permissions/:id`, `POST /permissions`, `PATCH /permissions/:id`, `DELETE /permissions/:id` | `permission.manage` | Validasi regex `<module>.<action>[.own]`, `invalidateAll()` |

### D. Event WebSocket `/telemetry`
| Event | Otorisasi | Cache Per Koneksi (`authorizedVehicleIds`) |
| :--- | :--- | :--- |
| `obd:connect` | `telemetry.ingest` / `telemetry.ingest.own` + ownership | `ingest:${vehicleId}` |
| `obd:telemetry` | `telemetry.ingest` / `telemetry.ingest.own` + ownership | `ingest:${vehicleId}` |
| `telemetry:subscribe_vehicle` | `telemetry.view` / `telemetry.view.own` + ownership | `view:${vehicleId}` |
| `admin:subscribe_vehicle` | Akses global (`AdminDashboard` / `TelemetrySession` unscoped) | Bypass (global) |
| `admin:subscribe_fleet` | Akses global (`AdminDashboard` / `TelemetrySession` unscoped) | Bypass (global) |

### E. Manajemen Sesi & Refresh Token Rotation

1. **Tabel `refresh_tokens` (`RefreshToken` di Prisma):**
   - Kolom: `id` (UUID PK), `user_id` (FK ke `users.id` dengan `onDelete: Cascade`), `token_hash` (SHA-256 hex unik, **bukan plaintext**), `expires_at`, `revoked_at`, `replaced_by_token_id`, `user_agent` (dibatasi maks 512 karakter), `ip_address` (IP pertama dari `x-forwarded-for` atau `req.ip`, maks 128 karakter), dan `created_at`.
   - Index pada `[user_id]` dan `[expires_at]` untuk efisiensi revokasi per user maupun pembersihan berkala.
2. **Durasi Token (`JWT_EXPIRES_IN` & `JWT_REFRESH_EXPIRES_IN`):**
   - `JWT_EXPIRES_IN` tetap `7d` secara default agar klien `AUTO-mobile` existing tetap kompatibel tanpa auto-refresh wajib.
   - `JWT_REFRESH_EXPIRES_IN` default `30d` sehingga masa berlaku *refresh token* selalu lebih panjang daripada *access token*.
3. **Rotasi Atomik, *Reuse Detection*, dan *Race-Condition Rollback* (`POST /auth/refresh`):**
   - Token mentah (`crypto.randomBytes(64).toString('hex')`) di-hash dengan SHA-256 saat pencarian dan penyimpanan.
   - Jika `revokedAt !== null` (**reuse detection**), seluruh refresh token aktif milik `userId` langsung dicabut sebelum melempar `401 Unauthorized`.
   - Pada rotasi normal di dalam `prisma.$transaction`, baris token baru dibuat lalu baris lama dicabut secara kondisional (`where: { id, revokedAt: null }`). Jika `count === 0` (**race condition**), transaksi melempar error terkendali agar baris token baru otomatis di-*rollback*, lalu pencabutan seluruh token aktif milik `userId` dijalankan **di luar transaksi** sebelum melempar `401 Unauthorized`.
4. **Logout & Penonaktifan Akun:**
   - `POST /auth/logout` mencabut satu refresh token milik `currentUser.id` secara idempoten; `POST /auth/logout-all` mencabut semua sesi aktif user tersebut.
   - Saat admin menonaktifkan akun lewat `PATCH /users/:id` (`isActive: false`), seluruh refresh token aktif user dicabut atomik bersama update user dan invalidasi RBAC cache.

---

## 5. Panduan Migrasi, Seed & Pengujian

```bash
cd backend

# 1. Pastikan environment memiliki:
#    JWT_EXPIRES_IN="7d"
#    JWT_REFRESH_EXPIRES_IN="30d"
#    RBAC_CACHE_TTL_SECONDS=30 (opsional, default 30)
#    VIN_CACHE_TTL_SECONDS=86400 (opsional, default 86400)
# 2. Nyalakan PostgreSQL & Redis (via Docker)
docker compose up -d postgres redis

# 3. Jalankan migrasi non-destruktif & generate Prisma Client
npx prisma migrate deploy
npx prisma generate

# 4. Jalankan seeding idempotent (aman dijalankan berulang kali)
npm run seed

# 5. Verifikasi build, lint, dan seluruh unit/integration tests
npm run build
npm run lint
npm test
```
