import bcrypt from 'bcrypt';
import { PrismaClient, Role } from '@prisma/client';

try {
  if (!process.env.DATABASE_URL) {
    process.loadEnvFile?.();
  }
} catch {
  // Ignore when .env is absent and DATABASE_URL is injected via environment
}

const prisma = new PrismaClient();

const SEED_ADMIN = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Admin Armada AUTO',
  email: 'admin@auto.local',
  plainPassword: 'Admin123!',
  phone: '081111111111',
  role: Role.ADMIN,
} as const;

const SEED_DRIVER = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Driver Dummy',
  email: 'driver@auto.local',
  plainPassword: 'Driver123!',
  phone: '081234567890',
  role: Role.DRIVER,
} as const;

const DUMMY_VEHICLE = {
  id: '22222222-2222-4222-8222-222222222222',
  licensePlate: 'B 1234 OBD',
  vin: 'MHKA4DA2J00000001',
  brand: 'Toyota',
  model: 'Avanza',
  year: 2022,
  engineCapacityCc: 1500,
  currentOdometerKm: 15420.5,
} as const;

async function main(): Promise<void> {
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
    },
    create: {
      id: SEED_ADMIN.id,
      name: SEED_ADMIN.name,
      email: SEED_ADMIN.email,
      passwordHash: adminPasswordHash,
      phone: SEED_ADMIN.phone,
      role: SEED_ADMIN.role,
      emailVerified: true,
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
    },
    create: {
      id: SEED_DRIVER.id,
      name: SEED_DRIVER.name,
      email: SEED_DRIVER.email,
      passwordHash: driverPasswordHash,
      phone: SEED_DRIVER.phone,
      role: SEED_DRIVER.role,
      emailVerified: true,
    },
  });

  const vehicle = await prisma.vehicle.upsert({
    where: { licensePlate: DUMMY_VEHICLE.licensePlate },
    update: {
      userId: driver.id,
      brand: DUMMY_VEHICLE.brand,
      model: DUMMY_VEHICLE.model,
      year: DUMMY_VEHICLE.year,
      engineCapacityCc: DUMMY_VEHICLE.engineCapacityCc,
    },
    create: {
      id: DUMMY_VEHICLE.id,
      userId: driver.id,
      licensePlate: DUMMY_VEHICLE.licensePlate,
      vin: DUMMY_VEHICLE.vin,
      brand: DUMMY_VEHICLE.brand,
      model: DUMMY_VEHICLE.model,
      year: DUMMY_VEHICLE.year,
      engineCapacityCc: DUMMY_VEHICLE.engineCapacityCc,
      currentOdometerKm: DUMMY_VEHICLE.currentOdometerKm,
    },
  });

  console.log('Seed completed successfully:');
  console.log(`- Admin  : ${admin.name} <${admin.email}> (id: ${admin.id})`);
  console.log(`- Driver : ${driver.name} <${driver.email}> (id: ${driver.id})`);
  console.log(
    `- Vehicle: ${vehicle.brand} ${vehicle.model} [${vehicle.licensePlate}] (id: ${vehicle.id})`,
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
