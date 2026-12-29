import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CartItem,
  Customer,
  LicenseStatus,
  PaymentMode,
  PlanId,
  PosAppState,
  Product,
  ReceiptSettings,
  SaleRecord,
  StoreRole,
  TabId,
  VendorConfig,
  VendorLicenseRecord,
} from './types/pos';
import {
  calculateCartTotals,
  calculateShiftReconciliation,
  computeSalesKpis,
  parseProductsCsv,
  productsToCsv,
  roundMoney,
} from './utils/posMath';
import { BarcodeWedgeDetector } from './utils/barcodeScanner';
import {
  loadInitialPosState,
  savePosStateLocal,
  scheduleServerSync,
} from './utils/storageBridge';
import { Header } from './components/Header';
import { PosTab } from './components/PosTab';
import { InventoryTab } from './components/InventoryTab';
import { ReceiptTab } from './components/ReceiptTab';
import { ReportsTab } from './components/ReportsTab';
import { PlansTab } from './components/PlansTab';
import { VendorTab } from './components/VendorTab';
import {
  CustomerModal,
  DebtPaymentModal,
  OwnerRoleModal,
  ProductModal,
  SaleReceiptModal,
  ShiftHandoverModal,
  VendorAuthModal,
} from './components/Modals';
import { ReceiptPaper } from './components/ReceiptPaper';
import { Toast, type ToastMessage, type ToastType } from './components/Toast';

function downloadTextFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function App() {
  const [state, setState] = useState<PosAppState | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('pos');
  const [role, setRole] = useState<StoreRole>('cashier');

  // Auth tokens kept strictly in React memory (never persisted to localStorage)
  const [ownerToken, setOwnerToken] = useState<string | null>(null);
  const [ownerConfigured, setOwnerConfigured] = useState(false);
  const [vendorToken, setVendorToken] = useState<string | null>(null);
  const [vendorUsername, setVendorUsername] = useState<string>('');
  const [vendorConfigured, setVendorConfigured] = useState(false);
  const [vendorLicenses, setVendorLicenses] = useState<VendorLicenseRecord[]>([]);
  const [vendorLoading, setVendorLoading] = useState(false);
  const [supportWhatsapp, setSupportWhatsapp] = useState<string>('');
  const [vendorConfig, setVendorConfig] = useState<VendorConfig>({
    supportWhatsapp: '',
    licenseServerUrl: '',
  });

  const [license, setLicense] = useState<LicenseStatus>({
    status: 'trial',
    plan: null,
    expiresAt: null,
    code: null,
  });

  // POS Cart state
  const [cart, setCart] = useState<CartItem[]>([]);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('cash');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [discount, setDiscount] = useState<number>(0);
  const [paidAmount, setPaidAmount] = useState<number>(0);
  const [lastScannedBarcode, setLastScannedBarcode] = useState<string | null>(null);
  const [lastCompletedSale, setLastCompletedSale] = useState<SaleRecord | null>(null);

  // Modals
  const [ownerModalOpen, setOwnerModalOpen] = useState(false);
  const [ownerModalChangeMode, setOwnerModalChangeMode] = useState(false);
  const [vendorModalOpen, setVendorModalOpen] = useState(false);
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [paymentCustomer, setPaymentCustomer] = useState<Customer | null>(null);
  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [receiptPreviewSale, setReceiptPreviewSale] = useState<SaleRecord | null>(null);

  // Secret 8-tap trigger (within 3 seconds)
  const tapTimesRef = useRef<number[]>([]);
  const [secretTapProgress, setSecretTapProgress] = useState(0);
  const tapResetTimerRef = useRef<number | null>(null);

  // Toast
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((text: string, type: ToastType = 'info') => {
    setToast({ id: Date.now(), text, type });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  // Load initial state + server auth/license status
  useEffect(() => {
    let active = true;
    loadInitialPosState().then((loaded) => {
      if (!active) return;
      setState(loaded);
      document.documentElement.setAttribute('data-theme', loaded.theme);

      fetch(`/api/license/status?deviceId=${encodeURIComponent(loaded.deviceId)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (active && data && data.status) {
            setLicense(data as LicenseStatus);
          }
        })
        .catch(() => {});
    });

    fetch('/api/auth/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data) {
          setOwnerConfigured(Boolean(data.ownerConfigured));
          setVendorConfigured(Boolean(data.vendorConfigured));
        }
      })
      .catch(() => {});

    fetch('/api/config/public')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data && typeof data.supportWhatsapp === 'string') {
          setSupportWhatsapp(data.supportWhatsapp);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  // Persist state offline-first + schedule server backup sync
  useEffect(() => {
    if (!state) return;
    document.documentElement.setAttribute('data-theme', state.theme);
    savePosStateLocal(state);
    scheduleServerSync(state);
  }, [state]);

  const appendAudit = useCallback(
    (prev: PosAppState, actor: 'cashier' | 'owner' | 'vendor' | 'system', action: string, details: string) => ({
      id: `log-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      createdAt: new Date().toISOString(),
      actor,
      action,
      details,
    }),
    []
  );

  // Add item to cart
  const handleAddToCart = useCallback(
    (product: Product) => {
      if (product.stock <= 0) {
        notify(`الصنف "${product.name}" نفد من المخزون`, 'error');
        return;
      }
      setCart((prev) => {
        const existing = prev.find((item) => item.productId === product.id);
        if (existing) {
          if (existing.qty >= product.stock) {
            notify(`الكمية المتاحة في المخزون: ${product.stock}`, 'error');
            return prev;
          }
          return prev.map((i) =>
            i.productId === product.id ? { ...i, qty: i.qty + 1 } : i
          );
        }
        return [
          ...prev,
          {
            productId: product.id,
            name: product.name,
            barcode: product.barcode,
            price: product.price,
            cost: product.cost,
            qty: 1,
            unit: product.unit,
          },
        ];
      });
    },
    [notify]
  );

  const handleBarcodeSubmit = useCallback(
    (rawCode: string): boolean => {
      if (!state) return false;
      const code = rawCode.trim();
      const found = state.products.find(
        (p) => p.barcode.toLowerCase() === code.toLowerCase()
      );
      setLastScannedBarcode(code);
      if (!found) {
        notify(`لم يتم العثور على صنف بالباركود: ${code}`, 'error');
        return false;
      }
      handleAddToCart(found);
      notify(`تمت إضافة: ${found.name}`, 'success');
      return true;
    },
    [state, handleAddToCart, notify]
  );

  // Global USB/HID keyboard-wedge barcode scanner listener in #tab-pos
  const barcodeHandlerRef = useRef(handleBarcodeSubmit);
  barcodeHandlerRef.current = handleBarcodeSubmit;

  useEffect(() => {
    const detector = new BarcodeWedgeDetector({ maxIntervalMs: 65, minLength: 4 });
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeTab !== 'pos') return;
      if (ownerModalOpen || vendorModalOpen || productModalOpen || customerModalOpen || paymentCustomer || shiftModalOpen || receiptPreviewSale) {
        return;
      }
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const scanned = detector.feed(e.key, performance.now());
      if (scanned) {
        e.preventDefault();
        barcodeHandlerRef.current(scanned);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, ownerModalOpen, vendorModalOpen, productModalOpen, customerModalOpen, paymentCustomer, shiftModalOpen, receiptPreviewSale]);

  // Cart updates
  const handleUpdateCartQty = (productId: string, delta: number) => {
    if (!state) return;
    const prod = state.products.find((p) => p.id === productId);
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.productId !== productId) return item;
          const nextQty = item.qty + delta;
          if (prod && nextQty > prod.stock) {
            notify(`الحد الأقصى المتوفر في المخزون: ${prod.stock}`, 'error');
            return item;
          }
          return { ...item, qty: nextQty };
        })
        .filter((item) => item.qty > 0)
    );
  };

  const handleRemoveCartItem = (productId: string) => {
    setCart((prev) => prev.filter((item) => item.productId !== productId));
  };

  const handleClearCart = () => {
    setCart([]);
    setDiscount(0);
    setPaidAmount(0);
  };

  // Checkout
  const handleCheckout = () => {
    if (!state || cart.length === 0) return;
    const totals = calculateCartTotals(cart, discount, paidAmount, paymentMode);
    if (!totals.isPaymentSufficient) {
      notify('المبلغ المدفوع أقل من إجمالي الفاتورة', 'error');
      return;
    }
    if (paymentMode === 'credit' && !selectedCustomerId) {
      notify('يرجى اختيار العميل للبيع الآجل', 'error');
      return;
    }

    const customer = paymentMode === 'credit'
      ? state.customers.find((c) => c.id === selectedCustomerId)
      : undefined;

    const saleRecord: SaleRecord = {
      id: `s-${Date.now()}`,
      invoiceNumber: state.nextInvoiceNumber,
      createdAt: new Date().toISOString(),
      paymentMode,
      customerId: customer?.id,
      customerName: customer?.name,
      items: cart.map((i) => ({
        productId: i.productId,
        name: i.name,
        qty: i.qty,
        price: i.price,
        cost: i.cost,
        lineTotal: roundMoney(i.price * i.qty),
        lineProfit: roundMoney((i.price - i.cost) * i.qty),
      })),
      subtotal: totals.subtotal,
      discount: totals.discount,
      total: totals.total,
      totalCost: totals.totalCost,
      netProfit: totals.netProfit,
      paidAmount: paymentMode === 'cash' ? roundMoney(paidAmount) : 0,
      changeAmount: paymentMode === 'cash' ? totals.changeAmount : 0,
      cashierRole: role,
    };

    setState((prev) => {
      if (!prev) return prev;
      const updatedProducts = prev.products.map((p) => {
        const line = cart.find((c) => c.productId === p.id);
        return line ? { ...p, stock: Math.max(0, p.stock - line.qty) } : p;
      });
      const updatedCustomers =
        paymentMode === 'credit' && customer
          ? prev.customers.map((c) =>
              c.id === customer.id ? { ...c, debt: roundMoney(c.debt + totals.total) } : c
            )
          : prev.customers;

      const auditEntry = appendAudit(
        prev,
        role,
        paymentMode === 'cash' ? 'فاتورة بيع نقدي' : 'فاتورة بيع آجل',
        `إصدار الفاتورة #${saleRecord.invoiceNumber} بقيمة ${totals.total.toFixed(2)} ${prev.receiptSettings.currency}${customer ? ` للعميل ${customer.name}` : ''}`
      );

      return {
        ...prev,
        products: updatedProducts,
        customers: updatedCustomers,
        sales: [saleRecord, ...prev.sales],
        auditLogs: [auditEntry, ...prev.auditLogs].slice(0, 120),
        nextInvoiceNumber: prev.nextInvoiceNumber + 1,
      };
    });

    setLastCompletedSale(saleRecord);
    setReceiptPreviewSale(saleRecord);
    handleClearCart();
    setPaymentMode('cash');
    setSelectedCustomerId('');
    notify(`تم إصدار الفاتورة #${saleRecord.invoiceNumber} بنجاح`, 'success');

    // Auto-print & open drawer via Electron ESC/POS or Windows Silent Spooler
    if (state.receiptSettings.printer?.autoPrintOnSale && window.desktopAPI?.printReceipt) {
      const pr = state.receiptSettings.printer;
      window.desktopAPI
        .printReceipt({
          mode: pr.mode,
          template: state.receiptSettings.template,
          printerName: pr.printerName,
          host: pr.networkHost,
          port: pr.networkPort,
          autoCut: pr.autoCut,
          openDrawer: pr.openDrawerOnCash && saleRecord.paymentMode === 'cash',
          settings: state.receiptSettings,
          sale: saleRecord,
        })
        .catch(() => {});
    }
  };

  // Secret 8-tap trigger within 3 seconds
  const handleSecretTap = () => {
    const now = Date.now();
    const recent = [...tapTimesRef.current.filter((t) => now - t <= 3000), now];
    tapTimesRef.current = recent;
    setSecretTapProgress(recent.length);

    if (tapResetTimerRef.current) window.clearTimeout(tapResetTimerRef.current);
    tapResetTimerRef.current = window.setTimeout(() => {
      tapTimesRef.current = [];
      setSecretTapProgress(0);
    }, 3000);

    if (recent.length >= 8) {
      tapTimesRef.current = [];
      setSecretTapProgress(0);
      if (vendorToken) {
        setActiveTab('vendor');
        notify('تم فتح لوحة مالك التطبيق', 'info');
      } else {
        setVendorModalOpen(true);
      }
    }
  };

  // Store Owner Auth handlers
  const handleSetupOwner = async (password: string, confirmPassword: string): Promise<string | null> => {
    try {
      const res = await fetch('/api/auth/owner/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, confirmPassword }),
      });
      const data = await res.json();
      if (!res.ok) return data.error || 'تعذر حفظ كلمة المرور';
      setOwnerToken(data.token);
      setOwnerConfigured(true);
      setRole('owner');
      notify('تم تعيين كلمة مرور المالك وتفعيل الصلاحيات الكاملة', 'success');
      return null;
    } catch {
      return 'تعذر الاتصال بالخادم';
    }
  };

  const handleLoginOwner = async (password: string): Promise<string | null> => {
    try {
      const res = await fetch('/api/auth/owner/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await res.json();
      if (!res.ok) return data.error || 'كلمة المرور غير صحيحة';
      setOwnerToken(data.token);
      setRole('owner');
      notify('تم تسجيل دخول مالك المحل', 'success');
      return null;
    } catch {
      return 'تعذر الاتصال بالخادم';
    }
  };

  const handleChangeOwnerPassword = async (
    currentPassword: string,
    newPassword: string,
    confirmPassword: string
  ): Promise<string | null> => {
    try {
      const res = await fetch('/api/auth/owner/change', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken || ''}`,
        },
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      const data = await res.json();
      if (!res.ok) return data.error || 'تعذر تغيير كلمة المرور';
      notify('تم تحديث كلمة مرور مالك المحل بنجاح', 'success');
      return null;
    } catch {
      return 'تعذر الاتصال بالخادم';
    }
  };

  const handleLockToCashier = () => {
    setOwnerToken(null);
    setRole('cashier');
    if (activeTab === 'reports') setActiveTab('pos');
    notify('تم الرجوع إلى صلاحية الكاشير', 'info');
  };

  // Vendor Auth & Licenses
  const fetchVendorLicenses = useCallback(async (token: string) => {
    setVendorLoading(true);
    try {
      const [licRes, cfgRes] = await Promise.all([
        fetch('/api/vendor/licenses', {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch('/api/vendor/config', {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);
      if (licRes.ok) {
        const data = await licRes.json();
        setVendorLicenses(Array.isArray(data.licenses) ? data.licenses : []);
      }
      if (cfgRes.ok) {
        const cfg = await cfgRes.json();
        setVendorConfig({
          supportWhatsapp: String(cfg.supportWhatsapp || ''),
          licenseServerUrl: String(cfg.licenseServerUrl || ''),
        });
        setSupportWhatsapp(String(cfg.supportWhatsapp || ''));
      }
    } finally {
      setVendorLoading(false);
    }
  }, []);

  const handleSaveVendorConfig = async (cfg: VendorConfig) => {
    if (!vendorToken) return;
    try {
      const res = await fetch('/api/vendor/config', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${vendorToken}`,
        },
        body: JSON.stringify(cfg),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || 'تعذر حفظ الإعدادات', 'error');
        return;
      }
      setVendorConfig({
        supportWhatsapp: String(data.supportWhatsapp || ''),
        licenseServerUrl: String(data.licenseServerUrl || ''),
      });
      setSupportWhatsapp(String(data.supportWhatsapp || ''));
      notify('تم حفظ إعدادات واتساب وخادم التراخيص', 'success');
    } catch {
      notify('تعذر الاتصال بالخادم', 'error');
    }
  };

  const handleSetupVendor = async (username: string, password: string, confirmPassword: string): Promise<string | null> => {
    try {
      const res = await fetch('/api/auth/vendor/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, confirmPassword }),
      });
      const data = await res.json();
      if (!res.ok) return data.error || 'تعذر إعداد الحساب';
      setVendorToken(data.token);
      setVendorUsername(data.username);
      setVendorConfigured(true);
      setActiveTab('vendor');
      fetchVendorLicenses(data.token);
      notify('تم إنشاء حساب مالك التطبيق وفتح لوحة التراخيص', 'success');
      return null;
    } catch {
      return 'تعذر الاتصال بالخادم';
    }
  };

  const handleLoginVendor = async (username: string, password: string): Promise<string | null> => {
    try {
      const res = await fetch('/api/auth/vendor/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok) return data.error || 'بيانات الدخول غير صحيحة';
      setVendorToken(data.token);
      setVendorUsername(data.username);
      setActiveTab('vendor');
      fetchVendorLicenses(data.token);
      notify('مرحباً بك في لوحة مالك التطبيق', 'success');
      return null;
    } catch {
      return 'تعذر الاتصال بالخادم';
    }
  };

  const handleGenerateLicense = async (payload: { deviceId: string; plan: PlanId; customerName: string }) => {
    if (!vendorToken) return;
    const res = await fetch('/api/vendor/licenses', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${vendorToken}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || 'تعذر توليد الكود', 'error');
      return;
    }
    setVendorLicenses((prev) => [data.license, ...prev]);
    notify(`تم توليد كود التفعيل: ${data.license.code}`, 'success');
  };

  const handleExtendLicense = async (id: string) => {
    if (!vendorToken) return;
    const res = await fetch(`/api/vendor/licenses/${encodeURIComponent(id)}/extend`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${vendorToken}` },
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || 'تعذر التمديد', 'error');
      return;
    }
    setVendorLicenses((prev) => prev.map((l) => (l.id === id ? data.license : l)));
    notify('تم تمديد الترخيص +30 يوماً', 'success');
  };

  const handleRevokeLicense = async (id: string) => {
    if (!vendorToken) return;
    const res = await fetch(`/api/vendor/licenses/${encodeURIComponent(id)}/revoke`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${vendorToken}` },
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || 'تعذر إلغاء الترخيص', 'error');
      return;
    }
    setVendorLicenses((prev) => prev.map((l) => (l.id === id ? data.license : l)));
    if (state && data.license.deviceId === state.deviceId) {
      setLicense({
        status: 'revoked',
        plan: data.license.plan,
        expiresAt: data.license.expiresAt,
        code: data.license.code,
      });
    }
    notify('تم إلغاء الترخيص', 'info');
  };

  const handleActivateCode = async (code: string) => {
    if (!state) return;
    try {
      const res = await fetch('/api/license/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: state.deviceId, code }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || 'فشل التفعيل', 'error');
        return;
      }
      setLicense(data.license as LicenseStatus);
      notify('تم تفعيل الترخيص بنجاح!', 'success');
    } catch {
      notify('تعذر الاتصال بخادم التحقق من التراخيص', 'error');
    }
  };

  // Inventory CRUD & CSV
  const handleSaveProduct = (product: Product) => {
    setState((prev) => {
      if (!prev) return prev;
      const exists = prev.products.some((p) => p.id === product.id);
      const products = exists
        ? prev.products.map((p) => (p.id === product.id ? product : p))
        : [product, ...prev.products];
      const audit = appendAudit(
        prev,
        'owner',
        exists ? 'تعديل صنف' : 'إضافة صنف',
        `${product.name} — سعر البيع: ${product.price.toFixed(2)} ${prev.receiptSettings.currency}`
      );
      return { ...prev, products, auditLogs: [audit, ...prev.auditLogs].slice(0, 120) };
    });
    notify('تم حفظ بيانات الصنف', 'success');
  };

  const handleDeleteProduct = (productId: string) => {
    setState((prev) => {
      if (!prev) return prev;
      const target = prev.products.find((p) => p.id === productId);
      const audit = appendAudit(
        prev,
        'owner',
        'حذف صنف',
        `حذف الصنف: ${target?.name || productId}`
      );
      return {
        ...prev,
        products: prev.products.filter((p) => p.id !== productId),
        auditLogs: [audit, ...prev.auditLogs].slice(0, 120),
      };
    });
    notify('تم حذف الصنف من المخزون', 'info');
  };

  const handleExportCsv = () => {
    if (!state) return;
    const csv = productsToCsv(state.products, role === 'owner');
    downloadTextFile(
      `mamlakat-inventory-${new Date().toISOString().slice(0, 10)}.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
    notify(
      role === 'owner' ? 'تم تصدير ملف المخزون الكامل CSV' : 'تم تصدير ملف CSV (بدون سعر التكلفة)',
      'success'
    );
  };

  const handleImportCsvFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const { products, errors } = parseProductsCsv(reader.result);
      if (products.length === 0) {
        notify(errors[0] || 'لم يتم العثور على أصناف صالحة في الملف', 'error');
        return;
      }
      setState((prev) => {
        if (!prev) return prev;
        const audit = appendAudit(
          prev,
          'owner',
          'استيراد CSV',
          `استيراد ${products.length} صنف جديد للمخزون`
        );
        return {
          ...prev,
          products: [...products, ...prev.products],
          auditLogs: [audit, ...prev.auditLogs].slice(0, 120),
        };
      });
      notify(`تم استيراد ${products.length} صنف بنجاح`, 'success');
    };
    reader.readAsText(file, 'utf-8');
  };

  // Customers & Debts
  const handleSaveCustomer = (customer: Customer) => {
    setState((prev) => {
      if (!prev) return prev;
      const audit = appendAudit(prev, role, 'إضافة عميل', `إضافة العميل: ${customer.name}`);
      return {
        ...prev,
        customers: [customer, ...prev.customers],
        auditLogs: [audit, ...prev.auditLogs].slice(0, 120),
      };
    });
    notify('تمت إضافة العميل بنجاح', 'success');
  };

  const handleConfirmDebtPayment = (customerId: string, amount: number, note: string) => {
    setState((prev) => {
      if (!prev) return prev;
      const target = prev.customers.find((c) => c.id === customerId);
      const customers = prev.customers.map((c) => {
        if (c.id !== customerId) return c;
        const newDebt = roundMoney(Math.max(0, c.debt - amount));
        return {
          ...c,
          debt: newDebt,
          payments: [
            { id: `pay-${Date.now()}`, amount, date: new Date().toISOString(), note },
            ...c.payments,
          ],
        };
      });
      const audit = appendAudit(
        prev,
        role,
        'سداد دين عميل',
        `سداد ${amount.toFixed(2)} ${prev.receiptSettings.currency} من العميل ${target?.name || ''}`
      );
      return { ...prev, customers, auditLogs: [audit, ...prev.auditLogs].slice(0, 120) };
    });
    notify('تم تسجيل دفعة السداد وتحديث رصيد العميل', 'success');
  };

  // Shift handover
  const salesKpis = useMemo(() => computeSalesKpis(state?.sales ?? []), [state?.sales]);

  const handleCloseShift = (payload: { openingCash: number; actualCash: number; note: string }) => {
    const { expectedCash, variance } = calculateShiftReconciliation(
      payload.openingCash,
      salesKpis.cashSales,
      payload.actualCash
    );
    setState((prev) => {
      if (!prev) return prev;
      const shift = {
        id: `sh-${Date.now()}`,
        openedAt: new Date(Date.now() - 8 * 3600 * 1000).toISOString(),
        closedAt: new Date().toISOString(),
        openingCash: payload.openingCash,
        cashSales: salesKpis.cashSales,
        creditSales: salesKpis.creditSales,
        expectedCash,
        actualCash: payload.actualCash,
        variance,
        note: payload.note || (variance === 0 ? 'مطابق بالكامل' : 'يوجد فرق في الجرد'),
        closedBy: 'مالك المحل',
      };
      const audit = appendAudit(
        prev,
        'owner',
        'تسليم وردية',
        `إغلاق وردية — المتوقع ${expectedCash.toFixed(2)} / الفعلي ${payload.actualCash.toFixed(2)} (الفرق ${variance.toFixed(2)})`
      );
      return {
        ...prev,
        shifts: [shift, ...prev.shifts],
        auditLogs: [audit, ...prev.auditLogs].slice(0, 120),
      };
    });
    notify('تم تسجيل تسليم الوردية بنجاح', 'success');
  };

  // Backup / Restore JSON
  const handleExportJsonBackup = () => {
    if (!state) return;
    downloadTextFile(
      `mamlakat-pos-backup-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(state, null, 2),
      'application/json'
    );
    notify('تم تنزيل النسخة الاحتياطية JSON', 'success');
  };

  const handleImportJsonBackup = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as PosAppState;
        if (!parsed || !Array.isArray(parsed.products) || !Array.isArray(parsed.customers)) {
          notify('ملف النسخة الاحتياطية غير صالح', 'error');
          return;
        }
        setState(parsed);
        notify('تمت استعادة النسخة الاحتياطية بنجاح', 'success');
      } catch {
        notify('تعذر قراءة ملف JSON', 'error');
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleCopyText = (text: string, label: string) => {
    navigator.clipboard?.writeText(text).then(
      () => notify(`تم نسخ ${label}`, 'success'),
      () => notify(`تعذر النسخ التلقائي لـ ${label}`, 'info')
    );
  };

  const handleResetDemoData = () => {
    setState((prev) => {
      if (!prev) return prev;
      const cleanAudit = appendAudit(
        prev,
        'owner',
        'تصفير البيانات التجريبية',
        'تم بدء متجر جديد وحذف بيانات التجربة'
      );
      return {
        ...prev,
        products: [],
        customers: [],
        sales: [],
        shifts: [],
        auditLogs: [cleanAudit],
        nextInvoiceNumber: 1,
      };
    });
    setCart([]);
    setLastCompletedSale(null);
    setReceiptPreviewSale(null);
    notify('تم تصفير البيانات التجريبية — يمكنك الآن إضافة أصنافك الحقيقية', 'success');
  };

  const handlePrint = () => {
    if (window.desktopAPI?.printReceipt && state) {
      const pr = state.receiptSettings.printer;
      const targetSale = receiptPreviewSale || lastCompletedSale || state.sales[0] || null;
      window.desktopAPI
        .printReceipt({
          mode: pr?.mode || 'spooler',
          template: state.receiptSettings.template,
          printerName: pr?.printerName || '',
          host: pr?.networkHost || '',
          port: pr?.networkPort || 9100,
          autoCut: pr?.autoCut !== false,
          openDrawer: Boolean(pr?.openDrawerOnCash && targetSale?.paymentMode === 'cash'),
          settings: state.receiptSettings,
          sale: targetSale,
        })
        .catch((err) => {
          notify(err instanceof Error ? err.message : 'تعذرت الطباعة المباشرة', 'error');
        });
      return;
    }
    window.print();
  };

  const handleChangeReceiptSettings = (next: ReceiptSettings) => {
    setState((prev) => (prev ? { ...prev, receiptSettings: next } : prev));
  };

  const handleToggleTheme = () => {
    setState((prev) =>
      prev ? { ...prev, theme: prev.theme === 'dark' ? 'light' : 'dark' } : prev
    );
  };

  if (!state) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center space-y-3">
          <div className="btn-accent h-12 w-12 mx-auto rounded-xl animate-pulse" />
          <p className="font-bold text-sm" style={{ color: 'var(--text-secondary)' }}>
            جارٍ تحميل مملكة الغذاء POS...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col" dir="rtl">
      <Toast toast={toast} onDismiss={() => setToast(null)} />

      <Header
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        role={role}
        theme={state.theme}
        onToggleTheme={handleToggleTheme}
        onOpenRoleModal={() => {
          setOwnerModalChangeMode(false);
          setOwnerModalOpen(true);
        }}
        license={license}
        vendorUnlocked={Boolean(vendorToken)}
        onSecretTap={handleSecretTap}
        secretTapProgress={secretTapProgress}
      />

      <main className="no-print flex-1 max-w-[1600px] w-full mx-auto px-4 lg:px-6 py-5">
        {activeTab === 'pos' && (
          <PosTab
            products={state.products}
            customers={state.customers}
            cart={cart}
            paymentMode={paymentMode}
            onChangePaymentMode={setPaymentMode}
            selectedCustomerId={selectedCustomerId}
            onChangeCustomerId={setSelectedCustomerId}
            discount={discount}
            onChangeDiscount={setDiscount}
            paidAmount={paidAmount}
            onChangePaidAmount={setPaidAmount}
            onAddToCart={handleAddToCart}
            onUpdateCartQty={handleUpdateCartQty}
            onRemoveCartItem={handleRemoveCartItem}
            onClearCart={handleClearCart}
            onCheckout={handleCheckout}
            onBarcodeSubmit={handleBarcodeSubmit}
            currency={state.receiptSettings.currency}
            lastScannedBarcode={lastScannedBarcode}
          />
        )}

        {activeTab === 'inventory' && (
          <InventoryTab
            role={role}
            products={state.products}
            customers={state.customers}
            currency={state.receiptSettings.currency}
            shopName={state.receiptSettings.shopName}
            onAddProduct={() => {
              setEditingProduct(null);
              setProductModalOpen(true);
            }}
            onEditProduct={(p) => {
              setEditingProduct(p);
              setProductModalOpen(true);
            }}
            onDeleteProduct={handleDeleteProduct}
            onExportCsv={handleExportCsv}
            onImportCsvFile={handleImportCsvFile}
            onAddCustomer={() => setCustomerModalOpen(true)}
            onOpenPaymentModal={(c) => setPaymentCustomer(c)}
            onUnlockOwner={() => {
              setOwnerModalChangeMode(false);
              setOwnerModalOpen(true);
            }}
          />
        )}

        {activeTab === 'receipt' && (
          <ReceiptTab
            settings={state.receiptSettings}
            onChangeSettings={handleChangeReceiptSettings}
            lastSale={lastCompletedSale || state.sales[0] || null}
            onPrint={handlePrint}
            onNotify={notify}
          />
        )}

        {activeTab === 'reports' && (
          <ReportsTab
            role={role}
            products={state.products}
            sales={state.sales}
            shifts={state.shifts}
            auditLogs={state.auditLogs}
            currency={state.receiptSettings.currency}
            onUnlockOwner={() => {
              setOwnerModalChangeMode(false);
              setOwnerModalOpen(true);
            }}
            onOpenPasswordChange={() => {
              setOwnerModalChangeMode(true);
              setOwnerModalOpen(true);
            }}
            onOpenShiftModal={() => setShiftModalOpen(true)}
            onExportJsonBackup={handleExportJsonBackup}
            onImportJsonBackup={handleImportJsonBackup}
            onResetDemoData={handleResetDemoData}
          />
        )}

        {activeTab === 'plans' && (
          <PlansTab
            deviceId={state.deviceId}
            license={license}
            supportWhatsapp={supportWhatsapp}
            onActivateCode={handleActivateCode}
            onCopyText={handleCopyText}
          />
        )}

        {activeTab === 'vendor' && vendorToken && (
          <VendorTab
            vendorUsername={vendorUsername}
            currentDeviceId={state.deviceId}
            licenses={vendorLicenses}
            loading={vendorLoading}
            vendorConfig={vendorConfig}
            onSaveVendorConfig={handleSaveVendorConfig}
            onGenerateLicense={handleGenerateLicense}
            onExtendLicense={handleExtendLicense}
            onRevokeLicense={handleRevokeLicense}
            onRefresh={() => fetchVendorLicenses(vendorToken)}
            onLogout={() => {
              setVendorToken(null);
              setActiveTab('pos');
              notify('تم إغلاق لوحة مالك التطبيق', 'info');
            }}
            onCopyText={handleCopyText}
          />
        )}
      </main>

      {/* Hidden container used only during @media print */}
      <div className="print-only-container">
        <ReceiptPaper
          settings={state.receiptSettings}
          sale={receiptPreviewSale || lastCompletedSale || state.sales[0] || null}
        />
      </div>

      {/* Modals */}
      {ownerModalOpen && (
        <OwnerRoleModal
          role={role}
          ownerConfigured={ownerConfigured}
          forceChangeMode={ownerModalChangeMode}
          onClose={() => {
            setOwnerModalOpen(false);
            setOwnerModalChangeMode(false);
          }}
          onSetupOwner={handleSetupOwner}
          onLoginOwner={handleLoginOwner}
          onChangeOwnerPassword={handleChangeOwnerPassword}
          onLockToCashier={handleLockToCashier}
        />
      )}

      {vendorModalOpen && (
        <VendorAuthModal
          vendorConfigured={vendorConfigured}
          onClose={() => setVendorModalOpen(false)}
          onSetupVendor={handleSetupVendor}
          onLoginVendor={handleLoginVendor}
        />
      )}

      {productModalOpen && (
        <ProductModal
          product={editingProduct}
          onClose={() => {
            setProductModalOpen(false);
            setEditingProduct(null);
          }}
          onSave={handleSaveProduct}
        />
      )}

      {customerModalOpen && (
        <CustomerModal
          onClose={() => setCustomerModalOpen(false)}
          onSave={handleSaveCustomer}
        />
      )}

      {paymentCustomer && (
        <DebtPaymentModal
          customer={paymentCustomer}
          currency={state.receiptSettings.currency}
          onClose={() => setPaymentCustomer(null)}
          onConfirmPayment={handleConfirmDebtPayment}
        />
      )}

      {shiftModalOpen && (
        <ShiftHandoverModal
          cashSales={salesKpis.cashSales}
          creditSales={salesKpis.creditSales}
          currency={state.receiptSettings.currency}
          onClose={() => setShiftModalOpen(false)}
          onCloseShift={handleCloseShift}
        />
      )}

      {receiptPreviewSale && (
        <SaleReceiptModal
          sale={receiptPreviewSale}
          settings={state.receiptSettings}
          onClose={() => setReceiptPreviewSale(null)}
          onPrint={handlePrint}
        />
      )}
    </div>
  );
}
