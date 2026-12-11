import { io, type Socket } from 'socket.io-client';

type SimulationScenario = 'normal' | 'overheat' | 'low-battery' | 'high-rpm';

interface TripResponse {
  id: string;
  vehicleId: string;
  status: string;
  startTime?: string;
  endTime?: string;
  avgSpeedKmh?: number | null;
  maxSpeedKmh?: number | null;
  maxRpm?: number | null;
  maxCoolantTempC?: number | null;
}

interface ObdTelemetryPayload {
  vehicleId: string;
  tripId: string;
  recordedAt: string;
  engineRpm: number;
  vehicleSpeedKmh: number;
  engineLoadPct: number;
  coolantTempC: number;
  controlModuleVoltageV: number;
  intakeAirTempC: number;
  massAirFlowGps: number;
  ambientAirTempC: number;
  throttlePositionPct: number;
}

interface AuthLoginResponse {
  accessToken: string;
  user: {
    id: string;
    email: string;
    name: string;
    role: string;
  };
}

const STREAM_INTERVAL_MS = 2000;
const VALID_SCENARIOS: ReadonlySet<string> = new Set([
  'normal',
  'overheat',
  'low-battery',
  'high-rpm',
]);

function parseArgs(argv: string[]): {
  vehicleId: string;
  baseUrl: string;
  scenario: SimulationScenario;
  email: string;
  password: string;
} {
  const args = argv.slice(2);
  let baseUrl = process.env.API_BASE_URL ?? 'http://localhost:3001';
  let scenario: SimulationScenario = 'normal';
  let email = process.env.SIM_EMAIL ?? 'driver@auto.local';
  let password = process.env.SIM_PASSWORD ?? 'Driver123!';
  let vehicleId = '';

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--url' && args[i + 1]) {
      baseUrl = args[i + 1];
      i += 1;
    } else if (arg.startsWith('--url=')) {
      baseUrl = arg.slice('--url='.length);
    } else if (arg === '--email' && args[i + 1]) {
      email = args[i + 1];
      i += 1;
    } else if (arg.startsWith('--email=')) {
      email = arg.slice('--email='.length);
    } else if (arg === '--password' && args[i + 1]) {
      password = args[i + 1];
      i += 1;
    } else if (arg.startsWith('--password=')) {
      password = arg.slice('--password='.length);
    } else if (arg === '--scenario' && args[i + 1]) {
      const candidate = args[i + 1].toLowerCase();
      if (!VALID_SCENARIOS.has(candidate)) {
        throw new Error(
          `Unknown scenario "${args[i + 1]}". Valid values: normal, overheat, low-battery, high-rpm`,
        );
      }
      scenario = candidate as SimulationScenario;
      i += 1;
    } else if (arg.startsWith('--scenario=')) {
      const candidate = arg.slice('--scenario='.length).toLowerCase();
      if (!VALID_SCENARIOS.has(candidate)) {
        throw new Error(
          `Unknown scenario "${candidate}". Valid values: normal, overheat, low-battery, high-rpm`,
        );
      }
      scenario = candidate as SimulationScenario;
    } else if (!arg.startsWith('-') && !vehicleId) {
      vehicleId = arg;
    }
  }

  return { vehicleId, baseUrl: baseUrl.replace(/\/+$/, ''), scenario, email, password };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundTo(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

class ObdSensorGenerator {
  private readonly scenario: SimulationScenario;
  private tick = 0;
  private speedKmh = 0;
  private coolantTempC: number;

  constructor(scenario: SimulationScenario) {
    this.scenario = scenario;
    this.coolantTempC = scenario === 'overheat' ? 98 : 74;
  }

  next(vehicleId: string, tripId: string): ObdTelemetryPayload {
    this.tick += 1;

    // Simulate realistic urban/highway driving cycle
    const phase = this.tick % 30;
    let targetSpeed = 0;
    if (phase < 4) {
      targetSpeed = 0;
    } else if (phase < 12) {
      targetSpeed = 45;
    } else if (phase < 22) {
      targetSpeed = 85;
    } else {
      targetSpeed = 25;
    }

    if (this.scenario === 'low-battery' && targetSpeed < 35) {
      targetSpeed = 50;
    } else if (this.scenario === 'high-rpm' && targetSpeed < 60) {
      targetSpeed = 95;
    }

    const speedDelta = (targetSpeed - this.speedKmh) * 0.35 + (Math.random() - 0.5) * 4;
    this.speedKmh = clamp(this.speedKmh + speedDelta, 0, 160);

    const isAccelerating = targetSpeed > this.speedKmh + 3;
    let throttlePositionPct = clamp(
      this.speedKmh === 0
        ? 11 + Math.random() * 2
        : (isAccelerating ? 42 : 20) + this.speedKmh * 0.25 + (Math.random() - 0.5) * 6,
      0,
      100,
    );

    let engineRpm = clamp(
      this.speedKmh < 1
        ? 760 + (Math.random() - 0.5) * 60
        : 1200 + this.speedKmh * 28 + (isAccelerating ? 550 : 0) + (Math.random() - 0.5) * 150,
      650,
      7500,
    );

    if (this.scenario === 'low-battery') {
      engineRpm = clamp(1850 + (Math.random() - 0.5) * 500, 1550, 2800);
    } else if (this.scenario === 'high-rpm') {
      engineRpm = clamp(6700 + Math.random() * 400, 6700, 7100);
      throttlePositionPct = clamp(82 + Math.random() * 14, 75, 100);
    }

    const engineLoadPct = clamp(
      18 + (engineRpm / 6500) * 45 + (isAccelerating ? 18 : 0) + (Math.random() - 0.5) * 5,
      10,
      98,
    );

    if (this.scenario === 'overheat') {
      // Rapidly climbs into 108-112°C critical overheat zone
      const targetOverheat = 110 + (Math.random() - 0.5) * 2;
      this.coolantTempC = clamp(
        this.coolantTempC + Math.max(1.8, (targetOverheat - this.coolantTempC) * 0.45),
        98,
        112,
      );
    } else {
      const targetCoolant = 90 + (engineLoadPct > 65 ? 3 : 0);
      this.coolantTempC = clamp(
        this.coolantTempC + (targetCoolant - this.coolantTempC) * 0.12 + (Math.random() - 0.5) * 0.6,
        65,
        96,
      );
    }

    const massAirFlowGps = clamp((engineRpm / 1000) * (engineLoadPct / 25) * 2.8, 2.2, 160);
    const ambientAirTempC = 30 + (Math.random() - 0.5) * 1.2;
    const intakeAirTempC = ambientAirTempC + 6 + (engineLoadPct / 100) * 8;
    const controlModuleVoltageV =
      this.scenario === 'low-battery'
        ? clamp(11.35 + (Math.random() - 0.5) * 0.25, 11.2, 11.5)
        : clamp(14.0 + (Math.random() - 0.5) * 0.35, 13.4, 14.5);

    return {
      vehicleId,
      tripId,
      recordedAt: new Date().toISOString(),
      engineRpm: Math.round(engineRpm),
      vehicleSpeedKmh: roundTo(this.speedKmh, 1),
      engineLoadPct: roundTo(engineLoadPct, 1),
      coolantTempC: roundTo(this.coolantTempC, 1),
      controlModuleVoltageV: roundTo(controlModuleVoltageV, 2),
      intakeAirTempC: roundTo(intakeAirTempC, 1),
      massAirFlowGps: roundTo(massAirFlowGps, 2),
      ambientAirTempC: roundTo(ambientAirTempC, 1),
      throttlePositionPct: roundTo(throttlePositionPct, 1),
    };
  }
}

async function login(
  baseUrl: string,
  email: string,
  password: string,
): Promise<AuthLoginResponse> {
  const response = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Failed to login as "${email}" (${response.status}): ${body}`);
  }

  return (await response.json()) as AuthLoginResponse;
}

async function startTrip(
  baseUrl: string,
  vehicleId: string,
  accessToken: string,
): Promise<TripResponse> {
  const response = await fetch(`${baseUrl}/api/v1/telemetry/trips/start`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ vehicleId }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Failed to start trip (${response.status}): ${body}`);
  }

  return (await response.json()) as TripResponse;
}

