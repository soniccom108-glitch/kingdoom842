import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import type { ReceiptSettings, SaleRecord } from '../types/pos';
import { formatDateTimeAr } from '../utils/posMath';
import { formatMoney, getSaleCurrencyDisplay } from '../utils/currency';

interface ReceiptPaperProps {
  settings: ReceiptSettings;
  sale?: SaleRecord | null;
  className?: string;
}

const SAMPLE_SALE: SaleRecord = {
  id: 'preview',
  invoiceNumber: 1005,
  createdAt: new Date().toISOString(),
  paymentMode: 'cash',
  items: [
    {
      productId: 'p-101',
      name: 'أرز بسمتي هندي 5 كجم',
      qty: 1,
      price: 12.5,
      cost: 9.0,
      lineTotal: 12.5,
      lineProfit: 3.5,
    },
    {
      productId: 'p-102',
      name: 'زيت زيتون بكر ممتاز 1 لتر',
      qty: 1,
      price: 11.0,
      cost: 7.8,
      lineTotal: 11.0,
      lineProfit: 3.2,
    },
    {
      productId: 'p-109',
      name: 'شاي أسود فاخر 100 كيس',
      qty: 2,
      price: 4.75,
      cost: 3.25,
      lineTotal: 9.5,
      lineProfit: 3.0,
    },
  ],
  subtotal: 33.0,
  discount: 1.0,
  total: 32.0,
  totalCost: 23.3,
  netProfit: 8.7,
  paidAmount: 40.0,
  changeAmount: 8.0,
  cashierRole: 'cashier',
};

function isSafeImageSrc(url: string): boolean {
  if (!url) return false;
  return (
    url.startsWith('data:image/png;base64,') ||
    url.startsWith('data:image/jpeg;base64,') ||
    url.startsWith('data:image/webp;base64,') ||
    url.startsWith('data:image/gif;base64,')
  );
}

