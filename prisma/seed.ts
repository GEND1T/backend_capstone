import bcrypt from 'bcrypt';
import { existsSync } from 'node:fs';
import {
  FuelType,
  PrismaClient,
  Role,
  VehicleVerificationStatus,
} from '@prisma/client';
import type {
  RBAC_PERMISSION_DEFINITIONS,
  RBAC_ROLES,
  RBAC_ROLE_DEFINITIONS,
  ROLE_PERMISSIONS_MATRIX,
  RbacRoleName,
} from '../src/common/constants/rbac.constants.js';

try {
  if (!process.env.DATABASE_URL) {
    process.loadEnvFile?.();
  }
} catch {
  // Ignore when .env is absent and DATABASE_URL is injected via environment
}

const prisma = new PrismaClient();

interface RbacConstantsModule {
  RBAC_ROLES: typeof RBAC_ROLES;
  RBAC_ROLE_DEFINITIONS: typeof RBAC_ROLE_DEFINITIONS;
  RBAC_PERMISSION_DEFINITIONS: typeof RBAC_PERMISSION_DEFINITIONS;
  ROLE_PERMISSIONS_MATRIX: typeof ROLE_PERMISSIONS_MATRIX;
}

async function loadRbacConstants(): Promise<RbacConstantsModule> {
  const srcConstantsUrl = new URL('../src/common/constants/rbac.constants.ts', import.meta.url);
  const distConstantsUrl = new URL('../dist/common/constants/rbac.constants.js', import.meta.url);
  const targetUrl = existsSync(srcConstantsUrl) ? srcConstantsUrl : distConstantsUrl;
  return (await import(targetUrl.href)) as RbacConstantsModule;
}

const SEED_ADMIN = {
  id: '00000000-0000-4000-8000-000000000001',
  name: process.env.SEED_ADMIN_NAME?.trim() || 'Admin Armada AUTO',
  email: (process.env.SEED_ADMIN_EMAIL?.trim() || 'admin@auto.local').toLowerCase(),
  plainPassword: process.env.SEED_ADMIN_PASSWORD || 'Admin123!',
  phone: process.env.SEED_ADMIN_PHONE?.trim() || '081111111111',
  role: Role.ADMIN,
} as const;

const SEED_DRIVER = {
  id: '11111111-1111-4111-8111-111111111111',
  name: process.env.SEED_DRIVER_NAME?.trim() || 'Driver Dummy',
  email: (process.env.SEED_DRIVER_EMAIL?.trim() || 'driver@auto.local').toLowerCase(),
  plainPassword: process.env.SEED_DRIVER_PASSWORD || 'Driver123!',
  phone: process.env.SEED_DRIVER_PHONE?.trim() || '081234567890',
  role: Role.DRIVER,
} as const;

const DUMMY_VEHICLE = {
  id: '22222222-2222-4222-8222-222222222222',
  licensePlate: 'B 1234 OBD',
  vin: 'MHKA4DA2J00000001',
  brand: 'Toyota',
  model: 'Avanza',
  year: 2022,
  engineCapacityCc: 1496,
  currentOdometerKm: 15420.5,
} as const;

interface CatalogSeedDef {
  brand: string;
  model: string;
  variant: string;
  engineCapacityCc: number;
  fuelType: FuelType;
  transmission: string;
  visionClassName: string | null;
}

