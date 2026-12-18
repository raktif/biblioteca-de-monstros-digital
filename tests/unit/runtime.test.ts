import { afterEach, describe, expect, it, vi } from 'vitest';

const nativeRuntime = vi.hoisted(() => ({ active: true, invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => nativeRuntime.active, invoke: nativeRuntime.invoke }));

import { retryProjectionBackfill } from '../../src/infrastructure/runtime';

afterEach(() => nativeRuntime.invoke.mockReset());

describe('runtime projection recovery', () => {
  it('preserves backup access metadata when an explicit retry fails', async () => {
    const failure = {
      monsterId: 'monster-1', systemCode: 'add2e', errorCode: 'MONSTER_SCHEMA_INVALID',
      message: 'Documento inválido', failedAt: '2026-12-04T00:00:00Z', correlationId: 'corr-1',
    };
    nativeRuntime.invoke.mockImplementation(async (command: string) => {
      if (command === 'projection_backfill_retry') return { state: 'failed', failure };
      if (command === 'app_initialize') return {
        environment: 'desktop', appVersion: '1.0.0', recoveryRequired: true,
        projectionFailure: failure, backupAvailable: true, backupDirectory: 'C:/app/data',
      };
      throw new Error(`Unexpected native command: ${command}`);
    });

    const result = await retryProjectionBackfill();

    expect(result.recoveryRequired).toBe(true);
    expect(result.projectionFailure).toEqual(failure);
    expect(result.backupAvailable).toBe(true);
    expect(result.backupDirectory).toBe('C:/app/data');
    expect(nativeRuntime.invoke).toHaveBeenCalledWith('app_initialize');
  });
});
