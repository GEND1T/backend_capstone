export const RBAC_ROLES = {
  ADMIN: 'admin',
  DRIVER: 'driver',
} as const;

export type RbacRoleName = (typeof RBAC_ROLES)[keyof typeof RBAC_ROLES];

export const RBAC_MODULES = {
  VEHICLE: 'vehicle',
  VEHICLE_CATALOG: 'vehicle_catalog',
  TELEMETRY: 'telemetry',
  DIAGNOSTIC: 'diagnostic',
  MAINTENANCE: 'maintenance',
  ADMIN: 'admin',
  KNOWLEDGE: 'knowledge',
  USER: 'user',
  ROLE: 'role',
  PERMISSION: 'permission',
  ALL: 'all',
} as const;

export type RbacModuleName = (typeof RBAC_MODULES)[keyof typeof RBAC_MODULES];

export const RBAC_PERMISSIONS = {
  // Vehicle module
  VEHICLE_VIEW: 'vehicle.view',
  VEHICLE_VIEW_OWN: 'vehicle.view.own',
  VEHICLE_CREATE: 'vehicle.create',
  VEHICLE_CREATE_OWN: 'vehicle.create.own',
  VEHICLE_EDIT: 'vehicle.edit',
  VEHICLE_EDIT_OWN: 'vehicle.edit.own',
  VEHICLE_DELETE: 'vehicle.delete',
  VEHICLE_DELETE_OWN: 'vehicle.delete.own',
  VEHICLE_IDENTIFY: 'vehicle.identify',
  VEHICLE_DECODE_VIN: 'vehicle.decode_vin',
  VEHICLE_MANAGE: 'vehicle.manage',

  // Vehicle catalog module
  VEHICLE_CATALOG_VIEW: 'vehicle_catalog.view',
  VEHICLE_CATALOG_MANAGE: 'vehicle_catalog.manage',

  // Telemetry module
  TELEMETRY_VIEW: 'telemetry.view',
  TELEMETRY_VIEW_OWN: 'telemetry.view.own',
  TELEMETRY_INGEST: 'telemetry.ingest',
  TELEMETRY_INGEST_OWN: 'telemetry.ingest.own',
  TELEMETRY_SIMULATE: 'telemetry.simulate',
  TELEMETRY_MANAGE: 'telemetry.manage',

  // Diagnostic module (DTC logs & Anomaly alerts)
  DIAGNOSTIC_VIEW: 'diagnostic.view',
  DIAGNOSTIC_VIEW_OWN: 'diagnostic.view.own',
  DIAGNOSTIC_CREATE: 'diagnostic.create',
  DIAGNOSTIC_CREATE_OWN: 'diagnostic.create.own',
  DIAGNOSTIC_EDIT: 'diagnostic.edit',
  DIAGNOSTIC_EDIT_OWN: 'diagnostic.edit.own',
  DIAGNOSTIC_ACKNOWLEDGE: 'diagnostic.acknowledge',
  DIAGNOSTIC_ACKNOWLEDGE_OWN: 'diagnostic.acknowledge.own',
  DIAGNOSTIC_MANAGE: 'diagnostic.manage',

  // Maintenance module
  MAINTENANCE_VIEW: 'maintenance.view',
  MAINTENANCE_VIEW_OWN: 'maintenance.view.own',
  MAINTENANCE_CREATE: 'maintenance.create',
  MAINTENANCE_CREATE_OWN: 'maintenance.create.own',
  MAINTENANCE_EDIT: 'maintenance.edit',
  MAINTENANCE_EDIT_OWN: 'maintenance.edit.own',
  MAINTENANCE_DELETE: 'maintenance.delete',
  MAINTENANCE_DELETE_OWN: 'maintenance.delete.own',
  MAINTENANCE_MANAGE: 'maintenance.manage',

  // Admin dashboard module
  ADMIN_VIEW: 'admin.view',
  ADMIN_MANAGE: 'admin.manage',

  // Knowledge base module
  KNOWLEDGE_VIEW: 'knowledge.view',
  KNOWLEDGE_MANAGE: 'knowledge.manage',

  // RBAC & user administration modules
  USER_VIEW: 'user.view',
  USER_VIEW_OWN: 'user.view.own',
  USER_EDIT: 'user.edit',
  USER_EDIT_OWN: 'user.edit.own',
  USER_DELETE: 'user.delete',
  USER_MANAGE: 'user.manage',

  ROLE_VIEW: 'role.view',
  ROLE_MANAGE: 'role.manage',

  PERMISSION_VIEW: 'permission.view',
  PERMISSION_MANAGE: 'permission.manage',

  // Global wildcard
  ALL_MANAGE: 'all.manage',
} as const;

