import { InjectQueue } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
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
import {
  CaslAbilityFactory,
  hasUnscopedAccess,
  subject,
} from '../../../common/casl/casl-ability.factory.js';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../../../core/prisma/prisma.service.js';
import { RbacCacheService } from '../../../core/rbac/rbac-cache.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import type { JwtPayload } from '../../auth/strategies/jwt.strategy.js';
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
  user?: AuthenticatedUser;
  authPromise?: Promise<AuthenticatedUser | null>;
  authorizedVehicleIds?: Set<string>;
  vehicleId?: string;
  connectedAt?: string;
}

/**
 * Real-time Socket.IO gateway for authenticated OBD-II telemetry ingestion and live subscriptions
 * protected via RBAC permissions and CASL record-level ABAC.
 */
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
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
    private readonly rbacCacheService: RbacCacheService,
    private readonly caslAbilityFactory: CaslAbilityFactory,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    const metadata = client.data as SocketMetadata;
    const authTask = this.authenticateSocket(client);
    metadata.authPromise = authTask;

    const user = await authTask;
    if (!user) {
      return;
    }

    metadata.user = user;
    metadata.authorizedVehicleIds = new Set<string>();
    const rolesLabel = user.roles && user.roles.length > 0 ? user.roles.join(',') : user.role;
    this.logger.log(
      `Client connected to ${TELEMETRY_NAMESPACE}: ${client.id} (user=${user.email}, roles=${rolesLabel})`,
    );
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
    await this.ensureSocketVehicleAccess(client, dto.vehicleId, 'ingest');

    const connectedAt = new Date().toISOString();
    const metadata = client.data as SocketMetadata;
    if (metadata.vehicleId && metadata.vehicleId !== dto.vehicleId) {
      await client.leave?.(TELEMETRY_ROOMS.ownerVehicle(metadata.vehicleId));
    }
    metadata.vehicleId = dto.vehicleId;
    metadata.connectedAt = connectedAt;
    await client.join(TELEMETRY_ROOMS.ownerVehicle(dto.vehicleId));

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
    await this.ensureSocketVehicleAccess(client, dto.vehicleId, 'ingest');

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

  @SubscribeMessage(TELEMETRY_EVENTS.TELEMETRY_SUBSCRIBE_VEHICLE)
  async handleSubscribeVehicle(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): Promise<{ subscribed: boolean; room: string; hasCachedData: boolean }> {
    const dto = await this.validatePayload(VehicleIdentifierDto, payload);
    await this.ensureSocketVehicleAccess(client, dto.vehicleId, 'view');

    const room = TELEMETRY_ROOMS.vehicle(dto.vehicleId);
    await client.join(room);
    await client.join(TELEMETRY_ROOMS.ownerVehicle(dto.vehicleId));

    const liveSnapshot = await this.redisService.getVehicleLiveTelemetry(dto.vehicleId);
    if (liveSnapshot) {
      client.emit(TELEMETRY_EVENTS.TELEMETRY_LIVE, liveSnapshot);
    }

    this.logger.log(`Client ${client.id} subscribed to vehicle room ${room}`);
    return {
      subscribed: true,
      room,
      hasCachedData: Boolean(liveSnapshot),
    };
  }

  @SubscribeMessage(TELEMETRY_EVENTS.ADMIN_SUBSCRIBE_VEHICLE)
  async handleAdminSubscribeVehicle(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: unknown,
  ): Promise<{ subscribed: boolean; room: string; hasCachedData: boolean }> {
    await this.requireGlobalTelemetryView(client);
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
    await this.requireGlobalTelemetryView(client);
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
   * Broadcasts anomaly alerts to vehicle-specific, fleet-wide admin rooms, and connected vehicle owner room.
   */
  emitAnomalyAlert(vehicleId: string, alert: unknown): void {
    if (!this.server) {
      return;
    }

    this.server
      .to([
        TELEMETRY_ROOMS.vehicle(vehicleId),
        TELEMETRY_ROOMS.FLEET,
        TELEMETRY_ROOMS.ownerVehicle(vehicleId),
      ])
      .emit(TELEMETRY_EVENTS.ANOMALY_ALERT, alert);
  }

  private async authenticateSocket(client: Socket): Promise<AuthenticatedUser | null> {
    const token = this.extractToken(client);
    if (!token) {
      this.rejectConnection(client, 'Unauthorized: missing JWT token');
      return null;
    }

    try {
      const payload = await this.jwtService.verifyAsync<JwtPayload>(token);
      if (!payload?.sub) {
        this.rejectConnection(client, 'Unauthorized: invalid JWT payload');
        return null;
      }

      const user = await this.rbacCacheService.getUserRbac(payload.sub);

      if (!user) {
        this.rejectConnection(client, 'Unauthorized: user not found');
        return null;
      }

      if (user.isActive === false) {
        this.rejectConnection(client, 'Unauthorized: user account is inactive');
        return null;
      }

      return {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        isActive: user.isActive,
        roles: user.roles,
        permissions: user.permissions,
      };
    } catch {
      this.rejectConnection(client, 'Unauthorized: invalid or expired JWT token');
      return null;
    }
  }

  private extractToken(client: Socket): string | null {
    const rawAuthToken: unknown = client.handshake?.auth?.token;
    if (typeof rawAuthToken === 'string') {
      const normalized = rawAuthToken.replace(/^Bearer\s+/i, '').trim();
      if (normalized.length > 0) {
        return normalized;
      }
    }

    const authHeader = client.handshake?.headers?.authorization;
    const rawHeader = Array.isArray(authHeader) ? authHeader[0] : authHeader;
    if (typeof rawHeader === 'string') {
      const match = /^Bearer\s+(.+)$/i.exec(rawHeader.trim());
      if (match?.[1]) {
        return match[1].trim();
      }
    }

    return null;
  }

  private rejectConnection(client: Socket, message: string): void {
    this.logger.warn(`Rejected WebSocket client ${client.id}: ${message}`);
    client.emit('exception', { statusCode: 401, message });
    client.disconnect(true);
  }

  private async requireUser(client: Socket): Promise<AuthenticatedUser> {
    const metadata = client.data as SocketMetadata | undefined;
    if (metadata?.user) {
      return metadata.user;
    }
    if (metadata?.authPromise) {
      const authenticated = await metadata.authPromise;
      if (authenticated) {
        metadata.user = authenticated;
        return authenticated;
      }
    }
    throw new WsException({ statusCode: 401, message: 'Unauthorized' });
  }

  private async requireGlobalTelemetryView(client: Socket): Promise<AuthenticatedUser> {
    const user = await this.requireUser(client);
    const ability = this.caslAbilityFactory.createForUser(user);
    const canViewGlobal =
      hasUnscopedAccess(ability, 'view', 'AdminDashboard') ||
      hasUnscopedAccess(ability, 'view', 'TelemetrySession');

    if (!canViewGlobal) {
      throw new WsException({
        statusCode: 403,
        message: 'Forbidden: memerlukan izin lihat telemetri armada global',
      });
    }

    return user;
  }

  private async ensureSocketVehicleAccess(
    client: Socket,
    vehicleId: string,
    action: 'ingest' | 'view',
  ): Promise<void> {
    const user = await this.requireUser(client);
    const ability = this.caslAbilityFactory.createForUser(user);

    if (ability.cannot(action, 'TelemetrySession')) {
      throw new WsException({
        statusCode: 403,
        message: `Forbidden: tidak memiliki izin telemetry.${action}`,
      });
    }

    if (hasUnscopedAccess(ability, action, 'TelemetrySession')) {
      return;
    }

    const cacheKey = `${action}:${vehicleId}`;
    const metadata = client.data as SocketMetadata;
    metadata.authorizedVehicleIds ??= new Set<string>();
    if (metadata.authorizedVehicleIds.has(cacheKey)) {
      return;
    }

    const vehicle = await this.prisma.vehicle.findUnique({
      where: { id: vehicleId },
      select: { id: true, userId: true },
    });
    if (!vehicle) {
      throw new WsException({
        statusCode: 404,
        message: `Vehicle with ID ${vehicleId} not found`,
      });
    }
    if (ability.cannot(action, subject('TelemetrySession', { userId: vehicle.userId }))) {
      throw new WsException({
        statusCode: 403,
        message: 'Forbidden: kendaraan ini bukan milik akun Anda',
      });
    }

    metadata.authorizedVehicleIds.add(cacheKey);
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
