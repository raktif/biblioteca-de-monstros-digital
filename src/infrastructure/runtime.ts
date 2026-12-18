import { invoke, isTauri } from '@tauri-apps/api/core';

export interface RuntimeInfo {
  environment: 'desktop' | 'browser';
  appVersion: string;
  recoveryRequired?: boolean;
  projectionFailure?: {
    monsterId: string;
    systemCode: string;
    errorCode: string;
    message: string;
    failedAt: string;
    correlationId: string;
  } | null;
  backupAvailable?: boolean;
  backupDirectory?: string;
}

export async function initializeRuntime(): Promise<RuntimeInfo> {
  if (isTauri()) {
    return invoke<RuntimeInfo>('app_initialize');
  }

  return {
    environment: 'browser',
    appVersion: '1.0.0',
  };
}

export async function retryProjectionBackfill(): Promise<RuntimeInfo> {
  const status = await invoke<{ state: string; failure?: RuntimeInfo['projectionFailure'] }>('projection_backfill_retry');
  const runtime = await initializeRuntime();
  return {
    ...runtime,
    recoveryRequired: status.state !== 'complete',
    projectionFailure: status.failure ?? runtime.projectionFailure ?? null,
  };
}

export async function openProjectionBackupFolder(): Promise<void> {
  await invoke('open_projection_backup_folder');
}
