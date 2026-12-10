import net from 'node:net';

type SimulationScenario = 'normal' | 'overheat' | 'low-battery' | 'high-rpm';

const VALID_SCENARIOS: ReadonlySet<string> = new Set([
  'normal',
  'overheat',
  'low-battery',
  'high-rpm',
]);

interface MockServerOptions {
  port: number;
  partialMode: boolean;
  dtcCodes: string[];
  scenario: SimulationScenario;
}

interface VehicleSimState {
  tick: number;
  speedKmh: number;
  coolantTempC: number;
  voltageV: number;
  ambientTempC: number;
}

const DTC_SYSTEM_BITS: Record<string, number> = {
  P: 0,
  C: 1,
  B: 2,
  U: 3,
};

function parseDtcList(rawDtcArg: string): string[] {
  const normalized = rawDtcArg
    .split(',')
    .map((entry) => entry.trim().toUpperCase())
    .filter((entry) => /^[PCBU][0-3][0-9A-F]{3}$/.test(entry));
  return Array.from(new Set(normalized));
}

function encodeDtcPair(code: string): string {
  const upper = code.trim().toUpperCase();
  const sysBits = DTC_SYSTEM_BITS[upper[0]] ?? 0;
  const digit2 = Number.parseInt(upper[1], 16) & 0x03;
  const digit3 = Number.parseInt(upper[2], 16) & 0x0f;
  const firstByte = (sysBits << 6) | (digit2 << 4) | digit3;
  const secondByte = Number.parseInt(upper.slice(3, 5), 16) & 0xff;
  return `${firstByte.toString(16).toUpperCase().padStart(2, '0')}${secondByte
    .toString(16)
    .toUpperCase()
    .padStart(2, '0')}`;
}

function parseScenario(raw: string): SimulationScenario {
  const normalized = raw.trim().toLowerCase();
  if (!VALID_SCENARIOS.has(normalized)) {
    throw new Error(
      `Invalid --scenario "${raw}". Expected one of: normal, overheat, low-battery, high-rpm`,
    );
  }
  return normalized as SimulationScenario;
}

