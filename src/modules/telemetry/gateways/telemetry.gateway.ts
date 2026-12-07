import { InjectQueue } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
} from '@nestjs/websockets';
import { Queue } from 'bullmq';
import { instanceToPlain, plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Server, Socket } from 'socket.io';
import { RedisService } from '../../../core/redis/redis.service.js';
import { ObdPayloadDto } from '../dto/obd-payload.dto.js';
import { VehicleIdentifierDto } from '../dto/ws-subscribe.dto.js';
import {
  TELEMETRY_EVENTS,
  TELEMETRY_JOBS,
  TELEMETRY_NAMESPACE,
  TELEMETRY_QUEUE,
  TELEMETRY_ROOMS,
} from '../telemetry.constants.js';

interface SocketMetadata {
  vehicleId?: string;
  connectedAt?: string;
}

/**
 * Real-time Socket.IO gateway for OBD-II telemetry ingestion and admin live subscriptions.
 */
// TODO [Phase 6 - Mobile Auth]: Aktifkan JwtAuthGuard / handshake auth setelah login Flutter terintegrasi
@WebSocketGateway({
  namespace: TELEMETRY_NAMESPACE,
  cors: {
    origin: '*',
  },
})
export class TelemetryGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(TelemetryGateway.name);

  @WebSocketServer()
  server: Server;

  constructor(
    private readonly redisService: RedisService,
    @InjectQueue(TELEMETRY_QUEUE) private readonly telemetryQueue: Queue,
  ) {}

  handleConnection(client: Socket): void {
    this.logger.log(`Client connected to ${TELEMETRY_NAMESPACE}: ${client.id}`);
  }

  handleDisconnect(client: Socket): void {
    const metadata = client.data as SocketMetadata | undefined;
    const vehicleInfo = metadata?.vehicleId ? ` (vehicleId=${metadata.vehicleId})` : '';
    this.logger.log(`Client disconnected from ${TELEMETRY_NAMESPACE}: ${client.id}${vehicleInfo}`);
  }

  @SubscribeMessage(TELEMETRY_EVENTS.OBD_CONNECT)
  async handleObdConnect(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): Promise<{ status: string; vehicleId: string; socketId: string; connectedAt: string }> {
    const dto = await this.validatePayload(VehicleIdentifierDto, payload);
    const connectedAt = new Date().toISOString();

    const metadata = client.data as SocketMetadata;
    metadata.vehicleId = dto.vehicleId;
    metadata.connectedAt = connectedAt;

    const confirmation = {
      status: 'connected',
      vehicleId: dto.vehicleId,
      socketId: client.id,
      connectedAt,
    };

    client.emit(TELEMETRY_EVENTS.OBD_CONNECTED, confirmation);
    this.logger.log(`OBD device registered on socket ${client.id} for vehicle ${dto.vehicleId}`);
    return confirmation;
  }

  @SubscribeMessage(TELEMETRY_EVENTS.OBD_TELEMETRY)
  async handleObdTelemetry(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): Promise<{ accepted: boolean; vehicleId: string; recordedAt: string }> {
    const dto = await this.validatePayload(ObdPayloadDto, payload);
    const recordedAt = dto.recordedAt ?? new Date().toISOString();
    const plainDto = instanceToPlain(dto) as Record<string, any>;
    const livePayload: Record<string, any> = {
      ...plainDto,
      recordedAt,
    };

    const metadata = client.data as SocketMetadata;
    if (!metadata.vehicleId) {
      metadata.vehicleId = dto.vehicleId;
    }

    await Promise.all([
      this.redisService.setVehicleLiveTelemetry(dto.vehicleId, livePayload),
      Promise.resolve(
        this.broadcastLiveTelemetry(dto.vehicleId, {
          ...livePayload,
          status: 'ONLINE',
          updatedAt: new Date().toISOString(),
        }),
      ),
      this.telemetryQueue.add(
        TELEMETRY_JOBS.INGEST_SINGLE,
        { ...plainDto, recordedAt },
        {
          removeOnComplete: true,
          removeOnFail: 100,
        },
      ),
    ]);

    return {
      accepted: true,
      vehicleId: dto.vehicleId,
      recordedAt,
    };
  }

  @SubscribeMessage(TELEMETRY_EVENTS.ADMIN_SUBSCRIBE_VEHICLE)
  async handleAdminSubscribeVehicle(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): Promise<{ subscribed: boolean; room: string; hasCachedData: boolean }> {
    const dto = await this.validatePayload(VehicleIdentifierDto, payload);
    const room = TELEMETRY_ROOMS.vehicle(dto.vehicleId);

    await client.join(room);
    const liveSnapshot = await this.redisService.getVehicleLiveTelemetry(dto.vehicleId);
    if (liveSnapshot) {
      client.emit(TELEMETRY_EVENTS.TELEMETRY_LIVE, liveSnapshot);
    }

    this.logger.log(`Admin client ${client.id} subscribed to room ${room}`);
    return {
      subscribed: true,
      room,
      hasCachedData: Boolean(liveSnapshot),
    };
  }

  @SubscribeMessage(TELEMETRY_EVENTS.ADMIN_SUBSCRIBE_FLEET)
  async handleAdminSubscribeFleet(
    @ConnectedSocket() client: Socket,
  ): Promise<{ subscribed: boolean; room: string }> {
    await client.join(TELEMETRY_ROOMS.FLEET);
    this.logger.log(`Admin client ${client.id} subscribed to room ${TELEMETRY_ROOMS.FLEET}`);
    return {
      subscribed: true,
      room: TELEMETRY_ROOMS.FLEET,
    };
  }

  /**
   * Broadcasts live telemetry updates to vehicle-specific and fleet-wide admin rooms.
   */
  broadcastLiveTelemetry(vehicleId: string, payload: Record<string, any>): void {
    if (!this.server) {
      return;
    }

    this.server
      .to([TELEMETRY_ROOMS.vehicle(vehicleId), TELEMETRY_ROOMS.FLEET])
      .emit(TELEMETRY_EVENTS.TELEMETRY_LIVE, payload);
  }

  /**
   * Broadcasts anomaly alerts to vehicle-specific and fleet-wide admin rooms.
   */
  emitAnomalyAlert(vehicleId: string, alert: unknown): void {
    if (!this.server) {
      return;
    }

    this.server
      .to([TELEMETRY_ROOMS.vehicle(vehicleId), TELEMETRY_ROOMS.FLEET])
      .emit(TELEMETRY_EVENTS.ANOMALY_ALERT, alert);
  }

  private async validatePayload<T extends object>(cls: new () => T, payload: unknown): Promise<T> {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new WsException('Invalid payload format');
    }

    const dto = plainToInstance(cls, payload, {
      enableImplicitConversion: true,
    });

    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });

    if (errors.length > 0) {
      const messages = errors.flatMap((err) =>
        err.constraints ? Object.values(err.constraints) : ['Validation failed'],
      );
      throw new WsException({
        message: 'Validation failed',
        errors: messages,
      });
    }

    return dto;
  }
}