export type RbacPermissionName = (typeof RBAC_PERMISSIONS)[keyof typeof RBAC_PERMISSIONS];

export interface RbacRoleDefinition {
  name: RbacRoleName;
  description: string;
}

export const RBAC_ROLE_DEFINITIONS: readonly RbacRoleDefinition[] = [
  {
    name: RBAC_ROLES.ADMIN,
    description: 'Administrator dengan akses penuh ke seluruh modul AUTO dan administrasi RBAC',
  },
  {
    name: RBAC_ROLES.DRIVER,
    description:
      'Pemilik/pengemudi kendaraan dengan akses ke data miliknya sendiri dan identifikasi foto kendaraan',
  },
];

export interface RbacPermissionDefinition {
  name: RbacPermissionName;
  module: RbacModuleName;
  description: string;
}

export const RBAC_PERMISSION_DEFINITIONS: readonly RbacPermissionDefinition[] = [
  // Vehicle
  { name: RBAC_PERMISSIONS.VEHICLE_VIEW, module: RBAC_MODULES.VEHICLE, description: 'Lihat semua kendaraan' },
  { name: RBAC_PERMISSIONS.VEHICLE_VIEW_OWN, module: RBAC_MODULES.VEHICLE, description: 'Lihat kendaraan milik sendiri' },
  { name: RBAC_PERMISSIONS.VEHICLE_CREATE, module: RBAC_MODULES.VEHICLE, description: 'Tambah kendaraan untuk user mana pun' },
  { name: RBAC_PERMISSIONS.VEHICLE_CREATE_OWN, module: RBAC_MODULES.VEHICLE, description: 'Tambah kendaraan milik sendiri' },
  { name: RBAC_PERMISSIONS.VEHICLE_EDIT, module: RBAC_MODULES.VEHICLE, description: 'Ubah data kendaraan mana pun' },
  { name: RBAC_PERMISSIONS.VEHICLE_EDIT_OWN, module: RBAC_MODULES.VEHICLE, description: 'Ubah data kendaraan milik sendiri' },
  { name: RBAC_PERMISSIONS.VEHICLE_DELETE, module: RBAC_MODULES.VEHICLE, description: 'Hapus kendaraan mana pun' },
  { name: RBAC_PERMISSIONS.VEHICLE_DELETE_OWN, module: RBAC_MODULES.VEHICLE, description: 'Hapus kendaraan milik sendiri' },
  { name: RBAC_PERMISSIONS.VEHICLE_IDENTIFY, module: RBAC_MODULES.VEHICLE, description: 'Identifikasi kendaraan dari foto' },
  { name: RBAC_PERMISSIONS.VEHICLE_DECODE_VIN, module: RBAC_MODULES.VEHICLE, description: 'Decode VIN hybrid 3-lapis untuk pendaftaran kendaraan' },
  { name: RBAC_PERMISSIONS.VEHICLE_MANAGE, module: RBAC_MODULES.VEHICLE, description: 'Kelola penuh modul kendaraan' },

  // Vehicle Catalog
  { name: RBAC_PERMISSIONS.VEHICLE_CATALOG_VIEW, module: RBAC_MODULES.VEHICLE_CATALOG, description: 'Lihat katalog kendaraan aktif dan varian model' },
  { name: RBAC_PERMISSIONS.VEHICLE_CATALOG_MANAGE, module: RBAC_MODULES.VEHICLE_CATALOG, description: 'Kelola master katalog kendaraan, aturan VIN, dan antrean verifikasi' },

  // Telemetry
  { name: RBAC_PERMISSIONS.TELEMETRY_VIEW, module: RBAC_MODULES.TELEMETRY, description: 'Lihat data telemetri semua kendaraan' },
  { name: RBAC_PERMISSIONS.TELEMETRY_VIEW_OWN, module: RBAC_MODULES.TELEMETRY, description: 'Lihat data telemetri kendaraan milik sendiri' },
  { name: RBAC_PERMISSIONS.TELEMETRY_INGEST, module: RBAC_MODULES.TELEMETRY, description: 'Kirim telemetri dan kelola trip semua kendaraan' },
  { name: RBAC_PERMISSIONS.TELEMETRY_INGEST_OWN, module: RBAC_MODULES.TELEMETRY, description: 'Kirim telemetri dan kelola trip kendaraan milik sendiri' },
  { name: RBAC_PERMISSIONS.TELEMETRY_SIMULATE, module: RBAC_MODULES.TELEMETRY, description: 'Jalankan simulasi telemetri OBD-II' },
  { name: RBAC_PERMISSIONS.TELEMETRY_MANAGE, module: RBAC_MODULES.TELEMETRY, description: 'Kelola penuh modul telemetri' },

  // Diagnostic
  { name: RBAC_PERMISSIONS.DIAGNOSTIC_VIEW, module: RBAC_MODULES.DIAGNOSTIC, description: 'Lihat DTC dan alert semua kendaraan' },
  { name: RBAC_PERMISSIONS.DIAGNOSTIC_VIEW_OWN, module: RBAC_MODULES.DIAGNOSTIC, description: 'Lihat DTC dan alert kendaraan milik sendiri' },
  { name: RBAC_PERMISSIONS.DIAGNOSTIC_CREATE, module: RBAC_MODULES.DIAGNOSTIC, description: 'Sinkronisasi DTC semua kendaraan' },
  { name: RBAC_PERMISSIONS.DIAGNOSTIC_CREATE_OWN, module: RBAC_MODULES.DIAGNOSTIC, description: 'Sinkronisasi DTC kendaraan milik sendiri' },
  { name: RBAC_PERMISSIONS.DIAGNOSTIC_EDIT, module: RBAC_MODULES.DIAGNOSTIC, description: 'Resolve DTC semua kendaraan' },
  { name: RBAC_PERMISSIONS.DIAGNOSTIC_EDIT_OWN, module: RBAC_MODULES.DIAGNOSTIC, description: 'Resolve DTC kendaraan milik sendiri' },
  { name: RBAC_PERMISSIONS.DIAGNOSTIC_ACKNOWLEDGE, module: RBAC_MODULES.DIAGNOSTIC, description: 'Acknowledge alert semua kendaraan' },
  { name: RBAC_PERMISSIONS.DIAGNOSTIC_ACKNOWLEDGE_OWN, module: RBAC_MODULES.DIAGNOSTIC, description: 'Acknowledge alert kendaraan milik sendiri' },
  { name: RBAC_PERMISSIONS.DIAGNOSTIC_MANAGE, module: RBAC_MODULES.DIAGNOSTIC, description: 'Kelola penuh modul diagnostik' },

  // Maintenance
  { name: RBAC_PERMISSIONS.MAINTENANCE_VIEW, module: RBAC_MODULES.MAINTENANCE, description: 'Lihat tiket perawatan semua kendaraan' },
  { name: RBAC_PERMISSIONS.MAINTENANCE_VIEW_OWN, module: RBAC_MODULES.MAINTENANCE, description: 'Lihat tiket perawatan kendaraan milik sendiri' },
  { name: RBAC_PERMISSIONS.MAINTENANCE_CREATE, module: RBAC_MODULES.MAINTENANCE, description: 'Buat tiket perawatan untuk semua kendaraan' },
  { name: RBAC_PERMISSIONS.MAINTENANCE_CREATE_OWN, module: RBAC_MODULES.MAINTENANCE, description: 'Buat tiket perawatan kendaraan milik sendiri' },
  { name: RBAC_PERMISSIONS.MAINTENANCE_EDIT, module: RBAC_MODULES.MAINTENANCE, description: 'Ubah status tiket perawatan semua kendaraan' },
  { name: RBAC_PERMISSIONS.MAINTENANCE_EDIT_OWN, module: RBAC_MODULES.MAINTENANCE, description: 'Ubah status tiket perawatan kendaraan milik sendiri' },
  { name: RBAC_PERMISSIONS.MAINTENANCE_DELETE, module: RBAC_MODULES.MAINTENANCE, description: 'Hapus tiket perawatan semua kendaraan' },
  { name: RBAC_PERMISSIONS.MAINTENANCE_DELETE_OWN, module: RBAC_MODULES.MAINTENANCE, description: 'Hapus tiket perawatan kendaraan milik sendiri' },
  { name: RBAC_PERMISSIONS.MAINTENANCE_MANAGE, module: RBAC_MODULES.MAINTENANCE, description: 'Kelola penuh modul perawatan' },

  // Admin dashboard
  { name: RBAC_PERMISSIONS.ADMIN_VIEW, module: RBAC_MODULES.ADMIN, description: 'Lihat overview dan analitik dashboard admin' },
  { name: RBAC_PERMISSIONS.ADMIN_MANAGE, module: RBAC_MODULES.ADMIN, description: 'Kelola penuh dashboard admin' },

  // Knowledge base
  { name: RBAC_PERMISSIONS.KNOWLEDGE_VIEW, module: RBAC_MODULES.KNOWLEDGE, description: 'Lihat daftar dan detail dokumen knowledge base' },
  { name: RBAC_PERMISSIONS.KNOWLEDGE_MANAGE, module: RBAC_MODULES.KNOWLEDGE, description: 'Upload dan hapus dokumen knowledge base' },

  // Users, Roles, Permissions
  { name: RBAC_PERMISSIONS.USER_VIEW, module: RBAC_MODULES.USER, description: 'Lihat semua akun user' },
  { name: RBAC_PERMISSIONS.USER_VIEW_OWN, module: RBAC_MODULES.USER, description: 'Lihat profil user sendiri' },
  { name: RBAC_PERMISSIONS.USER_EDIT, module: RBAC_MODULES.USER, description: 'Ubah profil user mana pun' },
  { name: RBAC_PERMISSIONS.USER_EDIT_OWN, module: RBAC_MODULES.USER, description: 'Ubah profil user sendiri' },
  { name: RBAC_PERMISSIONS.USER_DELETE, module: RBAC_MODULES.USER, description: 'Hapus akun user' },
  { name: RBAC_PERMISSIONS.USER_MANAGE, module: RBAC_MODULES.USER, description: 'Kelola penuh user dan assignment role' },

  { name: RBAC_PERMISSIONS.ROLE_VIEW, module: RBAC_MODULES.ROLE, description: 'Lihat daftar role dan izinnya' },
  { name: RBAC_PERMISSIONS.ROLE_MANAGE, module: RBAC_MODULES.ROLE, description: 'Kelola penuh role dan mapping permission' },

  { name: RBAC_PERMISSIONS.PERMISSION_VIEW, module: RBAC_MODULES.PERMISSION, description: 'Lihat katalog permission' },
  { name: RBAC_PERMISSIONS.PERMISSION_MANAGE, module: RBAC_MODULES.PERMISSION, description: 'Kelola penuh katalog permission' },

  // Global wildcard
  { name: RBAC_PERMISSIONS.ALL_MANAGE, module: RBAC_MODULES.ALL, description: 'Super permission penuh ke seluruh sistem AUTO' },
];