const VEHICLE_CATALOG_SEEDS: readonly CatalogSeedDef[] = [
  // 5 Target AI Vision classes (vision-service v4.2.0 metadata)
  {
    brand: 'Toyota',
    model: 'Avanza',
    variant: '1.3 E MT',
    engineCapacityCc: 1329,
    fuelType: FuelType.PETROL,
    transmission: 'MT',
    visionClassName: 'Toyota - Avanza G',
  },
  {
    brand: 'Toyota',
    model: 'Avanza',
    variant: '1.5 G MT',
    engineCapacityCc: 1496,
    fuelType: FuelType.PETROL,
    transmission: 'MT',
    visionClassName: 'Toyota - Avanza G',
  },
  {
    brand: 'Toyota',
    model: 'Avanza',
    variant: '1.5 G CVT',
    engineCapacityCc: 1496,
    fuelType: FuelType.PETROL,
    transmission: 'CVT',
    visionClassName: 'Toyota - Avanza G',
  },
  {
    brand: 'Toyota',
    model: 'Kijang Innova',
    variant: '2.0 G MT',
    engineCapacityCc: 1998,
    fuelType: FuelType.PETROL,
    transmission: 'MT',
    visionClassName: 'Toyota - Kijang Innova',
  },
  {
    brand: 'Toyota',
    model: 'Kijang Innova',
    variant: '2.4 V AT Diesel',
    engineCapacityCc: 2393,
    fuelType: FuelType.DIESEL,
    transmission: 'AT',
    visionClassName: 'Toyota - Kijang Innova',
  },
  {
    brand: 'Toyota',
    model: 'Kijang Innova Zenix',
    variant: '2.0 Q HV CVT',
    engineCapacityCc: 1987,
    fuelType: FuelType.HYBRID,
    transmission: 'CVT',
    visionClassName: 'Toyota - Kijang Innova',
  },
  {
    brand: 'Honda',
    model: 'Brio',
    variant: 'Satya 1.2 E MT',
    engineCapacityCc: 1199,
    fuelType: FuelType.PETROL,
    transmission: 'MT',
    visionClassName: 'Honda - Brio',
  },
  {
    brand: 'Honda',
    model: 'Brio',
    variant: 'Satya 1.2 E CVT',
    engineCapacityCc: 1199,
    fuelType: FuelType.PETROL,
    transmission: 'CVT',
    visionClassName: 'Honda - Brio',
  },
  {
    brand: 'Honda',
    model: 'Brio',
    variant: 'RS 1.2 CVT',
    engineCapacityCc: 1199,
    fuelType: FuelType.PETROL,
    transmission: 'CVT',
    visionClassName: 'Honda - Brio',
  },
  {
    brand: 'Hyundai',
    model: 'Creta',
    variant: 'Active 1.5 MT',
    engineCapacityCc: 1497,
    fuelType: FuelType.PETROL,
    transmission: 'MT',
    visionClassName: 'Hyundai - Creta',
  },
  {
    brand: 'Hyundai',
    model: 'Creta',
    variant: 'Prime 1.5 IVT',
    engineCapacityCc: 1497,
    fuelType: FuelType.PETROL,
    transmission: 'CVT',
    visionClassName: 'Hyundai - Creta',
  },
  {
    brand: 'Daihatsu',
    model: 'Gran Max',
    variant: '1.3 D Blind Van MT',
    engineCapacityCc: 1298,
    fuelType: FuelType.PETROL,
    transmission: 'MT',
    visionClassName: 'Daihatsu - Gran Max',
  },
  {
    brand: 'Daihatsu',
    model: 'Gran Max',
    variant: '1.5 VVT-i Minibus MT',
    engineCapacityCc: 1495,
    fuelType: FuelType.PETROL,
    transmission: 'MT',
    visionClassName: 'Daihatsu - Gran Max',
  },
  // Non-target Indonesian popular models (OBD-II & VIN catalog coverage)
  {
    brand: 'Toyota',
    model: 'Veloz',
    variant: '1.5 Q CVT',
    engineCapacityCc: 1496,
    fuelType: FuelType.PETROL,
    transmission: 'CVT',
    visionClassName: null,
  },
  {
    brand: 'Toyota',
    model: 'Rush',
    variant: '1.5 S AT',
    engineCapacityCc: 1496,
    fuelType: FuelType.PETROL,
    transmission: 'AT',
    visionClassName: null,
  },
  {
    brand: 'Daihatsu',
    model: 'Sigra',
    variant: '1.2 R MT',
    engineCapacityCc: 1197,
    fuelType: FuelType.PETROL,
    transmission: 'MT',
    visionClassName: null,
  },
  {
    brand: 'Daihatsu',
    model: 'Terios',
    variant: '1.5 R AT',
    engineCapacityCc: 1496,
    fuelType: FuelType.PETROL,
    transmission: 'AT',
    visionClassName: null,
  },
  {
    brand: 'Mitsubishi',
    model: 'Xpander',
    variant: '1.5 Ultimate CVT',
    engineCapacityCc: 1499,
    fuelType: FuelType.PETROL,
    transmission: 'CVT',
    visionClassName: null,
  },
  {
    brand: 'Suzuki',
    model: 'Ertiga',
    variant: '1.5 GX AT',
    engineCapacityCc: 1462,
    fuelType: FuelType.PETROL,
    transmission: 'AT',
    visionClassName: null,
  },
];

interface VinRuleSeedDef {
  vinPrefix: string;
  brand: string;
  model: string;
  variant: string;
  notes: string;
}

