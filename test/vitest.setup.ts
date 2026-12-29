import { Logger } from '@nestjs/common';

// Suppress expected NestJS error/warn logs from negative-path unit tests unless explicitly enabled.
if (process.env.VITEST_SHOW_NEST_LOGS !== 'true') {
  Logger.overrideLogger(false);
}
