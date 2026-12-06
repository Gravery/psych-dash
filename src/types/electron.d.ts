// Ponte segura exposta pelo preload do Electron (electron/preload.cjs).

export interface LanInfo {
  ip: string;
  port: number;
  url: string;
  qrCode: string;
  expiresInMinutes?: number;
}

export interface IElectronAPI {
  db: {
    query: (sql: string, bind?: unknown[]) => Promise<unknown[]>;
    exec: (sql: string, bind?: unknown[]) => Promise<unknown>;
    export: () => Promise<{ success: boolean; path?: string; canceled?: boolean }>;
    import: () => Promise<{ success: boolean; error?: string }>;
  };
  file: {
    upload: (patientId: string, category?: string) => Promise<{ success: boolean; fileName?: string }>;
    open: (filePath: string) => Promise<{ success: boolean; error?: string }>;
    delete: (id: string) => Promise<{ success: boolean; error?: string }>;
  };
  getLanInfo: (params: { patientId: string | null; category?: string }) => Promise<LanInfo>;
  onRefreshData: (callback: (data?: { patientId?: string }) => void) => () => void;
  syncBillingReminders: (params?: { patientId?: string }) => Promise<unknown>;
  markBillingPaid: (params: { billingId: string; paymentMethod: string | null; amount: number }) => Promise<{ success: boolean; error?: string }>;
  revertBilling: (params: { billingId: string }) => Promise<{ success: boolean; error?: string }>;
  syncRecurringSessions: () => Promise<unknown>;
  updateAppSettings: (settings: { startWithWindows?: boolean; executionMode?: string }) => Promise<{ success: boolean }>;
  onUpdateStatus?: (callback: (status: UpdateStatus) => void) => () => void;
  installUpdate?: () => Promise<void>;
  appVersion?: () => Promise<string>;
  /** Cópia automática diária (electron/backup.cjs). Ausente em versões antigas do preload. */
  backup?: {
    status: () => Promise<BackupStatus>;
    runNow: () => Promise<BackupResult>;
    setEnabled: (enabled: boolean) => Promise<BackupResult>;
    chooseDir: () => Promise<BackupResult>;
    resetDir: () => Promise<BackupResult>;
    openDir: () => Promise<{ success: boolean; error?: string }>;
    restore: (location: BackupCopy['location'], name: string) => Promise<{ success: boolean; error?: string }>;
    onChange: (callback: () => void) => () => void;
  };
}

export interface BackupCopy {
  name: string;
  at: string;
  size: number;
  /** "safety": banco que estava em uso antes de uma restauração/importação. */
  kind: 'auto' | 'safety';
  /** "app": pasta do aplicativo; "custom": pasta escolhida. */
  location: 'app' | 'custom';
}

export interface BackupStatus {
  enabled: boolean;
  dir: string;
  usingDefault: boolean;
  lastAt: string | null;
  lastError: string | null;
  policy: { daily: number; weekly: number; monthly: number };
  copies: BackupCopy[];
}

export interface BackupResult {
  success: boolean;
  skipped?: boolean;
  canceled?: boolean;
  error?: string;
  status: BackupStatus;
}

export interface UpdateStatus {
  state: 'checking' | 'available' | 'downloading' | 'ready' | 'none' | 'error';
  version?: string;
  percent?: number;
  message?: string;
}

declare global {
  interface Window {
    electronAPI?: IElectronAPI;
  }
}