const VIN_PREFIX_RULES_SEEDS: readonly VinRuleSeedDef[] = [
  // Shared Indonesian ADM WMI "MHK" disambiguated via longest-prefix rules
  {
    vinPrefix: 'MHKA4DA2J',
    brand: 'Toyota',
    model: 'Avanza',
    variant: '1.5 G MT',
    notes: 'ADM CKD — Toyota Avanza 1.5 G MT (termasuk armada dummy OBD)',
  },
  {
    vinPrefix: 'MHKA4DA',
    brand: 'Toyota',
    model: 'Avanza',
    variant: '1.5 G CVT',
    notes: 'ADM CKD — Toyota Avanza 1.5 G CVT',
  },
  {
    vinPrefix: 'MHKA4BA',
    brand: 'Toyota',
    model: 'Avanza',
    variant: '1.3 E MT',
    notes: 'ADM CKD — Toyota Avanza 1.3 E MT',
  },
  {
    vinPrefix: 'MHKE8FB',
    brand: 'Toyota',
    model: 'Rush',
    variant: '1.5 S AT',
    notes: 'ADM CKD — Toyota Rush 1.5 S AT',
  },
  {
    vinPrefix: 'MHKP3CA',
    brand: 'Daihatsu',
    model: 'Gran Max',
    variant: '1.5 VVT-i Minibus MT',
    notes: 'ADM CKD — Daihatsu Gran Max 1.5 VVT-i',
  },
  {
    vinPrefix: 'MHKP3BA',
    brand: 'Daihatsu',
    model: 'Gran Max',
    variant: '1.3 D Blind Van MT',
    notes: 'ADM CKD — Daihatsu Gran Max 1.3',
  },
  {
    vinPrefix: 'MHKB3BA',
    brand: 'Daihatsu',
    model: 'Sigra',
    variant: '1.2 R MT',
    notes: 'ADM CKD — Daihatsu Sigra 1.2',
  },
  {
    vinPrefix: 'MHKE8FA',
    brand: 'Daihatsu',
    model: 'Terios',
    variant: '1.5 R AT',
    notes: 'ADM CKD — Daihatsu Terios 1.5',
  },
  // TMMIN WMI "MHF"
  {
    vinPrefix: 'MHFJW8EM',
    brand: 'Toyota',
    model: 'Kijang Innova',
    variant: '2.0 G MT',
    notes: 'TMMIN CKD — Toyota Kijang Innova 2.0 Bensin',
  },
  {
    vinPrefix: 'MHFGB8GS',
    brand: 'Toyota',
    model: 'Kijang Innova',
    variant: '2.4 V AT Diesel',
    notes: 'TMMIN CKD — Toyota Kijang Innova 2.4 Diesel',
  },
  {
    vinPrefix: 'MHFAB1AA',
    brand: 'Toyota',
    model: 'Kijang Innova Zenix',
    variant: '2.0 Q HV CVT',
    notes: 'TMMIN CKD — Toyota Kijang Innova Zenix Hybrid',
  },
  {
    vinPrefix: 'MHFAB2BA',
    brand: 'Toyota',
    model: 'Veloz',
    variant: '1.5 Q CVT',
    notes: 'TMMIN CKD — Toyota Veloz 1.5',
  },
  // HPM WMI "MHR"
  {
    vinPrefix: 'MHRDD17',
    brand: 'Honda',
    model: 'Brio',
    variant: 'Satya 1.2 E MT',
    notes: 'HPM CKD — Honda Brio Satya MT',
  },
  {
    vinPrefix: 'MHRDD18',
    brand: 'Honda',
    model: 'Brio',
    variant: 'Satya 1.2 E CVT',
    notes: 'HPM CKD — Honda Brio Satya CVT',
  },
  {
    vinPrefix: 'MHRDD28',
    brand: 'Honda',
    model: 'Brio',
    variant: 'RS 1.2 CVT',
    notes: 'HPM CKD — Honda Brio RS CVT',
  },
  // HMMI WMI "MF3"
  {
    vinPrefix: 'MF3PB81',
    brand: 'Hyundai',
    model: 'Creta',
    variant: 'Prime 1.5 IVT',
    notes: 'HMMI Cikarang CKD — Hyundai Creta 1.5',
  },
  // Suzuki Indomobil "MHY" & Mitsubishi MMKI "MK2"
  {
    vinPrefix: 'MHYKZE81',
    brand: 'Suzuki',
    model: 'Ertiga',
    variant: '1.5 GX AT',
    notes: 'Suzuki Indomobil CKD — Ertiga 1.5',
  },
  {
    vinPrefix: 'MK2NCWPAR',
    brand: 'Mitsubishi',
    model: 'Xpander',
    variant: '1.5 Ultimate CVT',
    notes: 'MMKI Cikarang CKD — Mitsubishi Xpander 1.5',
  },
];

function catalogSeedKey(brand: string, model: string, variant: string): string {
  return `${brand}::${model}::${variant}`;
}