export const ROLE_PERMISSIONS_MATRIX: Record<RbacRoleName, readonly RbacPermissionName[]> = {
  [RBAC_ROLES.ADMIN]: RBAC_PERMISSION_DEFINITIONS.filter(
    (perm) => !perm.name.endsWith('.own'),
  ).map((perm) => perm.name),
  [RBAC_ROLES.DRIVER]: [
    RBAC_PERMISSIONS.VEHICLE_VIEW_OWN,
    RBAC_PERMISSIONS.VEHICLE_CREATE_OWN,
    RBAC_PERMISSIONS.VEHICLE_EDIT_OWN,
    RBAC_PERMISSIONS.VEHICLE_DELETE_OWN,
    RBAC_PERMISSIONS.VEHICLE_IDENTIFY,
    RBAC_PERMISSIONS.VEHICLE_DECODE_VIN,
    RBAC_PERMISSIONS.VEHICLE_CATALOG_VIEW,
    RBAC_PERMISSIONS.TELEMETRY_VIEW_OWN,
    RBAC_PERMISSIONS.TELEMETRY_INGEST_OWN,
    RBAC_PERMISSIONS.DIAGNOSTIC_VIEW_OWN,
    RBAC_PERMISSIONS.DIAGNOSTIC_CREATE_OWN,
    RBAC_PERMISSIONS.DIAGNOSTIC_EDIT_OWN,
    RBAC_PERMISSIONS.DIAGNOSTIC_ACKNOWLEDGE_OWN,
    RBAC_PERMISSIONS.MAINTENANCE_VIEW_OWN,
    RBAC_PERMISSIONS.MAINTENANCE_CREATE_OWN,
    RBAC_PERMISSIONS.MAINTENANCE_EDIT_OWN,
    RBAC_PERMISSIONS.USER_VIEW_OWN,
    RBAC_PERMISSIONS.USER_EDIT_OWN,
  ],
};
