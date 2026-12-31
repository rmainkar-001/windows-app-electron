export type UpdateState =
  | 'disabled' | 'idle' | 'checking' | 'up-to-date' | 'offline'
  | 'downloading' | 'ready' | 'installing' | 'error';

export interface UpdateStatus {
  state: UpdateState;
  channel: string;
  currentVersion: string;
  latestVersion: string | null;
  releaseNotes: string | null;
  mandatory: boolean;
  /** 0..1 while downloading. */
  progress: number | null;
  message: string | null;
  lastCheckedAt: string | null;
  /** Set when the last update attempt failed and this version was restored. */
  rolledBackFrom: string | null;
}

export interface AppApi {
  getStatus(): Promise<UpdateStatus>;
  onStatus(listener: (status: UpdateStatus) => void): () => void;
  checkForUpdates(): Promise<void>;
  installUpdate(): Promise<void>;
  openLogs(): Promise<void>;
  loadNotes(): Promise<string>;
  saveNotes(text: string): Promise<void>;
  reportReady(): void;
}
