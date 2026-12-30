export type ThemeMode = 'dark' | 'light';
export type StoreRole = 'cashier' | 'owner';
export type TabId = 'pos' | 'inventory' | 'receipt' | 'reports' | 'plans';
export type PaymentMode = 'cash' | 'credit';
export type ReceiptTemplate = '80mm' | '58mm' | 'a4';
export type PrinterMode = 'spooler' | 'silent' | 'escpos_network';
export type PlanId = 'weekly' | 'monthly' | 'yearly' | 'lifetime';

export interface PrinterSettings {
  mode: PrinterMode;
  printerName: string;
  networkHost: string;
  networkPort: number;
  autoCut: boolean;
  openDrawerOnCash: boolean;
  autoPrintOnSale: boolean;
}

export interface Product {
  id: string;
  name: string;
  barcode: string;
  category: string;
  price: number;
  cost: number;
  stock: number;
  minStock: number;
  unit: string;
  expiryDate?: string; // YYYY-MM-DD
  updatedAt?: string;
}

export interface CartItem {
  productId: string;
  name: string;
  barcode: string;
  price: number;
  cost: number;
  qty: number;
  unit: string;
}

export interface CustomerPayment {
  id: string;
  amount: number;
  date: string;
  note: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  debt: number;
  creditLimit: number;
  notes?: string;
  payments: CustomerPayment[];
  updatedAt?: string;
}

export interface SaleItem {
  productId: string;
  name: string;
  qty: number;
  price: number;
  cost: number;
  lineTotal: number;
  lineProfit: number;
}

export interface SaleRecord {
  id: string;
  invoiceNumber: number;
  createdAt: string;
  paymentMode: PaymentMode;
  customerId?: string;
  customerName?: string;
  items: SaleItem[];
  subtotal: number;
  discount: number;
  total: number;
  totalCost: number;
  netProfit: number;
  paidAmount: number;
  changeAmount: number;
  cashierRole: StoreRole;
  /** Historical currency & exchange rate snapshot captured at checkout time */
  currency?: string;
  primaryDecimals?: number;
  secondaryCurrency?: string;
  secondaryDecimals?: number;
  exchangeRate?: number;
  secondarySubtotal?: number;
  secondaryDiscount?: number;
  secondaryTotal?: number;
  secondaryPaidAmount?: number;
  secondaryChangeAmount?: number;
  status?: 'completed' | 'refunded';
  refundedAt?: string;
  refundReason?: string;
  updatedAt?: string;
}

export interface ShiftRecord {
  id: string;
  openedAt: string;
  closedAt: string;
  openingCash: number;
  cashSales: number;
  creditSales: number;
  expectedCash: number;
  actualCash: number;
  variance: number;
  note: string;
  closedBy: string;
  updatedAt?: string;
}

export interface AuditLogEntry {
  id: string;
  createdAt: string;
  actor: 'cashier' | 'owner' | 'vendor' | 'system';
  action: string;
  details: string;
}

export interface ReceiptSettings {
  template: ReceiptTemplate;
  shopName: string;
  logoMode: 'text' | 'image';
  logoText: string;
  logoImageDataUrl: string;
  phone: string;
  address: string;
  footerNote: string;
  showQr: boolean;
  taxNumber: string;
  currency: string;
  primaryDecimals?: number;
  secondaryCurrency?: string;
  secondaryDecimals?: number;
  exchangeRate?: number;
  showDualCurrency?: boolean;
  printer?: PrinterSettings;
}

export interface LicenseStatus {
  status: 'trial' | 'active' | 'revoked' | 'expired';
  plan: PlanId | null;
  expiresAt: string | null;
  code: string | null;
  customerName?: string;
}

export interface VendorLicenseRecord {
  id: string;
  code: string;
  deviceId: string;
  plan: PlanId;
  customerName: string;
  status: 'active' | 'revoked' | 'expired';
  createdAt: string;
  expiresAt: string | null;
  activatedAt: string | null;
  revokedAt: string | null;
}

export interface PublicAppConfig {
  supportWhatsapp: string;
  licenseServerConfigured: boolean;
  licensePublicKeyConfigured?: boolean;
  storageEngine?: string;
}

export interface UserProfile {
  id: string;
  displayName: string;
  username: string;
  email: string;
  role: StoreRole;
  active: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface VendorConfig {
  supportWhatsapp: string;
  licenseServerUrl: string;
}

export interface PendingCloudDeletes {
  products?: string[];
  customers?: string[];
  sales?: string[];
  shifts?: string[];
}

export interface PosAppState {
  products: Product[];
  customers: Customer[];
  sales: SaleRecord[];
  shifts: ShiftRecord[];
  auditLogs: AuditLogEntry[];
  receiptSettings: ReceiptSettings;
  theme: ThemeMode;
  deviceId: string;
  nextInvoiceNumber: number;
  updatedAt?: string;
  pendingDeletes?: PendingCloudDeletes;
}
