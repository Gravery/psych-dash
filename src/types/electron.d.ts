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
