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
  computeShiftWindowSales,
  findProductsByBarcode,
  parseProductsCsv,
  productsToCsv,
  roundMoney,
  sanitizeRestoredState,
} from './utils/posMath';
import { BarcodeWedgeDetector } from './utils/barcodeScanner';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  flushServerSync,
  loadInitialPosState,
  savePosStateLocal,
  scheduleServerSync,
} from './utils/storageBridge';
import { auth, googleProvider, isOfflineError, isQuotaExceededError } from './utils/firebaseClient';
import {
  clearCloudSyncCache,
  mergeLocalAndCloudState,
  pullStoreFromCloud,
  pushStoreToCloud,
  type CloudSyncStatus,
} from './utils/cloudSync';
import { buildSaleCurrencySnapshot } from './utils/currency';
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
  const checkoutUnlockTimerRef = useRef<number | null>(null);
  const latestStateRef = useRef<PosAppState | null>(null);
  const isCheckingOutRef = useRef(false);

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

  // Cleanup pending timers and flush server backup on unload/unmount
  useEffect(() => {
    const handleUnload = () => {
      flushServerSync();
    };
    window.addEventListener('beforeunload', handleUnload);
    window.addEventListener('pagehide', handleUnload);
    return () => {
      window.removeEventListener('beforeunload', handleUnload);
      window.removeEventListener('pagehide', handleUnload);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (checkoutUnlockTimerRef.current) window.clearTimeout(checkoutUnlockTimerRef.current);
      if (cloudPushTimerRef.current !== null) window.clearTimeout(cloudPushTimerRef.current);
    };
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
    const saveRes = savePosStateLocal(state, (errMsg) => notify(errMsg, 'error'));
    if (!saveRes.ok && saveRes.error) {
      notify(saveRes.error, 'error');
    }
    scheduleServerSync(state, ownerToken);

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
        .then((res) => {
          setCloudStatus('synced');
          setLastSyncedAt(new Date().toISOString());
          const confirmed = res.deletedConfirmed;
          if (
            confirmed &&
            ((confirmed.products?.length ?? 0) > 0 ||
              (confirmed.customers?.length ?? 0) > 0 ||
              (confirmed.sales?.length ?? 0) > 0 ||
              (confirmed.shifts?.length ?? 0) > 0)
          ) {
            skipNextAutoPushRef.current = true;
            setState((prev) => {
              if (!prev || !prev.pendingDeletes) return prev;
              const filterOut = (arr?: string[], done?: string[]) => {
                if (!arr || !done || done.length === 0) return arr;
                const doneSet = new Set(done);
                const next = arr.filter((id) => !doneSet.has(id));
                return next.length > 0 ? next : undefined;
              };
              return {
                ...prev,
                pendingDeletes: {
                  products: filterOut(prev.pendingDeletes.products, confirmed.products),
                  customers: filterOut(prev.pendingDeletes.customers, confirmed.customers),
                  sales: filterOut(prev.pendingDeletes.sales, confirmed.sales),
                  shifts: filterOut(prev.pendingDeletes.shifts, confirmed.shifts),
                },
              };
            });
          }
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
  }, [state, cloudUser, ownerToken, notify]);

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

  // Conflict-safe merge when pulling cloud state (never wipes newer local records or offline changes)
  const applyCloudPartialState = useCallback(
    (partial: NonNullable<Awaited<ReturnType<typeof pullStoreFromCloud>>['partialState']>) => {
      skipNextAutoPushRef.current = true;
      setState((prev) => {
        if (!prev) return prev;
        return mergeLocalAndCloudState(prev, partial);
      });
      if (partial.truncatedCollections && partial.truncatedCollections.length > 0) {
        notify(
          `تنبيه: وصل بعض البيانات للحد الأقصى للسحب (${partial.truncatedCollections.join('، ')}) — لن يتم حذف أي سجل`,
          'info'
        );
      }
    },
    [notify]
  );

  // Automatic reconnect synchronization when coming back online
  useEffect(() => {
    const handleOnline = () => {
      if (!cloudUser || !latestStateRef.current) return;
      const uid = cloudUser.uid;
      setCloudStatus('syncing');
      setCloudError(null);
      pullStoreFromCloud(uid)
        .then(async (res) => {
          const current = latestStateRef.current;
          if (!current) return;
          const merged =
            res.exists && res.partialState
              ? mergeLocalAndCloudState(current, res.partialState)
              : current;
          if (res.exists && res.partialState) {
            skipNextAutoPushRef.current = true;
            setState(merged);
          }
          await pushStoreToCloud(uid, merged);
          setCloudStatus('synced');
          setLastSyncedAt(new Date().toISOString());
        })
        .catch((err) => {
          if (isOfflineError(err)) setCloudStatus('offline');
          else setCloudStatus('error');
        });
    };
    const handleOffline = () => {
      if (cloudUser) setCloudStatus('offline');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [cloudUser]);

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
      const matches = findProductsByBarcode(state.products, code);
      setLastScannedBarcode(code);
      if (matches.length === 0) {
        notify(`لم يتم العثور على صنف بالباركود: ${code}`, 'error');
        return false;
      }
      if (matches.length > 1) {
        const names = matches.slice(0, 2).map((p) => p.name).join(' / ');
        notify(`تنبيه: الباركود ${code} مكرر لأكثر من صنف (${names}). يرجى تعديل الباركود من المخزون`, 'error');
        return false;
      }
      handleAddToCart(matches[0]);
      notify(`تمت إضافة: ${matches[0].name}`, 'success');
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
    const onBlur = () => detector.reset();
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', onBlur);
    };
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

  // Checkout (re-entrancy locked, atomically validated, synchronously persisted, dual-currency snapshot)
  const handleCheckout = () => {
    if (isCheckingOutRef.current) return;
    const currentState = latestStateRef.current || state;
    if (!currentState || cart.length === 0) return;

    isCheckingOutRef.current = true;
    try {
      // Validate cart items against current inventory state right before committing
      const validLines: CartItem[] = [];
      for (const line of cart) {
        if (!Number.isFinite(line.qty) || line.qty <= 0) {
          notify('توجد كمية غير صالحة في السلة', 'error');
          return;
        }
        const liveProduct = currentState.products.find((p) => p.id === line.productId);
        if (!liveProduct) {
          notify(`الصنف "${line.name}" لم يعد موجوداً في المخزون`, 'error');
          return;
        }
        if (liveProduct.stock < line.qty) {
          notify(
            `الكمية المتاحة من "${liveProduct.name}" هي ${liveProduct.stock} فقط`,
            'error'
          );
          return;
        }
        validLines.push({
          ...line,
          name: liveProduct.name,
          price: liveProduct.price,
          cost: liveProduct.cost,
          unit: liveProduct.unit,
          qty: Math.floor(line.qty),
        });
      }

      const decimals = currentState.receiptSettings.primaryDecimals ?? 2;
      const totals = calculateCartTotals(validLines, discount, paidAmount, paymentMode, decimals);
      if (!totals.isPaymentSufficient) {
        notify('المبلغ المدفوع أقل من إجمالي الفاتورة', 'error');
        return;
      }

      let customer: Customer | undefined;
      if (paymentMode === 'credit') {
        if (!selectedCustomerId) {
          notify('يرجى اختيار العميل للبيع الآجل', 'error');
          return;
        }
        customer = currentState.customers.find((c) => c.id === selectedCustomerId);
        if (!customer) {
          notify('العميل المختار غير موجود، يرجى تحديث القائمة', 'error');
          return;
        }
      }

      const maxExistingInv = currentState.sales.reduce(
        (max, s) => Math.max(max, Number(s.invoiceNumber) || 0),
        0
      );
      const nextInv = Math.max(currentState.nextInvoiceNumber || 1, maxExistingInv + 1);
      const nowIso = new Date().toISOString();
      const paidFinal = paymentMode === 'cash' ? roundMoney(paidAmount) : 0;
      const changeFinal = paymentMode === 'cash' ? totals.changeAmount : 0;

      const currencySnapshot = buildSaleCurrencySnapshot(
        {
          subtotal: totals.subtotal,
          discount: totals.discount,
          total: totals.total,
          paidAmount: paidFinal,
          changeAmount: changeFinal,
        },
        currentState.receiptSettings
      );

      const saleId = `s-${nextInv}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const saleRecord: SaleRecord = {
        id: saleId,
        invoiceNumber: nextInv,
        createdAt: nowIso,
        updatedAt: nowIso,
        paymentMode,
        customerId: customer?.id,
        customerName: customer?.name,
        items: validLines.map((i) => ({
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
        paidAmount: paidFinal,
        changeAmount: changeFinal,
        cashierRole: role,
        ...currencySnapshot,
      };

      const qtyByProductId = new Map<string, number>();
      for (const line of validLines) {
        qtyByProductId.set(
          line.productId,
          (qtyByProductId.get(line.productId) || 0) + line.qty
        );
      }

      const updatedProducts = currentState.products.map((p) => {
        const deduct = qtyByProductId.get(p.id);
        return deduct
          ? { ...p, stock: Math.max(0, p.stock - deduct), updatedAt: nowIso }
          : p;
      });
      const updatedCustomers =
        paymentMode === 'credit' && customer
          ? currentState.customers.map((c) =>
              c.id === customer!.id
                ? { ...c, debt: roundMoney(c.debt + totals.total), updatedAt: nowIso }
                : c
            )
          : currentState.customers;

      const auditEntry = appendAudit(
        currentState,
        role,
        paymentMode === 'cash' ? 'فاتورة بيع نقدي' : 'فاتورة بيع آجل',
        `إصدار الفاتورة #${saleRecord.invoiceNumber} بقيمة ${totals.total.toFixed(
          currencySnapshot.primaryDecimals
        )} ${currencySnapshot.currency}${customer ? ` للعميل ${customer.name}` : ''}`
      );

      const nextState: PosAppState = {
        ...currentState,
        products: updatedProducts,
        customers: updatedCustomers,
        sales: [saleRecord, ...currentState.sales],
        auditLogs: [auditEntry, ...currentState.auditLogs].slice(0, 200),
        nextInvoiceNumber: nextInv + 1,
        updatedAt: nowIso,
      };

      // Synchronously persist to local storage BEFORE async print/cloud sync to survive crashes mid-checkout
      latestStateRef.current = nextState;
      const saveRes = savePosStateLocal(nextState, (errMsg) => notify(errMsg, 'error'));
      if (!saveRes.ok && saveRes.error) {
        notify(saveRes.error, 'error');
      }
      setState(nextState);

      setLastCompletedSale(saleRecord);
      setReceiptPreviewSale(saleRecord);
      handleClearCart();
      setPaymentMode('cash');
      setSelectedCustomerId('');
      notify(`تم إصدار الفاتورة #${saleRecord.invoiceNumber} بنجاح`, 'success');

      // Auto-print & open drawer via Electron ESC/POS or Windows Silent Spooler
      if (currentState.receiptSettings.printer?.autoPrintOnSale && window.desktopAPI?.printReceipt) {
        const pr = currentState.receiptSettings.printer;
        window.desktopAPI
          .printReceipt({
            mode: pr.mode,
            template: currentState.receiptSettings.template,
            printerName: pr.printerName,
            host: pr.networkHost,
            port: pr.networkPort,
            autoCut: pr.autoCut,
            openDrawer: pr.openDrawerOnCash && saleRecord.paymentMode === 'cash',
            settings: currentState.receiptSettings,
            sale: saleRecord,
          })
          .catch((err) => {
            notify(err instanceof Error ? err.message : 'تعذرت الطباعة التلقائية', 'error');
          });
      }
    } finally {
      if (checkoutUnlockTimerRef.current) window.clearTimeout(checkoutUnlockTimerRef.current);
      checkoutUnlockTimerRef.current = window.setTimeout(() => {
        isCheckingOutRef.current = false;
      }, 250);
    }
  };

  // Owner-only idempotent refund / return handler (restores inventory & adjusts credit customer debt)
  const handleRefundSale = useCallback(
    (saleId: string, reason: string) => {
      if (role !== 'owner') {
        notify('صلاحية استرجاع الفواتير متاحة لمالك المحل فقط', 'error');
        return;
      }
      const snapshot = latestStateRef.current || state;
      if (!snapshot) return;
      const existingTarget = snapshot.sales.find((s) => s.id === saleId);
      if (!existingTarget) return;
      if (existingTarget.status === 'refunded') {
        notify('تم استرجاع هذه الفاتورة مسبقاً', 'info');
        return;
      }

      const nowIso = new Date().toISOString();
      const refundReason = reason.trim() || 'إرجاع فاتورة';
      const updatedSale: SaleRecord = {
        ...existingTarget,
        status: 'refunded',
        refundedAt: nowIso,
        refundReason,
        updatedAt: nowIso,
      };

      setState((prev) => {
        if (!prev) return prev;
        const target = prev.sales.find((s) => s.id === saleId);
        if (!target || target.status === 'refunded') return prev;

        const restoreByProductId = new Map<string, number>();
        for (const item of target.items) {
          restoreByProductId.set(
            item.productId,
            (restoreByProductId.get(item.productId) || 0) + Math.max(0, Math.floor(item.qty))
          );
        }

        const products = prev.products.map((p) => {
          const qtyToAdd = restoreByProductId.get(p.id);
          return qtyToAdd
            ? { ...p, stock: Math.max(0, p.stock + qtyToAdd), updatedAt: nowIso }
            : p;
        });

        const customers =
          target.paymentMode === 'credit' && target.customerId
            ? prev.customers.map((c) =>
                c.id === target.customerId
                  ? {
                      ...c,
                      debt: roundMoney(Math.max(0, c.debt - target.total)),
                      updatedAt: nowIso,
                    }
                  : c
              )
            : prev.customers;

        const audit = appendAudit(
          prev,
          'owner',
          'استرجاع فاتورة',
          `استرجاع الفاتورة #${target.invoiceNumber} بقيمة ${target.total.toFixed(
            target.primaryDecimals ?? prev.receiptSettings.primaryDecimals ?? 2
          )} ${target.currency || prev.receiptSettings.currency} — السبب: ${refundReason}`
        );

        return {
          ...prev,
          products,
          customers,
          sales: prev.sales.map((s) => (s.id === saleId ? updatedSale : s)),
          auditLogs: [audit, ...prev.auditLogs].slice(0, 200),
          updatedAt: nowIso,
        };
      });

      setLastCompletedSale((prev) => (prev?.id === saleId ? updatedSale : prev));
      setReceiptPreviewSale((prev) => (prev?.id === saleId ? updatedSale : prev));
      notify(`تم استرجاع الفاتورة #${updatedSale.invoiceNumber} وإعادة الكميات للمخزون`, 'success');
    },
    [role, state, appendAudit, notify]
  );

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
      if (typeof data.token === 'string' && data.token) {
        setOwnerToken(data.token);
      }
      setState((prev) => {
        if (!prev) return prev;
        const audit = appendAudit(
          prev,
          currentUser?.role || role,
          'تغيير كلمة المرور',
          `تحديث كلمة مرور الحساب: ${currentUser?.displayName || currentUser?.username || 'مستخدم'}`
        );
        return { ...prev, auditLogs: [audit, ...prev.auditLogs].slice(0, 200) };
      });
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
      setState((prev) => {
        if (!prev) return prev;
        const audit = appendAudit(
          prev,
          'owner',
          'إضافة مستخدم',
          `إنشاء حساب ${data.user.role === 'owner' ? 'مالك' : 'كاشير'}: ${data.user.displayName}`
        );
        return { ...prev, auditLogs: [audit, ...prev.auditLogs].slice(0, 200) };
      });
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
      setState((prev) => {
        if (!prev) return prev;
        const changes: string[] = [];
        if (payload.role) changes.push(`الصلاحية: ${payload.role === 'owner' ? 'مالك' : 'كاشير'}`);
        if (typeof payload.active === 'boolean') changes.push(payload.active ? 'تفعيل' : 'تعطيل');
        if (payload.newPassword) changes.push('إعادة تعيين كلمة المرور');
        const audit = appendAudit(
          prev,
          'owner',
          'تعديل حساب مستخدم',
          `تحديث حساب ${updated.displayName}${changes.length ? ` (${changes.join('، ')})` : ''}`
        );
        return { ...prev, auditLogs: [audit, ...prev.auditLogs].slice(0, 200) };
      });
      notify('تم تحديث بيانات الحساب', 'success');
      return null;
    } catch {
      return 'تعذر الاتصال بالخادم';
    }
  };

  const handleDeleteUser = async (id: string): Promise<string | null> => {
    if (!ownerToken) return 'يرجى تسجيل الدخول';
    try {
      const removedName = users.find((u) => u.id === id)?.displayName || id;
      const res = await fetch(`/api/users/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      const data = await res.json();
      if (!res.ok) return data.error || 'تعذر حذف الحساب';
      setUsers((prev) => prev.filter((u) => u.id !== id));
      setState((prev) => {
        if (!prev) return prev;
        const audit = appendAudit(prev, 'owner', 'حذف مستخدم', `حذف حساب: ${removedName}`);
        return { ...prev, auditLogs: [audit, ...prev.auditLogs].slice(0, 200) };
      });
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
      const nextLicense = data.license as LicenseStatus;
      setLicense(nextLicense);
      setState((prev) => {
        if (!prev) return prev;
        const audit = appendAudit(
          prev,
          role,
          'تفعيل ترخيص',
          `تفعيل باقة ${nextLicense.plan || 'مدفوعة'} للجهاز ${prev.deviceId}`
        );
        return { ...prev, auditLogs: [audit, ...prev.auditLogs].slice(0, 200) };
      });
      notify('تم تفعيل الترخيص بنجاح!', 'success');
    } catch {
      notify('تعذر الاتصال بخادم التحقق من التراخيص', 'error');
    }
  };

  // Inventory CRUD & CSV
  const handleSaveProduct = (product: Product, adjustmentReason?: string) => {
    const nowIso = new Date().toISOString();
    const stampedProduct: Product = { ...product, updatedAt: nowIso };
    setState((prev) => {
      if (!prev) return prev;
      const existing = prev.products.find((p) => p.id === stampedProduct.id);
      const products = existing
        ? prev.products.map((p) => (p.id === stampedProduct.id ? stampedProduct : p))
        : [stampedProduct, ...prev.products];
      const stockDetail =
        existing && existing.stock !== stampedProduct.stock
          ? ` — الكمية: ${existing.stock} ← ${stampedProduct.stock}${adjustmentReason ? ` (${adjustmentReason})` : ''}`
          : '';
      const audit = appendAudit(
        prev,
        'owner',
        existing ? (existing.stock !== stampedProduct.stock ? 'تعديل مخزون وصنف' : 'تعديل صنف') : 'إضافة صنف',
        `${stampedProduct.name} — سعر البيع: ${stampedProduct.price.toFixed(2)} ${prev.receiptSettings.currency}${stockDetail}`
      );
      return {
        ...prev,
        products,
        auditLogs: [audit, ...prev.auditLogs].slice(0, 200),
        updatedAt: nowIso,
      };
    });
    notify('تم حفظ بيانات الصنف', 'success');
  };

  const handleDeleteProduct = (productId: string) => {
    const nowIso = new Date().toISOString();
    setState((prev) => {
      if (!prev) return prev;
      const target = prev.products.find((p) => p.id === productId);
      const prevDeletes = prev.pendingDeletes?.products || [];
      const nextDeletes = prevDeletes.includes(productId)
        ? prevDeletes
        : [...prevDeletes, productId];
      const audit = appendAudit(
        prev,
        'owner',
        'حذف صنف',
        `حذف الصنف: ${target?.name || productId}`
      );
      return {
        ...prev,
        products: prev.products.filter((p) => p.id !== productId),
        pendingDeletes: { ...prev.pendingDeletes, products: nextDeletes },
        auditLogs: [audit, ...prev.auditLogs].slice(0, 200),
        updatedAt: nowIso,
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
      const existing = latestStateRef.current?.products || state?.products || [];
      const { products, errors, duplicates } = parseProductsCsv(reader.result, existing);
      if (products.length === 0) {
        const msg =
          errors[0] ||
          duplicates[0] ||
          'لم يتم العثور على أصناف صالحة أو جديدة للاستيراد';
        notify(msg, 'error');
        return;
      }
      const nowIso = new Date().toISOString();
      setState((prev) => {
        if (!prev) return prev;
        const audit = appendAudit(
          prev,
          'owner',
          'استيراد CSV',
          `استيراد ${products.length} صنف جديد (تخطي ${duplicates.length} مكرر / ${errors.length} خطأ)`
        );
        return {
          ...prev,
          products: [...products, ...prev.products],
          auditLogs: [audit, ...prev.auditLogs].slice(0, 200),
          updatedAt: nowIso,
        };
      });
      const details: string[] = [];
      if (duplicates.length > 0) details.push(`${duplicates.length} مكرر`);
      if (errors.length > 0) details.push(`${errors.length} صف غير صالح`);
      notify(
        details.length > 0
          ? `تم استيراد ${products.length} صنف (تم تخطي: ${details.join('، ')})`
          : `تم استيراد ${products.length} صنف بنجاح`,
        details.length > 0 ? 'info' : 'success'
      );
    };
    reader.onerror = () => {
      notify('تعذر قراءة ملف CSV', 'error');
    };
    reader.readAsText(file, 'utf-8');
  };

  // Customers & Debts
  const handleSaveCustomer = (customer: Customer) => {
    const nowIso = new Date().toISOString();
    const stampedCustomer: Customer = { ...customer, updatedAt: nowIso };
    setState((prev) => {
      if (!prev) return prev;
      const audit = appendAudit(prev, role, 'إضافة عميل', `إضافة العميل: ${stampedCustomer.name}`);
      return {
        ...prev,
        customers: [stampedCustomer, ...prev.customers],
        auditLogs: [audit, ...prev.auditLogs].slice(0, 200),
        updatedAt: nowIso,
      };
    });
    notify('تمت إضافة العميل بنجاح', 'success');
  };

  const handleConfirmDebtPayment = (customerId: string, amount: number, note: string) => {
    const nowIso = new Date().toISOString();
    setState((prev) => {
      if (!prev) return prev;
      const target = prev.customers.find((c) => c.id === customerId);
      const customers = prev.customers.map((c) => {
        if (c.id !== customerId) return c;
        const newDebt = roundMoney(Math.max(0, c.debt - amount));
        return {
          ...c,
          debt: newDebt,
          updatedAt: nowIso,
          payments: [
            { id: `pay-${Date.now()}`, amount, date: nowIso, note },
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
      return {
        ...prev,
        customers,
        auditLogs: [audit, ...prev.auditLogs].slice(0, 200),
        updatedAt: nowIso,
      };
    });
    notify('تم تسجيل دفعة السداد وتحديث رصيد العميل', 'success');
  };

  // Shift handover (strictly scoped to invoices since the latest closed shift)
  const shiftWindow = useMemo(
    () =>
      computeShiftWindowSales(
        state?.sales ?? [],
        state?.shifts ?? [],
        state?.receiptSettings.primaryDecimals ?? 2
      ),
    [state?.sales, state?.shifts, state?.receiptSettings.primaryDecimals]
  );

  const handleCloseShift = (payload: { openingCash: number; actualCash: number; note: string }) => {
    const decimals = state?.receiptSettings.primaryDecimals ?? 2;
    const { expectedCash, variance } = calculateShiftReconciliation(
      payload.openingCash,
      shiftWindow.cashSales,
      payload.actualCash,
      decimals
    );
    setState((prev) => {
      if (!prev) return prev;
      const nowIso = new Date().toISOString();
      const shift = {
        id: `sh-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        openedAt: shiftWindow.openedAt || nowIso,
        closedAt: nowIso,
        updatedAt: nowIso,
        openingCash: payload.openingCash,
        cashSales: shiftWindow.cashSales,
        creditSales: shiftWindow.creditSales,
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
        `إغلاق وردية (${shiftWindow.invoiceCount} فاتورة) — المتوقع ${expectedCash.toFixed(2)} / الفعلي ${payload.actualCash.toFixed(2)} (الفرق ${variance.toFixed(2)})`
      );
      return {
        ...prev,
        shifts: [shift, ...prev.shifts],
        auditLogs: [audit, ...prev.auditLogs].slice(0, 200),
        updatedAt: nowIso,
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
    setState((prev) => {
      if (!prev) return prev;
      const audit = appendAudit(
        prev,
        'owner',
        'تصدير نسخة احتياطية',
        `تصدير JSON (${prev.products.length} صنف / ${prev.sales.length} فاتورة)`
      );
      return { ...prev, auditLogs: [audit, ...prev.auditLogs].slice(0, 200) };
    });
    notify('تم تنزيل النسخة الاحتياطية JSON', 'success');
  };

  const handleImportJsonBackup = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as unknown;
        const current = latestStateRef.current || state;
        if (!current) return;
        const sanitized = sanitizeRestoredState(parsed, current);
        if (!sanitized.ok) {
          notify(sanitized.error, 'error');
          return;
        }
        const nowIso = new Date().toISOString();
        setState((prev) => {
          if (!prev) return prev;
          const audit = appendAudit(
            prev,
            'owner',
            'استعادة نسخة احتياطية',
            `استعادة ${sanitized.state.products.length} صنف و ${sanitized.state.sales.length} فاتورة${
              sanitized.skippedCount > 0 ? ` (تجاهل ${sanitized.skippedCount} سجل تالف)` : ''
            }`
          );
          return {
            ...sanitized.state,
            // Always preserve current hardware deviceId so licensing stays bound to this machine
            deviceId: prev.deviceId,
            auditLogs: [audit, ...sanitized.state.auditLogs].slice(0, 200),
            updatedAt: nowIso,
          };
        });
        notify(
          sanitized.skippedCount > 0
            ? `تمت الاستعادة مع تجاهل ${sanitized.skippedCount} سجل تالف والحفاظ على معرّف الجهاز`
            : 'تمت استعادة النسخة الاحتياطية بنجاح مع الحفاظ على معرّف الجهاز',
          sanitized.skippedCount > 0 ? 'info' : 'success'
        );
      } catch {
        notify('تعذر قراءة ملف JSON', 'error');
      }
    };
    reader.onerror = () => {
      notify('تعذر قراءة ملف النسخة الاحتياطية', 'error');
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
    const nowIso = new Date().toISOString();
    setState((prev) => {
      if (!prev) return prev;
      const cleanAudit = appendAudit(
        prev,
        'owner',
        'تصفير البيانات التجريبية',
        'تم بدء متجر جديد وحذف بيانات التجربة محلياً'
      );
      return {
        ...prev,
        products: [],
        customers: [],
        sales: [],
        shifts: [],
        auditLogs: [cleanAudit],
        nextInvoiceNumber: 1,
        updatedAt: nowIso,
      };
    });
    setCart([]);
    setLastCompletedSale(null);
    setReceiptPreviewSale(null);
    notify(
      cloudUser
        ? 'تم تصفير البيانات المحلية (تبقى السجلات السحابية محفوظة في Firestore)'
        : 'تم تصفير البيانات التجريبية — يمكنك الآن إضافة أصنافك الحقيقية',
      'success'
    );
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
        .then((res) => {
          const verifiedPhysical =
            typeof res === 'object' && res !== null && Boolean(res.verifiedPhysical);
          if (verifiedPhysical) {
            notify('تمت طباعة الفاتورة بنجاح', 'success');
          } else {
            notify('تم إرسال الفاتورة إلى الطابعة — يرجى التأكد من خروج الورقة', 'info');
          }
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
            primaryDecimals={state.receiptSettings.primaryDecimals}
            secondaryCurrency={state.receiptSettings.secondaryCurrency}
            secondaryDecimals={state.receiptSettings.secondaryDecimals}
            exchangeRate={state.receiptSettings.exchangeRate}
            showDualCurrency={state.receiptSettings.showDualCurrency}
            lastScannedBarcode={lastScannedBarcode}
          />
        )}

        {activeTab === 'inventory' && (
          <InventoryTab
            role={role}
            products={state.products}
            customers={state.customers}
            currency={state.receiptSettings.currency}
            primaryDecimals={state.receiptSettings.primaryDecimals ?? 2}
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
            primaryDecimals={state.receiptSettings.primaryDecimals ?? 2}
            currentShiftCashSales={shiftWindow.cashSales}
            currentShiftInvoiceCount={shiftWindow.invoiceCount}
            onUnlockOwner={() => {
              setAccountModalMode('login');
              setAccountModalOpen(true);
            }}
            onOpenPasswordChange={() => {
              setAccountModalMode('password');
              setAccountModalOpen(true);
            }}
            onOpenShiftModal={() => setShiftModalOpen(true)}
            onPreviewSale={(sale) => setReceiptPreviewSale(sale)}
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
          existingProducts={state.products}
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
          primaryDecimals={state.receiptSettings.primaryDecimals ?? 2}
          onClose={() => setPaymentCustomer(null)}
          onConfirmPayment={handleConfirmDebtPayment}
        />
      )}

      {shiftModalOpen && (
        <ShiftHandoverModal
          cashSales={shiftWindow.cashSales}
          creditSales={shiftWindow.creditSales}
          currency={state.receiptSettings.currency}
          primaryDecimals={state.receiptSettings.primaryDecimals ?? 2}
          onClose={() => setShiftModalOpen(false)}
          onCloseShift={handleCloseShift}
        />
      )}

      {receiptPreviewSale && (
        <SaleReceiptModal
          sale={receiptPreviewSale}
          settings={state.receiptSettings}
          isOwner={role === 'owner'}
          onRefundSale={handleRefundSale}
          onClose={() => setReceiptPreviewSale(null)}
          onPrint={handlePrint}
        />
      )}
    </div>
  );
}
