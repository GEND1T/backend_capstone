import { describe, expect, it } from 'vitest';
import { CaslAbilityFactory, hasUnscopedAccess, subject } from './casl-ability.factory.js';

describe('CaslAbilityFactory', () => {
  const factory = new CaslAbilityFactory();

  it('should grant full access across all subjects when user has all.manage or *.*', () => {
    const adminAbility = factory.createForUser({
      id: 'admin-1',
      isActive: true,
      permissions: ['all.manage'],
    });
    expect(adminAbility.can('delete', subject('Vehicle', { userId: 'driver-99' }))).toBe(true);
    expect(adminAbility.can('manage', 'Role')).toBe(true);
    expect(adminAbility.can('simulate', 'TelemetrySession')).toBe(true);

    const wildcardAbility = factory.createForUser({
      id: 'admin-2',
      isActive: true,
      permissions: ['*.*'],
    });
    expect(wildcardAbility.can('acknowledge', subject('DiagnosticAlert', { userId: 'd-1' }))).toBe(
      true,
    );
  });

  it('should grant module-wide access for <module>.manage and <module>.*', () => {
    const ability = factory.createForUser({
      id: 'fleet-mgr',
      isActive: true,
      permissions: ['vehicle.manage', 'maintenance.*'],
    });

    expect(ability.can('edit', subject('Vehicle', { userId: 'other-user' }))).toBe(true);
    expect(ability.can('delete', subject('MaintenanceLog', { userId: 'other-user' }))).toBe(true);
    expect(ability.can('view', 'AdminDashboard')).toBe(false);
  });

  it('should enforce record-level ownership on *.own for Vehicle, TelemetrySession, DiagnosticAlert, and MaintenanceLog', () => {
    const driverId = 'driver-1';
    const otherId = 'driver-2';

    const ability = factory.createForUser({
      id: driverId,
      isActive: true,
      permissions: [
        'vehicle.view.own',
        'vehicle.edit.own',
        'vehicle.identify',
        'telemetry.ingest.own',
        'diagnostic.acknowledge.own',
        'maintenance.create.own',
      ],
    });

    // Own records allowed
    expect(ability.can('view', subject('Vehicle', { userId: driverId }))).toBe(true);
    expect(ability.can('edit', subject('Vehicle', { userId: driverId }))).toBe(true);
    expect(ability.can('ingest', subject('TelemetrySession', { userId: driverId }))).toBe(true);
    expect(ability.can('acknowledge', subject('DiagnosticAlert', { userId: driverId }))).toBe(true);
    expect(ability.can('create', subject('MaintenanceLog', { userId: driverId }))).toBe(true);

    // Foreign records denied
    expect(ability.can('view', subject('Vehicle', { userId: otherId }))).toBe(false);
    expect(ability.can('edit', subject('Vehicle', { userId: otherId }))).toBe(false);
    expect(ability.can('ingest', subject('TelemetrySession', { userId: otherId }))).toBe(false);
    expect(ability.can('acknowledge', subject('DiagnosticAlert', { userId: otherId }))).toBe(false);
    expect(ability.can('create', subject('MaintenanceLog', { userId: otherId }))).toBe(false);

    // Unscoped action allowed
    expect(ability.can('identify', 'Vehicle')).toBe(true);
    // Unassigned action denied
    expect(ability.can('delete', subject('Vehicle', { userId: driverId }))).toBe(false);
  });

  it('should enforce { id: user.id } ownership on User subject for user.*.own', () => {
    const ability = factory.createForUser({
      id: 'user-1',
      isActive: true,
      permissions: ['user.view.own', 'user.edit.own'],
    });

    expect(ability.can('view', subject('User', { id: 'user-1' }))).toBe(true);
    expect(ability.can('edit', subject('User', { id: 'user-1' }))).toBe(true);
    expect(ability.can('view', subject('User', { id: 'user-2' }))).toBe(false);
    expect(ability.can('edit', subject('User', { id: 'user-2' }))).toBe(false);
  });

  it('should deny all abilities when user isActive is false and ignore invalid permissions', () => {
    const disabledAbility = factory.createForUser({
      id: 'disabled-1',
      isActive: false,
      permissions: ['all.manage', 'vehicle.identify'],
    });
    expect(disabledAbility.can('identify', 'Vehicle')).toBe(false);
    expect(disabledAbility.can('view', 'AdminDashboard')).toBe(false);

    const malformedAbility = factory.createForUser({
      id: 'user-x',
      isActive: true,
      permissions: ['', 'invalid', 'unknown.view', 'vehicle.unknownaction', 'vehicle.view.extra.bad'],
    });
    expect(malformedAbility.can('view', 'Vehicle')).toBe(false);
  });

  it('should distinguish unscoped wildcards/permissions from .own rules via hasUnscopedAccess', () => {
    const allManageAbility = factory.createForUser({
      id: 'a1',
      isActive: true,
      permissions: ['all.manage'],
    });
    expect(hasUnscopedAccess(allManageAbility, 'view', 'Vehicle')).toBe(true);
    expect(hasUnscopedAccess(allManageAbility, 'delete', 'User')).toBe(true);

    const starWildcardAbility = factory.createForUser({
      id: 'a2',
      isActive: true,
      permissions: ['*.*'],
    });
    expect(hasUnscopedAccess(starWildcardAbility, 'ingest', 'TelemetrySession')).toBe(true);

    const moduleManageAbility = factory.createForUser({
      id: 'm1',
      isActive: true,
      permissions: ['vehicle.manage', 'maintenance.*'],
    });
    expect(hasUnscopedAccess(moduleManageAbility, 'edit', 'Vehicle')).toBe(true);
    expect(hasUnscopedAccess(moduleManageAbility, 'view', 'MaintenanceLog')).toBe(true);
    expect(hasUnscopedAccess(moduleManageAbility, 'view', 'User')).toBe(false);

    const ownOnlyAbility = factory.createForUser({
      id: 'd1',
      isActive: true,
      permissions: ['vehicle.view.own', 'user.view.own', 'vehicle.identify'],
    });
    expect(hasUnscopedAccess(ownOnlyAbility, 'view', 'Vehicle')).toBe(false);
    expect(hasUnscopedAccess(ownOnlyAbility, 'view', 'User')).toBe(false);
    expect(hasUnscopedAccess(ownOnlyAbility, 'identify', 'Vehicle')).toBe(true);
  });
});