function parseOptions(argv: string[]): MockServerOptions {
  const args = argv.slice(2);
  let port = Number(process.env.OBD_MOCK_PORT ?? 35000);
  let partialMode = process.env.OBD_MOCK_PARTIAL === 'true';
  let dtcCodes = parseDtcList(process.env.OBD_MOCK_DTC ?? '');
  let scenarioRaw = process.env.OBD_MOCK_SCENARIO ?? 'normal';

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--partial') {
      partialMode = true;
    } else if (arg === '--port' && args[i + 1]) {
      port = Number(args[i + 1]);
      i += 1;
    } else if (arg === '--dtc' && args[i + 1]) {
      dtcCodes = parseDtcList(args[i + 1]);
      i += 1;
    } else if (arg.startsWith('--dtc=')) {
      dtcCodes = parseDtcList(arg.slice('--dtc='.length));
    } else if (arg === '--scenario') {
      if (!args[i + 1]) {
        throw new Error(
          'Missing value for --scenario. Expected one of: normal, overheat, low-battery, high-rpm',
        );
      }
      scenarioRaw = args[i + 1];
      i += 1;
    } else if (arg.startsWith('--scenario=')) {
      scenarioRaw = arg.slice('--scenario='.length);
    } else if (/^\d+$/.test(arg)) {
      port = Number(arg);
    }
  }

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    port = 35000;
  }

  return {
    port,
    partialMode,
    dtcCodes,
    scenario: parseScenario(scenarioRaw),
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function toHexByte(value: number): string {
  return clamp(Math.round(value), 0, 255).toString(16).toUpperCase().padStart(2, '0');
}

function toHexWord(value: number): string {
  return clamp(Math.round(value), 0, 65535).toString(16).toUpperCase().padStart(4, '0');
}

class Elm327Responder {
  private readonly partialMode: boolean;
  private readonly scenario: SimulationScenario;
  private dtcCodes: string[];
  private readonly state: VehicleSimState;

  constructor(
    partialMode: boolean,
    dtcCodes: string[],
    scenario: SimulationScenario,
  ) {
    this.partialMode = partialMode;
    this.scenario = scenario;
    this.dtcCodes = [...dtcCodes];
    this.state = {
      tick: 0,
      speedKmh: scenario === 'high-rpm' ? 95 : scenario === 'low-battery' ? 55 : 0,
      coolantTempC: scenario === 'overheat' ? 105 : 76,
      voltageV: scenario === 'low-battery' ? 11.35 : 13.9,
      ambientTempC: 30,
    };
  }

  private advanceSimulation(): {
    rpm: number;
    speedKmh: number;
    engineLoadPct: number;
    coolantTempC: number;
    voltageV: number;
    intakeTempC: number;
    mafGps: number;
    throttlePct: number;
    ambientTempC: number;
  } {
    this.state.tick += 1;
    const phase = this.state.tick % 24;
    let targetSpeed = 0;
    if (phase < 4) {
      targetSpeed = 0;
    } else if (phase < 12) {
      targetSpeed = 52;
    } else if (phase < 18) {
      targetSpeed = 88;
    } else {
      targetSpeed = 28;
    }

    if (this.scenario === 'low-battery') {
      targetSpeed = Math.max(targetSpeed, 55);
    } else if (this.scenario === 'high-rpm') {
      targetSpeed = Math.max(targetSpeed, 95);
    }

    const speedDelta = (targetSpeed - this.state.speedKmh) * 0.3 + (Math.random() - 0.5) * 3;
    this.state.speedKmh = clamp(this.state.speedKmh + speedDelta, 0, 140);

    const accelerating = targetSpeed > this.state.speedKmh + 3;
    let throttlePct = clamp(
      this.state.speedKmh < 1
        ? 11 + Math.random() * 2
        : (accelerating ? 45 : 22) + this.state.speedKmh * 0.25 + (Math.random() - 0.5) * 5,
      0,
      100,
    );
    let rpm = clamp(
      this.state.speedKmh < 1
        ? 780 + (Math.random() - 0.5) * 50
        : 1250 + this.state.speedKmh * 28 + (accelerating ? 450 : 0) + (Math.random() - 0.5) * 120,
      650,
      6500,
    );

    if (this.scenario === 'high-rpm') {
      throttlePct = clamp(89 + (Math.random() - 0.5) * 12, 82, 96);
      rpm = clamp(6900 + (Math.random() - 0.5) * 350, 6700, 7100);
    } else if (this.scenario === 'low-battery') {
      rpm = clamp(1850 + this.state.speedKmh * 12 + (Math.random() - 0.5) * 180, 1550, 2800);
    }

    const engineLoadPct = clamp(
      this.scenario === 'high-rpm'
        ? 78 + (Math.random() - 0.5) * 10
        : 18 + (rpm / 6500) * 42 + (accelerating ? 16 : 0) + (Math.random() - 0.5) * 4,
      10,
      95,
    );

    if (this.scenario === 'overheat') {
      const targetCoolant = 110.5;
      this.state.coolantTempC = clamp(
        this.state.coolantTempC +
          (targetCoolant - this.state.coolantTempC) * 0.4 +
          (Math.random() - 0.5) * 0.6,
        104,
        112,
      );
    } else {
      const targetCoolant = 90 + (engineLoadPct > 65 ? 3 : 0);
      this.state.coolantTempC = clamp(
        this.state.coolantTempC +
          (targetCoolant - this.state.coolantTempC) * 0.1 +
          (Math.random() - 0.5) * 0.5,
        60,
        96,
      );
    }

    this.state.voltageV =
      this.scenario === 'low-battery'
        ? clamp(11.35 + (Math.random() - 0.5) * 0.3, 11.2, 11.5)
        : clamp(13.9 + (Math.random() - 0.5) * 0.4, 13.4, 14.5);
    this.state.ambientTempC = clamp(30 + (Math.random() - 0.5) * 1.2, 24, 36);

    const intakeTempC =
      this.state.ambientTempC +
      (this.scenario === 'overheat' ? 16 : 6) +
      (engineLoadPct / 100) * 8;
    const mafGps = clamp((rpm / 1000) * (engineLoadPct / 25) * 2.8, 2.0, 120);

    return {
      rpm,
      speedKmh: this.state.speedKmh,
      engineLoadPct,
      coolantTempC: this.state.coolantTempC,
      voltageV: this.state.voltageV,
      intakeTempC,
      mafGps,
      throttlePct,
      ambientTempC: this.state.ambientTempC,
    };
  }

  handleCommand(rawCommand: string): string {
    const cmd = rawCommand.replace(/\s+/g, '').toUpperCase();

    if (!cmd) {
      return '>';
    }

    if (cmd === 'ATZ') {
      return 'ELM327 v1.5\r\r>';
    }

    if (
      cmd === 'ATE0' ||
      cmd === 'ATE1' ||
      cmd === 'ATL0' ||
      cmd === 'ATL1' ||
      cmd === 'ATS0' ||
      cmd === 'ATS1' ||
      cmd === 'ATH0' ||
      cmd.startsWith('ATSP')
    ) {
      return 'OK\r\r>';
    }

    if (cmd === 'ATRV') {
      this.state.voltageV =
        this.scenario === 'low-battery'
          ? clamp(11.35 + (Math.random() - 0.5) * 0.3, 11.2, 11.5)
          : clamp(13.9 + (Math.random() - 0.5) * 0.4, 13.4, 14.5);
      return `${this.state.voltageV.toFixed(1)}V\r\r>`;
    }

    if (cmd === '0100') {
      return '4100BE3EA813\r\r>';
    }

    if (cmd === '03') {
      if (this.dtcCodes.length === 0) {
        return '4300\r\r>';
      }
      const countHex = toHexByte(this.dtcCodes.length);
      const dtcHex = this.dtcCodes.map(encodeDtcPair).join('');
      return `43${countHex}${dtcHex}\r\r>`;
    }

    if (cmd === '04') {
      this.dtcCodes = [];
      return '44\r\r>';
    }

    if (this.partialMode && (cmd === '0142' || cmd === '0146')) {
      return 'NO DATA\r\r>';
    }

    const sim = this.advanceSimulation();

    switch (cmd) {
      case '010C':
        return `410C${toHexWord(sim.rpm * 4)}\r\r>`;
      case '010D':
        return `410D${toHexByte(sim.speedKmh)}\r\r>`;
      case '0104':
        return `4104${toHexByte((sim.engineLoadPct * 255) / 100)}\r\r>`;
      case '0105':
        return `4105${toHexByte(sim.coolantTempC + 40)}\r\r>`;
      case '0142':
        return `4142${toHexWord(sim.voltageV * 1000)}\r\r>`;
      case '010F':
        return `410F${toHexByte(sim.intakeTempC + 40)}\r\r>`;
      case '0110':
        return `4110${toHexWord(sim.mafGps * 100)}\r\r>`;
      case '0111':
        return `4111${toHexByte((sim.throttlePct * 255) / 100)}\r\r>`;
      case '0146':
        return `4146${toHexByte(sim.ambientTempC + 40)}\r\r>`;
      default:
        return '?\r\r>';
    }
  }
}

const options = parseOptions(process.argv);

const server = net.createServer((socket) => {
  const clientAddr = `${socket.remoteAddress ?? 'unknown'}:${socket.remotePort ?? 0}`;
  const responder = new Elm327Responder(
    options.partialMode,
    options.dtcCodes,
    options.scenario,
  );
  let buffer = '';

  console.log(`[ELM327-MOCK] Client connected: ${clientAddr}`);

  socket.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('ascii');

    let delimiterIdx = buffer.search(/[\r\n]/);
    while (delimiterIdx !== -1) {
      const line = buffer.slice(0, delimiterIdx);
      buffer = buffer.slice(delimiterIdx + 1);

      const trimmed = line.trim();
      if (trimmed.length > 0) {
        const response = responder.handleCommand(trimmed);
        socket.write(response);
        const printable = response.replaceAll('\r', '\\r');
        console.log(`[ELM327-MOCK] ${clientAddr} | CMD=${trimmed} -> RESP=${printable}`);
      }

      delimiterIdx = buffer.search(/[\r\n]/);
    }
  });

  socket.on('close', () => {
    console.log(`[ELM327-MOCK] Client disconnected: ${clientAddr}`);
  });

  socket.on('error', (err: Error) => {
    console.error(`[ELM327-MOCK] Socket error (${clientAddr}): ${err.message}`);
  });
});

server.listen(options.port, '0.0.0.0', () => {
  console.log(
    `[ELM327-MOCK] Listening on 0.0.0.0:${options.port} (scenario=${options.scenario}, partialMode=${options.partialMode}, dtcs=${options.dtcCodes.length > 0 ? options.dtcCodes.join(',') : 'NONE'})`,
  );
  console.log('[ELM327-MOCK] Ready for AT commands, Mode 01 PIDs & Mode 03/04 DTCs (Ctrl+C to stop)');
});

const shutdown = (signal: string): void => {
  console.log(`\n[ELM327-MOCK] Received ${signal}. Closing server...`);
  server.close(() => {
    process.exit(0);
  });
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