async function endTrip(
  baseUrl: string,
  tripId: string,
  accessToken: string,
): Promise<TripResponse> {
  const response = await fetch(`${baseUrl}/api/v1/telemetry/trips/${tripId}/end`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Failed to end trip (${response.status}): ${body}`);
  }

  return (await response.json()) as TripResponse;
}

async function main(): Promise<void> {
  const { vehicleId, baseUrl, scenario, email, password } = parseArgs(process.argv);

  if (!vehicleId) {
    console.error(
      'Usage: node scripts/obd-simulator.ts <VEHICLE_ID> [--url http://localhost:3000] [--scenario normal|overheat|low-battery|high-rpm] [--email driver@auto.local] [--password Driver123!]',
    );
    process.exit(1);
  }

  console.log(`[SIM] Logging in as ${email} via ${baseUrl}...`);
  const auth = await login(baseUrl, email, password);
  console.log(`[SIM] Authenticated as ${auth.user.name} <${auth.user.email}> (role=${auth.user.role})`);

  console.log(`[SIM] Starting trip for vehicle ${vehicleId} via ${baseUrl} (scenario=${scenario})...`);
  const trip = await startTrip(baseUrl, vehicleId, auth.accessToken);
  console.log(`[SIM] Trip started: ${trip.id} (status=${trip.status})`);

  const socket: Socket = io(`${baseUrl}/telemetry`, {
    transports: ['websocket'],
    reconnection: true,
    auth: {
      token: auth.accessToken,
    },
  });

  const generator = new ObdSensorGenerator(scenario);
  let streamTimer: NodeJS.Timeout | null = null;
  let isShuttingDown = false;

  const shutdown = async (signal: string): Promise<void> => {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;

    console.log(`\n[SIM] Received ${signal}. Stopping OBD-II stream...`);
    if (streamTimer) {
      clearInterval(streamTimer);
      streamTimer = null;
    }

    socket.disconnect();

    try {
      const completedTrip = await endTrip(baseUrl, trip.id, auth.accessToken);
      console.log(
        `[SIM] Trip ended: ${completedTrip.id} | status=${completedTrip.status} | avgSpeed=${completedTrip.avgSpeedKmh ?? 'N/A'} km/h | maxSpeed=${completedTrip.maxSpeedKmh ?? 'N/A'} km/h | maxRpm=${completedTrip.maxRpm ?? 'N/A'} | maxCoolant=${completedTrip.maxCoolantTempC ?? 'N/A'}°C`,
      );
      process.exit(0);
    } catch (error) {
      console.error(`[SIM] Error ending trip ${trip.id}:`, error);
      process.exit(1);
    }
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  socket.on('connect', () => {
    console.log(`[WS] Connected to ${baseUrl}/telemetry (socketId=${socket.id})`);
    socket.emit('obd:connect', { vehicleId });

    if (!streamTimer) {
      streamTimer = setInterval(() => {
        if (!socket.connected) {
          return;
        }

        const payload = generator.next(vehicleId, trip.id);
        socket.emit('obd:telemetry', payload);
        console.log(
          `[OBD:${scenario}] RPM=${payload.engineRpm} | Speed=${payload.vehicleSpeedKmh} km/h | Coolant=${payload.coolantTempC}°C | Load=${payload.engineLoadPct}% | Volt=${payload.controlModuleVoltageV}V`,
        );
      }, STREAM_INTERVAL_MS);
    }
  });

  socket.on('obd:connected', (data: unknown) => {
    console.log('[WS] Confirmed obd:connected:', JSON.stringify(data));
  });

  socket.on('exception', (err: unknown) => {
    console.error('[WS] Server validation/gateway exception:', JSON.stringify(err));
  });

  socket.on('connect_error', (err: Error) => {
    console.error(`[WS] Connection error: ${err.message}`);
  });

  socket.on('disconnect', (reason: string) => {
    if (!isShuttingDown) {
      console.warn(`[WS] Disconnected (${reason})`);
    }
  });
}

void main().catch((error: unknown) => {
  console.error('[SIM] Fatal error:', error);
  process.exit(1);
});
