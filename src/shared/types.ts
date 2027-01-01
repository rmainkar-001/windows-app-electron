import type { BranchSummary } from '../core/branches';
import type { BusinessType } from './business';
import type { User } from '../core/method';
import type { MethodName, ParamsOf, ResultOf } from '../core/service';

export type { BranchSummary, MethodName, ParamsOf, ResultOf, User };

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

/** unset: first start. main: holds the data. counter: works on the main PC's data. demo: sample data. */
export type Mode = 'unset' | 'main' | 'counter' | 'demo';
export interface DeviceSettings {
  receiptPrinter: string; kitchenPrinter: string; paper: 80 | 58;
  printBill: boolean; printKitchen: boolean; backupFolder: string;
}
export interface DeviceInfo extends DeviceSettings {
  mode: Mode; hasData: boolean; demoKind: 'restaurant' | 'shop'; appName: string; share: boolean; address: string;
  user: User | null; printers: { name: string; label: string }[];
  branchFolder: string; branchProblem: string | null;
  lastBackup: string | null; backupProblem: string | null; shareProblem: string | null;
}
export interface Failure { ok: false; code: string; message: string }
export type Result<T> = { ok: true; result: T; revision: number } | Failure;
export type Done<T = null> = Promise<{ ok: true; result: T } | Failure>;
export interface Setup { restaurantName: string; gstScheme: 'regular' | 'composition' | 'unregistered'; gstin: string; ownerName: string; pin: string; tables: string[]; businessType: BusinessType }

export interface AppApi {
  call<K extends MethodName>(method: K, params: ParamsOf<K>): Promise<Result<ResultOf<K>>>;
  /** Cheap check for changes made on other screens. */
  sync(): Promise<Result<{ signedIn: boolean }>>;
  people(): Promise<Result<{ needsSetup: boolean; restaurant: string; people: User[] }>>;
  login(staffId: number, pin: string): Promise<Result<{ user: User }>>;
  logout(): Promise<Result<null>>;

  device(): Promise<DeviceInfo>;
  startMain(): Done;
  setUp(setup: Setup): Promise<Result<{ user: User }>>;
  connect(address: string, code: string): Done;
  startDemo(kind: 'restaurant' | 'shop'): Done;
  /** Uses the main PC that was connected before. */
  startCounter(): Done;
  saveDevice(settings: DeviceSettings): Done;
  setSharing(on: boolean): Done;
  sharingDetails(): Done<{ addresses: string[]; code: string }>;

  printBill(orderId: number): Done;
  printReturn(returnId: number): Done;
  printReceipt(receiptId: number): Done;
  saveStatement(p: ParamsOf<'credit.ledger'>): Done<string | null>;
  printStatement(p: ParamsOf<'credit.ledger'>): Done;
  printKitchen(ticket: ResultOf<'orders.sendToKitchen'>): Done;
  saveReport(day: string): Done<string | null>;
  saveFile(name: string, text: string): Done<string | null>;
  chooseBackupFolder(): Done<string | null>;
  backUpNow(): Done<string>;
  restoreBackup(): Done<boolean>;
  /** Summaries of all branches that use the same shared folder, this one first. */
  branches(): Done<BranchSummary[]>;
  chooseBranchFolder(): Done<string | null>;
  leaveBranchFolder(): Done;

  getStatus(): Promise<UpdateStatus>;
  onStatus(listener: (status: UpdateStatus) => void): () => void;
  checkForUpdates(): Promise<void>;
  installUpdate(): Promise<void>;
  openLogs(): Promise<void>;
  reportReady(): void;
}
