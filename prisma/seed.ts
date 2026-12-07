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

const DUMMY_USER = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Driver Dummy',
  email: 'driver@auto.local',
  plainPassword: 'password123',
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
  const passwordHash = await bcrypt.hash(DUMMY_USER.plainPassword, 10);

  const user = await prisma.user.upsert({
    where: { email: DUMMY_USER.email },
    update: {
      name: DUMMY_USER.name,
      phone: DUMMY_USER.phone,
      role: DUMMY_USER.role,
    },
    create: {
      id: DUMMY_USER.id,
      name: DUMMY_USER.name,
      email: DUMMY_USER.email,
      passwordHash,
      phone: DUMMY_USER.phone,
      role: DUMMY_USER.role,
    },
  });

  const vehicle = await prisma.vehicle.upsert({
    where: { licensePlate: DUMMY_VEHICLE.licensePlate },
    update: {
      userId: user.id,
      brand: DUMMY_VEHICLE.brand,
      model: DUMMY_VEHICLE.model,
      year: DUMMY_VEHICLE.year,
      engineCapacityCc: DUMMY_VEHICLE.engineCapacityCc,
    },
    create: {
      id: DUMMY_VEHICLE.id,
      userId: user.id,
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
  console.log(`- User   : ${user.name} <${user.email}> (id: ${user.id})`);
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
