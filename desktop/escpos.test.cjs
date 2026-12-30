const assert = require('node:assert/strict');
const test = require('node:test');
const {
  CMD,
  buildQrBuffer,
  buildReceiptBuffer,
  encodeWindows1256,
  isValidPrinterHost,
  shapeArabicText,
  toVisualRtlLine,
} = require('./escpos.cjs');

test('isValidPrinterHost validates IPv4 octets, blocks unsafe addresses, and accepts hostnames', () => {
  assert.equal(isValidPrinterHost('192.168.1.50'), true);
  assert.equal(isValidPrinterHost('10.0.0.15'), true);
  assert.equal(isValidPrinterHost('printer.local'), true);
  assert.equal(isValidPrinterHost('999.168.1.1'), false);
  assert.equal(isValidPrinterHost('0.0.0.0'), false);
  assert.equal(isValidPrinterHost('169.254.169.254'), false);
  assert.equal(isValidPrinterHost('192.168.1'), false);
  assert.equal(isValidPrinterHost(''), false);
  assert.equal(isValidPrinterHost('bad host!'), false);
});

test('shapeArabicText produces Presentation Forms-B glyphs and Lam-Alef ligatures', () => {
  const shapedLamAlef = shapeArabicText('لا');
  assert.equal(shapedLamAlef.codePointAt(0), 0xfefb);

  const shapedWord = shapeArabicText('مرحبا');
  assert.ok(shapedWord.length === 5);
  // First letter م in initial form (0xFEE3)
  assert.equal(shapedWord.codePointAt(0), 0xfee3);
});

test('toVisualRtlLine reverses Arabic runs while keeping LTR numbers and codes readable', () => {
  const visual = toVisualRtlLine('فاتورة #1001');
  assert.ok(visual.includes('#1001'));
  assert.ok(!visual.includes('1001#'));
});

test('encodeWindows1256 maps Arabic bytes cleanly and converts Arabic-Indic digits to ASCII', () => {
  const buf = encodeWindows1256('فاتورة ١٢٣');
  assert.ok(Buffer.isBuffer(buf));
  assert.ok(buf.includes(Buffer.from('123', 'ascii')));
  // Should emit single-byte Windows-1256 Arabic letters (>= 0xC1)
  assert.ok(buf.some((b) => b >= 0xc1 && b <= 0xed));
});

test('buildQrBuffer emits ESC/POS Model 2 QR sequence GS ( k', () => {
  const qr = buildQrBuffer('INV:1001|TOTAL:25.00', 5);
  assert.ok(qr.length > 20);
  // Contains GS ( k header bytes [0x1d, 0x28, 0x6b]
  assert.equal(qr[0], 0x1d);
  assert.equal(qr[1], 0x28);
  assert.equal(qr[2], 0x6b);
  assert.ok(qr.includes(Buffer.from('INV:1001|TOTAL:25.00', 'utf8')));
});

test('buildReceiptBuffer emits WPC1256 init, dual-currency lines, QR, drawer kick, and cut', () => {
  const buf = buildReceiptBuffer({
    sale: {
      invoiceNumber: 1055,
      createdAt: '2026-12-01T12:00:00Z',
      paymentMode: 'cash',
      items: [{ name: 'حليب كامل الدسم', qty: 2, price: 2.5, lineTotal: 5 }],
      subtotal: 5,
      discount: 0,
      total: 5,
      paidAmount: 10,
      changeAmount: 5,
      currency: 'USD',
      primaryDecimals: 2,
      secondaryCurrency: 'SYP',
      secondaryDecimals: 0,
      exchangeRate: 15000,
      secondaryTotal: 75000,
    },
    settings: {
      template: '80mm',
      shopName: 'مملكة الغذاء',
      logoText: 'مملكة الغذاء',
      phone: '0500000000',
      address: 'دمشق',
      showQr: true,
      currency: 'USD',
      primaryDecimals: 2,
    },
    autoCut: true,
    openDrawer: true,
  });

  assert.ok(buf.includes(CMD.INIT));
  assert.ok(buf.includes(CMD.CODEPAGE_WPC1256));
  assert.ok(buf.includes(CMD.OPEN_DRAWER));
  assert.ok(buf.includes(CMD.CUT_PARTIAL));
  assert.ok(buf.includes(Buffer.from('75000', 'ascii')));
  assert.ok(buf.includes(Buffer.from('RATE:15000', 'ascii')));
});

test('buildReceiptBuffer marks refunded sales, skips cash drawer kick, and handles malformed createdAt', () => {
  const buf = buildReceiptBuffer({
    sale: {
      invoiceNumber: 2042,
      createdAt: 'not-a-valid-date',
      paymentMode: 'cash',
      status: 'refunded',
      refundReason: 'منتج تالف',
      items: [{ name: 'سكر ناعم 1 كجم', qty: 1, price: 5, lineTotal: 5 }],
      subtotal: 5,
      discount: 0,
      total: 5,
      paidAmount: 5,
      changeAmount: 0,
      currency: 'USD',
      primaryDecimals: 2,
    },
    settings: {
      template: '58mm',
      shopName: 'مملكة الغذاء',
      showQr: true,
      currency: 'USD',
      primaryDecimals: 2,
    },
    autoCut: true,
    openDrawer: true,
  });

  assert.equal(buf.includes(CMD.OPEN_DRAWER), false, 'Refunded reprint must not open cash drawer');
  assert.ok(buf.includes(Buffer.from('STATUS:REFUNDED', 'ascii')));
  assert.ok(buf.includes(Buffer.from('REFUNDED', 'ascii')));
  assert.equal(buf.includes(Buffer.from('Invalid Date', 'ascii')), false);
});