async function main(): Promise<void> {
  const {
    RBAC_ROLES: rbacRoles,
    RBAC_ROLE_DEFINITIONS: roleDefinitions,
    RBAC_PERMISSION_DEFINITIONS: permissionDefinitions,
    ROLE_PERMISSIONS_MATRIX: rolePermissionsMatrix,
  } = await loadRbacConstants();

  // 1. Seed Roles (admin & driver) idempotently
  const roleMap = new Map<RbacRoleName, string>();
  for (const roleDef of roleDefinitions) {
    const role = await prisma.rbacRole.upsert({
      where: { name: roleDef.name },
      update: {
        description: roleDef.description,
        isActive: true,
      },
      create: {
        name: roleDef.name,
        description: roleDef.description,
        isActive: true,
      },
    });
    roleMap.set(roleDef.name, role.id);
  }

  // 2. Seed Permissions idempotently
  const permissionMap = new Map<string, string>();
  for (const permDef of permissionDefinitions) {
    const permission = await prisma.permission.upsert({
      where: { name: permDef.name },
      update: {
        module: permDef.module,
        description: permDef.description,
      },
      create: {
        name: permDef.name,
        module: permDef.module,
        description: permDef.description,
      },
    });
    permissionMap.set(permDef.name, permission.id);
  }

  // 3. Sync Role <-> Permission mappings idempotently
  for (const roleName of [rbacRoles.ADMIN, rbacRoles.DRIVER] as const) {
    const roleId = roleMap.get(roleName);
    if (!roleId) {
      throw new Error(`Role "${roleName}" failed to upsert`);
    }

    const desiredPermissionIds = rolePermissionsMatrix[roleName]
      .map((permName) => permissionMap.get(permName))
      .filter((id): id is string => Boolean(id));

    await prisma.rolePermission.deleteMany({
      where: {
        roleId,
        permissionId: { notIn: desiredPermissionIds },
      },
    });

    if (desiredPermissionIds.length > 0) {
      await prisma.rolePermission.createMany({
        data: desiredPermissionIds.map((permissionId) => ({
          roleId,
          permissionId,
        })),
        skipDuplicates: true,
      });
    }
  }

  // 3B. Seed VehicleCatalog entries & Indonesian VinPrefixRules idempotently
  const catalogMap = new Map<string, string>();
  for (const item of VEHICLE_CATALOG_SEEDS) {
    const catalog = await prisma.vehicleCatalog.upsert({
      where: {
        brand_model_variant: {
          brand: item.brand,
          model: item.model,
          variant: item.variant,
        },
      },
      update: {
        engineCapacityCc: item.engineCapacityCc,
        fuelType: item.fuelType,
        transmission: item.transmission,
        visionClassName: item.visionClassName,
        isActive: true,
      },
      create: {
        brand: item.brand,
        model: item.model,
        variant: item.variant,
        engineCapacityCc: item.engineCapacityCc,
        fuelType: item.fuelType,
        transmission: item.transmission,
        visionClassName: item.visionClassName,
        isActive: true,
      },
    });
    catalogMap.set(catalogSeedKey(item.brand, item.model, item.variant), catalog.id);
  }

  let vinRulesCount = 0;
  for (const ruleDef of VIN_PREFIX_RULES_SEEDS) {
    const catalogId = catalogMap.get(
      catalogSeedKey(ruleDef.brand, ruleDef.model, ruleDef.variant),
    );
    if (!catalogId) {
      throw new Error(
        `Catalog not found for VIN rule ${ruleDef.vinPrefix}: ${ruleDef.brand} ${ruleDef.model} ${ruleDef.variant}`,
      );
    }

    await prisma.vinPrefixRule.upsert({
      where: { vinPrefix: ruleDef.vinPrefix },
      update: {
        wmi: ruleDef.vinPrefix.slice(0, 3),
        catalogId,
        notes: ruleDef.notes,
        isActive: true,
      },
      create: {
        wmi: ruleDef.vinPrefix.slice(0, 3),
        vinPrefix: ruleDef.vinPrefix,
        catalogId,
        notes: ruleDef.notes,
        isActive: true,
      },
    });
    vinRulesCount += 1;
  }

  // 4. Upsert demo Admin, Driver, and dummy Vehicle
  const [adminPasswordHash, driverPasswordHash] = await Promise.all([
    bcrypt.hash(SEED_ADMIN.plainPassword, 10),
    bcrypt.hash(SEED_DRIVER.plainPassword, 10),
  ]);

  const admin = await prisma.user.upsert({
    where: { email: SEED_ADMIN.email },
    update: {
      name: SEED_ADMIN.name,
      passwordHash: adminPasswordHash,
      phone: SEED_ADMIN.phone,
      role: SEED_ADMIN.role,
      emailVerified: true,
      isActive: true,
    },
    create: {
      id: SEED_ADMIN.id,
      name: SEED_ADMIN.name,
      email: SEED_ADMIN.email,
      passwordHash: adminPasswordHash,
      phone: SEED_ADMIN.phone,
      role: SEED_ADMIN.role,
      emailVerified: true,
      isActive: true,
    },
  });

  const driver = await prisma.user.upsert({
    where: { email: SEED_DRIVER.email },
    update: {
      name: SEED_DRIVER.name,
      passwordHash: driverPasswordHash,
      phone: SEED_DRIVER.phone,
      role: SEED_DRIVER.role,
      emailVerified: true,
      isActive: true,
    },
    create: {
      id: SEED_DRIVER.id,
      name: SEED_DRIVER.name,
      email: SEED_DRIVER.email,
      passwordHash: driverPasswordHash,
      phone: SEED_DRIVER.phone,
      role: SEED_DRIVER.role,
      emailVerified: true,
      isActive: true,
    },
  });

  const dummyCatalogId =
    catalogMap.get(catalogSeedKey('Toyota', 'Avanza', '1.5 G MT')) ?? null;

  const vehicle = await prisma.vehicle.upsert({
    where: { licensePlate: DUMMY_VEHICLE.licensePlate },
    update: {
      userId: driver.id,
      catalogId: dummyCatalogId,
      brand: DUMMY_VEHICLE.brand,
      model: DUMMY_VEHICLE.model,
      year: DUMMY_VEHICLE.year,
      engineCapacityCc: DUMMY_VEHICLE.engineCapacityCc,
      verificationStatus: VehicleVerificationStatus.VERIFIED,
    },
    create: {
      id: DUMMY_VEHICLE.id,
      userId: driver.id,
      catalogId: dummyCatalogId,
      licensePlate: DUMMY_VEHICLE.licensePlate,
      vin: DUMMY_VEHICLE.vin,
      brand: DUMMY_VEHICLE.brand,
      model: DUMMY_VEHICLE.model,
      year: DUMMY_VEHICLE.year,
      engineCapacityCc: DUMMY_VEHICLE.engineCapacityCc,
      verificationStatus: VehicleVerificationStatus.VERIFIED,
      currentOdometerKm: DUMMY_VEHICLE.currentOdometerKm,
    },
  });

  // 5. Idempotently ensure demo roles and backfill user_roles for users without roles
  const userRoleRowsToCreate: Array<{ userId: string; roleId: string }> = [
    { userId: admin.id, roleId: roleMap.get(rbacRoles.ADMIN)! },
    { userId: driver.id, roleId: roleMap.get(rbacRoles.DRIVER)! },
  ];

  const allUsers = await prisma.user.findMany({
    select: {
      id: true,
      role: true,
      userRoles: { select: { id: true } },
    },
  });

  for (const user of allUsers) {
    if (user.id === admin.id || user.id === driver.id || user.userRoles.length > 0) {
      continue;
    }
    const targetRoleName =
      user.role === Role.ADMIN ? rbacRoles.ADMIN : rbacRoles.DRIVER;
    const roleId = roleMap.get(targetRoleName);
    if (roleId) {
      userRoleRowsToCreate.push({ userId: user.id, roleId });
    }
  }

  if (userRoleRowsToCreate.length > 0) {
    await prisma.userRole.createMany({
      data: userRoleRowsToCreate,
      skipDuplicates: true,
    });
  }

  console.log('Seed completed successfully:');
  console.log(`- Roles       : ${roleMap.size} (${Array.from(roleMap.keys()).join(', ')})`);
  console.log(`- Permissions : ${permissionMap.size}`);
  console.log(`- Catalogs    : ${catalogMap.size}`);
  console.log(`- VIN Rules   : ${vinRulesCount}`);
  console.log(`- Backfilled  : ${userRoleRowsToCreate.length} user_roles link(s)`);
  console.log(`- Admin       : ${admin.name} <${admin.email}> (id: ${admin.id})`);
  console.log(`- Driver      : ${driver.name} <${driver.email}> (id: ${driver.id})`);
  console.log(
    `- Vehicle     : ${vehicle.brand} ${vehicle.model} [${vehicle.licensePlate}] (id: ${vehicle.id})`,
  );
  console.log('\nRun OBD-II simulator with:');
  console.log(`  npx ts-node scripts/obd-simulator.ts ${vehicle.id}`);
}

main()
  .catch((error: unknown) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