export const ReceiptPaper: React.FC<ReceiptPaperProps> = ({ settings, sale, className = '' }) => {
  const isRealSale = Boolean(sale);
  const data = sale || SAMPLE_SALE;
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  // For real historical invoices, strictly preserve their saved currency & exchange rate snapshot.
  // For the preview sample (when no sale is passed), reflect live currency settings.
  const currencyInfo = isRealSale
    ? getSaleCurrencyDisplay(sale, settings)
    : getSaleCurrencyDisplay(
        settings.showDualCurrency && settings.secondaryCurrency && (settings.exchangeRate ?? 0) > 0
          ? {
              ...SAMPLE_SALE,
              currency: settings.currency,
              primaryDecimals: settings.primaryDecimals,
              secondaryCurrency: settings.secondaryCurrency,
              secondaryDecimals: settings.secondaryDecimals,
              exchangeRate: settings.exchangeRate,
            }
          : {
              ...SAMPLE_SALE,
              currency: settings.currency,
              primaryDecimals: settings.primaryDecimals,
            },
        settings
      );

  useEffect(() => {
    if (!settings.showQr) {
      setQrDataUrl('');
      return;
    }
    const parts = [
      `SHOP:${settings.shopName}`,
      `TAX:${settings.taxNumber || 'N/A'}`,
      `INV:#${data.invoiceNumber}`,
      `DATE:${data.createdAt}`,
      `TOTAL:${formatMoney(data.total, currencyInfo.currency, currencyInfo.primaryDecimals)}`,
    ];
    if (data.status === 'refunded') {
      parts.push('STATUS:REFUNDED');
    }
    if (currencyInfo.hasSecondary && currencyInfo.exchangeRate) {
      parts.push(`RATE:${currencyInfo.exchangeRate}`);
      parts.push(
        `TOTAL2:${formatMoney(
          currencyInfo.secondaryTotal,
          currencyInfo.secondaryCurrency,
          currencyInfo.secondaryDecimals
        )}`
      );
    }

    let cancelled = false;
    QRCode.toDataURL(parts.join('|'), {
      margin: 1,
      width: settings.template === '58mm' ? 110 : 140,
      color: { dark: '#000000', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });

    return () => {
      cancelled = true;
    };
  }, [
    settings.showQr,
    settings.shopName,
    settings.taxNumber,
    settings.template,
    data.invoiceNumber,
    data.createdAt,
    data.total,
    data.status,
    currencyInfo.currency,
    currencyInfo.primaryDecimals,
    currencyInfo.hasSecondary,
    currencyInfo.exchangeRate,
    currencyInfo.secondaryCurrency,
    currencyInfo.secondaryDecimals,
    currencyInfo.secondaryTotal,
  ]);

  const widthClass =
    settings.template === '58mm'
      ? 'max-w-[240px] receipt-paper-58mm text-[11px] p-3'
      : settings.template === 'a4'
      ? 'max-w-[680px] receipt-paper-a4 text-[13px] p-8'
      : 'max-w-[330px] receipt-paper-80mm text-[12px] p-5';

  const safeLogo = isSafeImageSrc(settings.logoImageDataUrl);
  const pDec = currencyInfo.primaryDecimals;

  return (
    <div
      dir="rtl"
      className={`mx-auto w-full bg-white text-slate-900 rounded-xl border border-slate-200 shadow-lg font-normal ${widthClass} ${className}`}
    >
      {/* Header */}
      <div
        className={
          settings.template === 'a4'
            ? 'flex items-start justify-between border-b-2 border-slate-900 pb-4 mb-5'
            : 'text-center border-b border-dashed border-slate-400 pb-3 mb-3'
        }
      >
        <div className={settings.template === 'a4' ? 'flex items-center gap-4' : ''}>
          {settings.logoMode === 'image' && safeLogo ? (
            <img
              src={settings.logoImageDataUrl}
              alt={settings.shopName}
              className={
                settings.template === 'a4'
                  ? 'h-16 w-16 object-contain rounded-lg border border-slate-200'
                  : 'h-12 w-auto max-w-[140px] object-contain mx-auto mb-2'
              }
            />
          ) : (
            <div
              className={
                settings.template === 'a4'
                  ? 'px-3 py-2 rounded-lg bg-slate-900 text-amber-400 font-extrabold text-lg tracking-wide'
                  : 'inline-block px-3 py-1 rounded-md bg-slate-900 text-amber-400 font-extrabold text-sm mb-2'
              }
            >
              {settings.logoText || 'مملكة الغذاء'}
            </div>
          )}
          <div>
            <h3
              className={
                settings.template === 'a4'
                  ? 'text-xl font-extrabold text-slate-900'
                  : 'text-base font-extrabold text-slate-900'
              }
            >
              {settings.shopName || 'مملكة الغذاء'}
            </h3>
            {settings.address && <p className="text-slate-600 text-[0.9em] mt-0.5">{settings.address}</p>}
            {settings.phone && (
              <p className="text-slate-600 text-[0.9em] tabular-nums" dir="ltr">
                {settings.phone}
              </p>
            )}
          </div>
        </div>

        <div
          className={
            settings.template === 'a4'
              ? 'text-left space-y-1 text-xs'
              : 'mt-2 pt-2 border-t border-dashed border-slate-300 flex flex-wrap justify-between gap-1 text-[0.88em] text-slate-700'
          }
        >
          <div className="font-bold">
            فاتورة <span dir="ltr" className="tabular-nums">#{data.invoiceNumber}</span>
          </div>
          <div>{formatDateTimeAr(data.createdAt)}</div>
          <div>الدفع: {data.paymentMode === 'cash' ? 'نقدي' : 'آجل (دين)'}</div>
          {settings.taxNumber && (
            <div className="w-full text-slate-500 text-[0.85em]">
              الرقم الضريبي: <span className="tabular-nums">{settings.taxNumber}</span>
            </div>
          )}
          {data.customerName && (
            <div className="w-full font-bold text-slate-800">العميل: {data.customerName}</div>
          )}
        </div>
      </div>

      {data.status === 'refunded' && (
        <div className="mb-3 rounded-lg border-2 border-red-600 bg-red-50 px-2.5 py-2 text-center text-red-700">
          <div className="font-extrabold text-[1.05em]">فاتورة مسترجعة / REFUNDED</div>
          {data.refundReason && (
            <div className="text-[0.85em] font-semibold mt-0.5 break-words">
              السبب: {data.refundReason}
            </div>
          )}
        </div>
      )}

      {/* Line Items */}
      <table className="w-full border-collapse mb-3">
        <thead>
          <tr className="border-b border-slate-300 text-slate-700 text-[0.9em]">
            <th className="py-1.5 text-right font-bold">الصنف</th>
            <th className="py-1.5 text-center font-bold w-12">الكمية</th>
            <th className="py-1.5 text-left font-bold w-16">السعر</th>
            <th className="py-1.5 text-left font-bold w-18">الإجمالي</th>
          </tr>
        </thead>
        <tbody>
          {data.items.map((item, idx) => (
            <tr key={`${item.productId}-${idx}`} className="border-b border-dotted border-slate-200">
              <td className="py-1.5 font-semibold text-slate-900 break-words">{item.name}</td>
              <td className="py-1.5 text-center tabular-nums">{item.qty}</td>
              <td className="py-1.5 text-left tabular-nums">{item.price.toFixed(pDec)}</td>
              <td className="py-1.5 text-left font-bold tabular-nums">{item.lineTotal.toFixed(pDec)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Totals */}
      <div className="border-t border-dashed border-slate-400 pt-2 space-y-1 text-[0.95em]">
        <div className="flex justify-between">
          <span className="text-slate-600">المجموع الفرعي</span>
          <span className="tabular-nums font-semibold" dir="ltr">
            {formatMoney(data.subtotal, currencyInfo.currency, pDec)}
          </span>
        </div>
        {data.discount > 0 && (
          <div className="flex justify-between text-emerald-700">
            <span>الخصم</span>
            <span className="tabular-nums font-semibold" dir="ltr">
              -{formatMoney(data.discount, currencyInfo.currency, pDec)}
            </span>
          </div>
        )}
        <div className="flex justify-between text-[1.15em] font-extrabold border-t border-slate-300 pt-1.5 mt-1.5">
          <span>الإجمالي النهائي</span>
          <span className="tabular-nums" dir="ltr">
            {formatMoney(data.total, currencyInfo.currency, pDec)}
          </span>
        </div>

        {currencyInfo.hasSecondary && currencyInfo.exchangeRate && (
          <div className="rounded-md bg-slate-50 border border-slate-200 px-2 py-1.5 space-y-0.5 text-[0.9em]">
            <div className="flex justify-between font-bold text-slate-800">
              <span>المعادل ({currencyInfo.secondaryCurrency})</span>
              <span className="tabular-nums" dir="ltr">
                {formatMoney(
                  currencyInfo.secondaryTotal,
                  currencyInfo.secondaryCurrency,
                  currencyInfo.secondaryDecimals
                )}
              </span>
            </div>
            <div className="flex justify-between text-[0.82em] text-slate-500">
              <span>سعر الصرف المثبت</span>
              <span className="tabular-nums" dir="ltr">
                1 {currencyInfo.currency} = {currencyInfo.exchangeRate} {currencyInfo.secondaryCurrency}
              </span>
            </div>
          </div>
        )}

        {data.paymentMode === 'cash' && (
          <>
            <div className="flex justify-between text-slate-600">
              <span>المدفوع</span>
              <span className="tabular-nums" dir="ltr">
                {formatMoney(data.paidAmount, currencyInfo.currency, pDec)}
              </span>
            </div>
            <div className="flex justify-between text-slate-800 font-bold">
              <span>الباقي للعميل</span>
              <span className="tabular-nums" dir="ltr">
                {formatMoney(data.changeAmount, currencyInfo.currency, pDec)}
              </span>
            </div>
          </>
        )}
      </div>

      {/* QR Code */}
      {settings.showQr && qrDataUrl && (
        <div className="mt-4 pt-3 border-t border-dashed border-slate-300 text-center">
          <img
            src={qrDataUrl}
            alt="رمز الاستجابة السريعة للفاتورة"
            className="mx-auto rounded-sm border border-slate-200 p-1 bg-white"
            style={{
              width: settings.template === '58mm' ? 88 : 112,
              height: settings.template === '58mm' ? 88 : 112,
            }}
          />
          <p className="text-[10px] text-slate-500 mt-1">امسح الرمز للتحقق من الفاتورة الإلكترونية</p>
        </div>
      )}

      {/* Footer */}
      {settings.footerNote && (
        <div className="mt-3 pt-2 border-t border-dashed border-slate-300 text-center text-[0.88em] text-slate-600 leading-relaxed">
          {settings.footerNote}
        </div>
      )}
    </div>
  );
};
