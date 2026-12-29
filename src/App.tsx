import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CartItem,
  Customer,
  LicenseStatus,
  PaymentMode,
  PosAppState,
  Product,
  ReceiptSettings,
  SaleRecord,
  StoreRole,
  TabId,
  UserProfile,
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
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  loadInitialPosState,
  savePosStateLocal,
  scheduleServerSync,
} from './utils/storageBridge';
import { auth, googleProvider, isOfflineError, isQuotaExceededError } from './utils/firebaseClient';
import {
  clearCloudSyncCache,
  pullStoreFromCloud,
  pushStoreToCloud,
  type CloudSyncStatus,
} from './utils/cloudSync';
import { Header } from './components/Header';
import { PosTab } from './components/PosTab';
import { InventoryTab } from './components/InventoryTab';
import { ReceiptTab } from './components/ReceiptTab';
import { ReportsTab } from './components/ReportsTab';
import { PlansTab } from './components/PlansTab';
import { AccountModal } from './components/AccountModal';
import {
  CustomerModal,
  DebtPaymentModal,
  ProductModal,
  SaleReceiptModal,
  ShiftHandoverModal,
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
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [ownerConfigured, setOwnerConfigured] = useState(false);
  const [legacyOwnerOnly, setLegacyOwnerOnly] = useState(false);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [supportWhatsapp, setSupportWhatsapp] = useState<string>('');
  const [licensePublicKeyConfigured, setLicensePublicKeyConfigured] = useState(false);
  const [licenseServerConfigured, setLicenseServerConfigured] = useState(false);

  // Firebase Cloud Sync state
  const [cloudUser, setCloudUser] = useState<FirebaseUser | null>(null);
  const [cloudAuthReady, setCloudAuthReady] = useState(false);
  const [cloudStatus, setCloudStatus] = useState<CloudSyncStatus>('disconnected');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const initialCloudSyncDoneRef = useRef<string | null>(null);
  const skipNextAutoPushRef = useRef(false);
  const cloudPushTimerRef = useRef<number | null>(null);
  const latestStateRef = useRef<PosAppState | null>(null);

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
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [accountModalMode, setAccountModalMode] = useState<'login' | 'register' | 'profile' | 'password' | undefined>(undefined);
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [paymentCustomer, setPaymentCustomer] = useState<Customer | null>(null);
  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [receiptPreviewSale, setReceiptPreviewSale] = useState<SaleRecord | null>(null);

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
          setLegacyOwnerOnly(Boolean(data.legacyOwnerOnly));
        }
      })
      .catch(() => {});

    fetch('/api/config/public')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data) {
          if (typeof data.supportWhatsapp === 'string') {
            setSupportWhatsapp(data.supportWhatsapp);
          }
          setLicensePublicKeyConfigured(Boolean(data.licensePublicKeyConfigured));
          setLicenseServerConfigured(Boolean(data.licenseServerConfigured));
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  // Persist state offline-first + schedule server backup sync + debounced cloud push
  useEffect(() => {
    if (!state) return;
    latestStateRef.current = state;
    document.documentElement.setAttribute('data-theme', state.theme);
    savePosStateLocal(state);
    scheduleServerSync(state);

    if (!cloudUser || initialCloudSyncDoneRef.current !== cloudUser.uid) {
      return;
    }
    if (skipNextAutoPushRef.current) {
      skipNextAutoPushRef.current = false;
      return;
    }
    if (cloudPushTimerRef.current !== null) {
      window.clearTimeout(cloudPushTimerRef.current);
    }
    const uid = cloudUser.uid;
    cloudPushTimerRef.current = window.setTimeout(() => {
      const snapshot = latestStateRef.current;
      if (!snapshot) return;
      setCloudStatus('syncing');
      setCloudError(null);
      pushStoreToCloud(uid, snapshot)
        .then(() => {
          setCloudStatus('synced');
          setLastSyncedAt(new Date().toISOString());
        })
        .catch((err) => {
          if (isOfflineError(err)) {
            setCloudStatus('offline');
          } else if (isQuotaExceededError(err)) {
            setCloudStatus('error');
            setCloudError('تم الوصول للحد اليومي المجاني للمزامنة السحابية. بياناتك محفوظة محلياً وستعود المزامنة تلقائياً غداً.');
          } else {
            setCloudStatus('error');
            setCloudError('تعذرت المزامنة السحابية مؤقتاً. بياناتك محفوظة محلياً.');
          }
        });
    }, 1500);

    return () => {
      if (cloudPushTimerRef.current !== null) {
        window.clearTimeout(cloudPushTimerRef.current);
      }
    };
  }, [state, cloudUser]);

  // Listen to Firebase Google Auth state for Cloud Sync
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setCloudUser(user);
      setCloudAuthReady(true);
      if (!user) {
        initialCloudSyncDoneRef.current = null;
        clearCloudSyncCache();
        setCloudStatus('disconnected');
        setCloudError(null);
      }
    });
    return unsubscribe;
  }, []);

  // Automatically pull cloud data when signing into Google (or initialize cloud backup if empty)
  const applyCloudPartialState = useCallback(
    (partial: NonNullable<Awaited<ReturnType<typeof pullStoreFromCloud>>['partialState']>) => {
      skipNextAutoPushRef.current = true;
      setState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          products: partial.products,
          customers: partial.customers,
          sales: partial.sales,
          shifts: partial.shifts,
          nextInvoiceNumber: partial.nextInvoiceNumber,
          receiptSettings: {
            ...prev.receiptSettings,
            shopName: partial.receiptMeta.shopName,
            phone: partial.receiptMeta.phone,
            address: partial.receiptMeta.address,
            footerNote: partial.receiptMeta.footerNote,
            taxNumber: partial.receiptMeta.taxNumber,
            currency: partial.receiptMeta.currency,
            template: partial.receiptMeta.template,
            showQr: partial.receiptMeta.showQr,
          },
        };
      });
    },
    []
  );

  const hasState = Boolean(state);
  useEffect(() => {
    if (!cloudAuthReady || !cloudUser || !hasState) return;
    if (initialCloudSyncDoneRef.current === cloudUser.uid) return;
    let cancelled = false;
    const uid = cloudUser.uid;
    setCloudStatus('syncing');
    setCloudError(null);

    pullStoreFromCloud(uid)
      .then(async (res) => {
        if (cancelled) return;
        if (res.exists && res.partialState) {
          applyCloudPartialState(res.partialState);
          initialCloudSyncDoneRef.current = uid;
          setCloudStatus('synced');
          setLastSyncedAt(new Date().toISOString());
          notify(
            `تم تنزيل ${res.partialState.products.length} منتج من السحابة تلقائياً`,
            'success'
          );
        } else {
          // First-time cloud link for this account: back up current local store
          const currentSnap = latestStateRef.current;
          if (!currentSnap) return;
          await pushStoreToCloud(uid, currentSnap);
          if (cancelled) return;
          initialCloudSyncDoneRef.current = uid;
          setCloudStatus('synced');
          setLastSyncedAt(new Date().toISOString());
          notify('تم حفظ منتجاتك وبيانات المتجر في السحابة بنجاح', 'success');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        initialCloudSyncDoneRef.current = uid;
        if (isOfflineError(err)) {
          setCloudStatus('offline');
        } else if (isQuotaExceededError(err)) {
          setCloudStatus('error');
          setCloudError('تم الوصول للحد اليومي المجاني للمزامنة السحابية.');
        } else {
          setCloudStatus('error');
          setCloudError('تعذر الاتصال بقاعدة البيانات السحابية حالياً.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [cloudAuthReady, cloudUser, hasState, applyCloudPartialState, notify]);

  const handleConnectGoogle = async () => {
    setCloudError(null);
    setCloudStatus('syncing');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setCloudStatus('disconnected');
        return;
      }
      setCloudStatus('error');
      setCloudError('تعذر تسجيل الدخول عبر Google. تحقق من اتصال الإنترنت وحاول مرة أخرى.');
    }
  };

  const handleDisconnectGoogle = async () => {
    try {
      await signOut(auth);
      notify('تم فصل الحساب السحابي — بياناتك المحلية ما زالت محفوظة', 'info');
    } catch {
      notify('تعذر فصل الحساب السحابي', 'error');
    }
  };

  const handlePushCloudNow = async () => {
    if (!cloudUser || !state) return;
    setCloudStatus('syncing');
    setCloudError(null);
    try {
      await pushStoreToCloud(cloudUser.uid, state);
      setCloudStatus('synced');
      setLastSyncedAt(new Date().toISOString());
      notify('تم حفظ جميع التغييرات في السحابة بنجاح', 'success');
    } catch (err) {
      if (isOfflineError(err)) {
        setCloudStatus('offline');
        notify('لا يوجد اتصال إنترنت — تم الحفظ محلياً', 'info');
      } else if (isQuotaExceededError(err)) {
        setCloudStatus('error');
        setCloudError('تم الوصول للحد اليومي المجاني للمزامنة السحابية.');
      } else {
        setCloudStatus('error');
        setCloudError('تعذر حفظ البيانات في السحابة حالياً.');
      }
    }
  };

  const handlePullCloudNow = async () => {
    if (!cloudUser) return;
    setCloudStatus('syncing');
    setCloudError(null);
    try {
      const res = await pullStoreFromCloud(cloudUser.uid);
      if (res.exists && res.partialState) {
        applyCloudPartialState(res.partialState);
        setCloudStatus('synced');
        setLastSyncedAt(new Date().toISOString());
        notify(
          `تم تحديث البيانات من السحابة (${res.partialState.products.length} منتج)`,
          'success'
        );
      } else {
        setCloudStatus('synced');
        notify('لا توجد نسخة سحابية سابقة لهذا الحساب بعد', 'info');
      }
    } catch (err) {
      if (isOfflineError(err)) {
        setCloudStatus('offline');
        notify('لا يوجد اتصال إنترنت حالياً', 'info');
      } else {
        setCloudStatus('error');
        setCloudError('تعذر تنزيل البيانات من السحابة حالياً.');
      }
    }
  };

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
      if (accountModalOpen || productModalOpen || customerModalOpen || paymentCustomer || shiftModalOpen || receiptPreviewSale) {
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
  }, [activeTab, accountModalOpen, productModalOpen, customerModalOpen, paymentCustomer, shiftModalOpen, receiptPreviewSale]);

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

  // Multi-user Auth & Staff Account Handlers
  const fetchUsers = useCallback(async (token: string) => {
    setUsersLoading(true);
    try {
      const res = await fetch('/api/users', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setUsers(Array.isArray(data.users) ? data.users : []);
      }
    } catch {
      // Ignore offline error
    } finally {
      setUsersLoading(false);
    }
  }, []);

  const handleLogin = async (identifier: string, password: string): Promise<string | null> => {
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password }),
      });
      const data = await res.json();
      if (!res.ok) return data.error || 'بيانات الدخول غير صحيحة';
      const user = data.user as UserProfile;
      setOwnerToken(data.token);
      setCurrentUser(user);
      setRole(user.role);
      if (user.role === 'owner') {
        fetchUsers(data.token);
      } else {
        setUsers([]);
        if (activeTab === 'reports') setActiveTab('pos');
      }
      notify(`مرحباً ${user.displayName} (${user.role === 'owner' ? 'مالك المحل' : 'كاشير'})`, 'success');
      return null;
    } catch {
      return 'تعذر الاتصال بالخادم';
    }
  };

  const handleRegister = async (payload: {
    displayName: string;
    email: string;
    username: string;
    password: string;
    confirmPassword: string;
  }): Promise<string | null> => {
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) return data.error || 'تعذر إنشاء الحساب';
      const user = data.user as UserProfile;
      setOwnerToken(data.token);
      setCurrentUser(user);
      setRole(user.role);
      setOwnerConfigured(true);
      if (user.role === 'owner') {
        setLegacyOwnerOnly(false);
        fetchUsers(data.token);
      }
      notify(
        user.role === 'owner'
          ? `تم إنشاء حساب مالك المحل بنجاح: ${user.displayName}`
          : `تم إنشاء حسابك بنجاح: ${user.displayName}`,
        'success'
      );
      return null;
    } catch {
      return 'تعذر الاتصال بالخادم';
    }
  };

  const handleUpdateProfile = async (payload: {
    displayName: string;
    email: string;
    username: string;
  }): Promise<string | null> => {
    if (!ownerToken) return 'يرجى تسجيل الدخول أولاً';
    try {
      const res = await fetch('/api/auth/me', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) return data.error || 'تعذر تحديث بيانات الحساب';
      if (data.token) setOwnerToken(data.token);
      const user = data.user as UserProfile;
      setCurrentUser(user);
      setLegacyOwnerOnly(false);
      if (user.role === 'owner') {
        fetchUsers(data.token || ownerToken);
      }
      notify('تم حفظ بيانات حسابك بنجاح', 'success');
      return null;
    } catch {
      return 'تعذر الاتصال بالخادم';
    }
  };

  const handleChangeOwnPassword = async (
    currentPassword: string,
    newPassword: string,
    confirmPassword: string
  ): Promise<string | null> => {
    if (!ownerToken) return 'يرجى تسجيل الدخول أولاً';
    try {
      const res = await fetch('/api/auth/me/password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      const data = await res.json();
      if (!res.ok) return data.error || 'تعذر تغيير كلمة المرور';
      notify('تم تحديث كلمة المرور بنجاح', 'success');
      return null;
    } catch {
      return 'تعذر الاتصال بالخادم';
    }
  };

  const handleLogout = () => {
    setOwnerToken(null);
    setCurrentUser(null);
    setUsers([]);
    setRole('cashier');
    if (activeTab === 'reports') setActiveTab('pos');
    notify('تم تسجيل الخروج بنجاح', 'info');
  };

  const handleCreateUser = async (payload: {
    displayName: string;
    email: string;
    username: string;
    password: string;
    role: StoreRole;
  }): Promise<string | null> => {
    if (!ownerToken) return 'يرجى تسجيل الدخول';
    try {
      const res = await fetch('/api/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) return data.error || 'تعذر إضافة الحساب';
      setUsers((prev) => [...prev, data.user as UserProfile]);
      notify(`تم إنشاء حساب: ${data.user.displayName}`, 'success');
      return null;
    } catch {
      return 'تعذر الاتصال بالخادم';
    }
  };

  const handleUpdateUser = async (
    id: string,
    payload: { role?: StoreRole; active?: boolean; newPassword?: string }
  ): Promise<string | null> => {
    if (!ownerToken) return 'يرجى تسجيل الدخول';
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) return data.error || 'تعذر تحديث الحساب';
      const updated = data.user as UserProfile;
      setUsers((prev) => prev.map((u) => (u.id === id ? updated : u)));
      if (currentUser?.id === id) {
        setCurrentUser(updated);
        setRole(updated.role);
      }
      notify('تم تحديث بيانات الحساب', 'success');
      return null;
    } catch {
      return 'تعذر الاتصال بالخادم';
    }
  };

  const handleDeleteUser = async (id: string): Promise<string | null> => {
    if (!ownerToken) return 'يرجى تسجيل الدخول';
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      const data = await res.json();
      if (!res.ok) return data.error || 'تعذر حذف الحساب';
      setUsers((prev) => prev.filter((u) => u.id !== id));
      if (currentUser?.id === id) {
        handleLogout();
      }
      notify('تم حذف الحساب', 'info');
      return null;
    } catch {
      return 'تعذر الاتصال بالخادم';
    }
  };

  // Signed Offline License Activation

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
        closedBy: currentUser ? currentUser.displayName : 'مالك المحل',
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
        currentUser={currentUser}
        theme={state.theme}
        onToggleTheme={handleToggleTheme}
        onOpenRoleModal={() => {
          setAccountModalMode(undefined);
          setAccountModalOpen(true);
        }}
        license={license}
        cloudStatus={cloudStatus}
        cloudConnected={Boolean(cloudUser)}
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
              setAccountModalMode('login');
              setAccountModalOpen(true);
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
              setAccountModalMode('login');
              setAccountModalOpen(true);
            }}
            onOpenPasswordChange={() => {
              setAccountModalMode('password');
              setAccountModalOpen(true);
            }}
            onOpenShiftModal={() => setShiftModalOpen(true)}
            onExportJsonBackup={handleExportJsonBackup}
            onImportJsonBackup={handleImportJsonBackup}
            onResetDemoData={handleResetDemoData}
            users={users}
            currentUserId={currentUser?.id ?? null}
            usersLoading={usersLoading}
            onCreateUser={handleCreateUser}
            onUpdateUser={handleUpdateUser}
            onDeleteUser={handleDeleteUser}
          />
        )}

        {activeTab === 'plans' && (
          <PlansTab
            deviceId={state.deviceId}
            license={license}
            supportWhatsapp={supportWhatsapp}
            licensePublicKeyConfigured={licensePublicKeyConfigured}
            licenseServerConfigured={licenseServerConfigured}
            onActivateCode={handleActivateCode}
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
      {accountModalOpen && (
        <AccountModal
          currentUser={currentUser}
          ownerConfigured={ownerConfigured}
          legacyOwnerOnly={legacyOwnerOnly}
          initialMode={accountModalMode}
          onClose={() => {
            setAccountModalOpen(false);
            setAccountModalMode(undefined);
          }}
          onLogin={handleLogin}
          onRegister={handleRegister}
          onUpdateProfile={handleUpdateProfile}
          onChangePassword={handleChangeOwnPassword}
          onLogout={handleLogout}
          cloudUser={cloudUser}
          cloudStatus={cloudStatus}
          lastSyncedAt={lastSyncedAt}
          cloudError={cloudError}
          onConnectGoogle={handleConnectGoogle}
          onDisconnectGoogle={handleDisconnectGoogle}
          onPushCloudNow={handlePushCloudNow}
          onPullCloudNow={handlePullCloudNow}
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
