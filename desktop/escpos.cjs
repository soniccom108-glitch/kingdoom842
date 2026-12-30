const net = require('net');

// Standard ESC/POS control byte sequences
const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

const CMD = {
  INIT: Buffer.from([ESC, 0x40]),
  CODEPAGE_WPC1256: Buffer.from([ESC, 0x74, 22]), // Windows-1256 Arabic code page on standard ESC/POS printers
  ALIGN_LEFT: Buffer.from([ESC, 0x61, 0x00]),
  ALIGN_CENTER: Buffer.from([ESC, 0x61, 0x01]),
  ALIGN_RIGHT: Buffer.from([ESC, 0x61, 0x02]),
  BOLD_ON: Buffer.from([ESC, 0x45, 0x01]),
  BOLD_OFF: Buffer.from([ESC, 0x45, 0x00]),
  DOUBLE_SIZE_ON: Buffer.from([GS, 0x21, 0x11]),
  NORMAL_SIZE: Buffer.from([GS, 0x21, 0x00]),
  FEED_3: Buffer.from([ESC, 0x64, 0x03]),
  CUT_PARTIAL: Buffer.from([GS, 0x56, 0x42, 0x00]),
  OPEN_DRAWER: Buffer.from([ESC, 0x70, 0x00, 0x19, 0xfa]),
};

/**
 * Arabic Presentation Forms-B contextual shaping table:
 * [isolated, final, initial, medial]
 */
const ARABIC_FORMS = {
  0x0621: [0xfe80, 0xfe80, 0xfe80, 0xfe80], // ء
  0x0622: [0xfe81, 0xfe82, 0xfe81, 0xfe82], // آ
  0x0623: [0xfe83, 0xfe84, 0xfe83, 0xfe84], // أ
  0x0624: [0xfe85, 0xfe86, 0xfe85, 0xfe86], // ؤ
  0x0625: [0xfe87, 0xfe88, 0xfe87, 0xfe88], // إ
  0x0626: [0xfe89, 0xfe8a, 0xfe8b, 0xfe8c], // ئ
  0x0627: [0xfe8d, 0xfe8e, 0xfe8d, 0xfe8e], // ا
  0x0628: [0xfe8f, 0xfe90, 0xfe91, 0xfe92], // ب
  0x0629: [0xfe93, 0xfe94, 0xfe93, 0xfe94], // ة
  0x062a: [0xfe95, 0xfe96, 0xfe97, 0xfe98], // ت
  0x062b: [0xfe99, 0xfe9a, 0xfe9b, 0xfe9c], // ث
  0x062c: [0xfe9d, 0xfe9e, 0xfe9f, 0xfea0], // ج
  0x062d: [0xfea1, 0xfea2, 0xfea3, 0xfea4], // ح
  0x062e: [0xfea5, 0xfea6, 0xfea7, 0xfea8], // خ
  0x062f: [0xfea9, 0xfeaa, 0xfea9, 0xfeaa], // د
  0x0630: [0xfeab, 0xfeac, 0xfeab, 0xfeac], // ذ
  0x0631: [0xfead, 0xfeae, 0xfead, 0xfeae], // ر
  0x0632: [0xfeaf, 0xfeb0, 0xfeaf, 0xfeb0], // ز
  0x0633: [0xfeb1, 0xfeb2, 0xfeb3, 0xfeb4], // س
  0x0634: [0xfeb5, 0xfeb6, 0xfeb7, 0xfeb8], // ش
  0x0635: [0xfeb9, 0xfeba, 0xfebb, 0xfebc], // ص
  0x0636: [0xfebd, 0xfebe, 0xfebf, 0xfec0], // ض
  0x0637: [0xfec1, 0xfec2, 0xfec3, 0xfec4], // ط
  0x0638: [0xfec5, 0xfec6, 0xfec7, 0xfec8], // ظ
  0x0639: [0xfec9, 0xfeca, 0xfecb, 0xfecc], // ع
  0x063a: [0xfecd, 0xfece, 0xfecf, 0xfed0], // غ
  0x0641: [0xfed1, 0xfed2, 0xfed3, 0xfed4], // ف
  0x0642: [0xfed5, 0xfed6, 0xfed7, 0xfed8], // ق
  0x0643: [0xfed9, 0xfeda, 0xfedb, 0xfedc], // ك
  0x0644: [0xfedd, 0xfede, 0xfedf, 0xfee0], // ل
  0x0645: [0xfee1, 0xfee2, 0xfee3, 0xfee4], // م
  0x0646: [0xfee5, 0xfee6, 0xfee7, 0xfee8], // ن
  0x0647: [0xfee9, 0xfeea, 0xfeeb, 0xfeec], // ه
  0x0648: [0xfeed, 0xfeee, 0xfeed, 0xfeee], // و
  0x0649: [0xfeef, 0xfef0, 0xfeef, 0xfef0], // ى
  0x064a: [0xfef1, 0xfef2, 0xfef3, 0xfef4], // ي
};

// Letters that do NOT connect to the following character (right-joining only)
const RIGHT_JOIN_ONLY = new Set([
  0x0621, 0x0622, 0x0623, 0x0624, 0x0625, 0x0627, 0x0629, 0x062f,
  0x0630, 0x0631, 0x0632, 0x0648, 0x0649,
]);

// Lam-Alef ligatures: [isolated, final]
const LAM_ALEF = {
  0x0622: [0xfef5, 0xfef6],
  0x0623: [0xfef7, 0xfef8],
  0x0625: [0xfef9, 0xfefa],
  0x0627: [0xfefb, 0xfefc],
};

// Base Arabic & punctuation mapping to Windows-1256 single-byte values
const WIN1256_MAP = {
  0x060c: 0xa1, // ،
  0x061b: 0xba, // ؛
  0x061f: 0xbf, // ؟
  0x0621: 0xc1, // ء
  0x0622: 0xc2, // آ
  0x0623: 0xc3, // أ
  0x0624: 0xc4, // ؤ
  0x0625: 0xc5, // إ
  0x0626: 0xc6, // ئ
  0x0627: 0xc7, // ا
  0x0628: 0xc8, // ب
  0x0629: 0xc9, // ة
  0x062a: 0xca, // ت
  0x062b: 0xcb, // ث
  0x062c: 0xcc, // ج
  0x062d: 0xcd, // ح
  0x062e: 0xce, // خ
  0x062f: 0xcf, // د
  0x0630: 0xd0, // ذ
  0x0631: 0xd1, // ر
  0x0632: 0xd2, // ز
  0x0633: 0xd3, // س
  0x0634: 0xd4, // ش
  0x0635: 0xd5, // ص
  0x0636: 0xd6, // ض
  0x0637: 0xd8, // ط
  0x0638: 0xd9, // ظ
  0x0639: 0xda, // ع
  0x063a: 0xdb, // غ
  0x0640: 0xdc, // ـ tatweel
  0x0641: 0xdd, // ف
  0x0642: 0xde, // ق
  0x0643: 0xdf, // ك
  0x0644: 0xe1, // ل
  0x0645: 0xe3, // م
  0x0646: 0xe4, // ن
  0x0647: 0xe5, // ه
  0x0648: 0xe6, // و
  0x0649: 0xec, // ى
  0x064a: 0xed, // ي
  0x064b: 0xf0,
  0x064c: 0xf1,
  0x064d: 0xf2,
  0x064e: 0xf3,
  0x064f: 0xf5,
  0x0650: 0xf6,
  0x0651: 0xf8,
  0x0652: 0xfa,
  0x0660: 0x30, // Arabic-Indic digits mapped to crisp ASCII digits
  0x0661: 0x31,
  0x0662: 0x32,
  0x0663: 0x33,
  0x0664: 0x34,
  0x0665: 0x35,
  0x0666: 0x36,
  0x0667: 0x37,
  0x0668: 0x38,
  0x0669: 0x39,
  0x2022: 0x95, // •
};

// Reverse Arabic Presentation Forms-B back to base Arabic codepoints for Windows-1256 byte printers
const PRESENTATION_TO_BASE = {};
for (const [baseStr, forms] of Object.entries(ARABIC_FORMS)) {
  const base = Number(baseStr);
  for (const form of forms) {
    PRESENTATION_TO_BASE[form] = base;
  }
}

function sanitizeLine(text) {
  return String(text ?? '').replace(/[\r\n\x00-\x1f]/g, ' ').trim();
}

function hasArabic(text) {
  return /[\u0600-\u06FF\uFE70-\uFEFC]/.test(String(text ?? ''));
}

function isArabicJoinable(code) {
  return Boolean(ARABIC_FORMS[code]);
}

function canJoinNext(code) {
  return isArabicJoinable(code) && !RIGHT_JOIN_ONLY.has(code);
}

/**
 * Applies Arabic contextual letter shaping (initial/medial/final/isolated + Lam-Alef ligatures).
 * Useful for Unicode-aware renderers and test verification.
 */
function shapeArabicText(input) {
  const chars = Array.from(sanitizeLine(input));
  const codes = chars.map((c) => c.codePointAt(0));
  const out = [];

  for (let i = 0; i < codes.length; i++) {
    const cur = codes[i];
    if (!ARABIC_FORMS[cur]) {
      out.push(chars[i]);
      continue;
    }

    const prev = i > 0 ? codes[i - 1] : null;
    const next = i + 1 < codes.length ? codes[i + 1] : null;
    const prevJoins = prev !== null && canJoinNext(prev);

    if (cur === 0x0644 && next !== null && LAM_ALEF[next]) {
      const lig = LAM_ALEF[next][prevJoins ? 1 : 0];
      out.push(String.fromCodePoint(lig));
      i++;
      continue;
    }

    const nextJoins = next !== null && isArabicJoinable(next) && canJoinNext(cur);
    const formIdx = prevJoins ? (nextJoins ? 3 : 1) : (nextJoins ? 2 : 0);
    out.push(String.fromCodePoint(ARABIC_FORMS[cur][formIdx]));
  }
  return out.join('');
}

/**
 * Converts a logical Arabic/mixed line into visual RTL character order while keeping
 * embedded LTR runs (digits, barcodes, amounts, English words) readable left-to-right.
 */
function normalizeArabicIndicDigits(text) {
  return String(text ?? '').replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

function toVisualRtlLine(input) {
  const line = normalizeArabicIndicDigits(sanitizeLine(input));
  if (!hasArabic(line)) return line;

  // Tokenize into Arabic/RTL segments vs LTR segments (numbers, Latin words, currency codes)
  const tokens = line.match(/[\u0600-\u06FF\uFE70-\uFEFC]+|[A-Za-z0-9#$.:%+\-\/]+|\s+|./gu) || [];
  const rtlTokens = tokens.reverse().map((tok) => {
    if (/^[\u0600-\u06FF\uFE70-\uFEFC]+$/u.test(tok)) {
      return Array.from(tok).reverse().join('');
    }
    if (tok === '(') return ')';
    if (tok === ')') return '(';
    return tok;
  });
  return rtlTokens.join('');
}

/**
 * Encodes a string into Windows-1256 single-byte buffer for standard Arabic ESC/POS printers.
 * Unmappable characters degrade cleanly to '?' instead of crashing or emitting corrupt UTF-8.
 */
function encodeWindows1256(text) {
  const visual = hasArabic(text) ? toVisualRtlLine(text) : sanitizeLine(text);
  const bytes = [];
  for (const ch of Array.from(visual)) {
    const code = ch.codePointAt(0);
    if (code >= 0x20 && code <= 0x7e) {
      bytes.push(code);
    } else if (WIN1256_MAP[code] !== undefined) {
      bytes.push(WIN1256_MAP[code]);
    } else if (PRESENTATION_TO_BASE[code] !== undefined && WIN1256_MAP[PRESENTATION_TO_BASE[code]] !== undefined) {
      bytes.push(WIN1256_MAP[PRESENTATION_TO_BASE[code]]);
    } else if (code === 0xfefb || code === 0xfefc) {
      bytes.push(WIN1256_MAP[0x0627], WIN1256_MAP[0x0644]);
    } else if (code >= 0x064b && code <= 0x0655) {
      // Skip optional diacritics unsupported by narrow thermal fonts
    } else {
      bytes.push(0x3f); // '?'
    }
  }
  return Buffer.from(bytes);
}

function encodeLine(text, useArabicCodepage) {
  if (useArabicCodepage) {
    return Buffer.concat([encodeWindows1256(text), Buffer.from([LF])]);
  }
  return Buffer.from(`${sanitizeLine(text)}\n`, 'utf8');
}

function padPair(left, right, width) {
  const l = sanitizeLine(left);
  const r = sanitizeLine(right);
  const spaces = Math.max(1, width - Array.from(l).length - Array.from(r).length);
  return `${l}${' '.repeat(spaces)}${r}`;
}

function formatAmount(value, currency, decimals = 2) {
  const d = Number.isInteger(decimals) ? Math.max(0, Math.min(4, decimals)) : 2;
  const num = Number.isFinite(Number(value)) ? Number(value) : 0;
  return `${num.toFixed(d)} ${sanitizeLine(currency || '')}`.trim();
}

function isValidPrinterHost(host) {
  if (typeof host !== 'string') return false;
  const trimmed = host.trim();
  if (!trimmed || trimmed.length > 253) return false;

  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(trimmed);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number);
    if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
    // Block unspecified 0.0.0.0 and link-local cloud metadata 169.254.169.254
    if (octets[0] === 0 && octets[1] === 0 && octets[2] === 0 && octets[3] === 0) return false;
    if (trimmed === '169.254.169.254') return false;
    return true;
  }

  // Reject all-numeric / dotted-numeric malformed IP strings
  if (/^[\d.]+$/.test(trimmed)) return false;

  const hostname = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
  return hostname.test(trimmed);
}

/**
 * Generates native ESC/POS Model 2 QR Code commands (GS ( k).
 */
function buildQrBuffer(data, moduleSize = 5) {
  const payload = Buffer.from(String(data || '').slice(0, 400), 'utf8');
  if (payload.length === 0) return Buffer.alloc(0);

  const clampedSize = Math.max(3, Math.min(8, Math.floor(moduleSize)));
  const storeLen = payload.length + 3;
  const pL = storeLen & 0xff;
  const pH = (storeLen >> 8) & 0xff;

  return Buffer.concat([
    // Select QR model 2
    Buffer.from([GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00]),
    // Set module size
    Buffer.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, clampedSize]),
    // Set error correction level M (49)
    Buffer.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31]),
    // Store QR data
    Buffer.from([GS, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30]),
    payload,
    // Print QR symbol
    Buffer.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30]),
    Buffer.from([LF]),
  ]);
}

/**
 * Generates an ESC/POS command buffer for 80mm (48 cols) or 58mm (32 cols) thermal printers.
 * Supports Arabic Windows-1256 RTL rendering, configurable dual currency, and native QR codes.
 */
function buildReceiptBuffer({ sale, settings, autoCut = true, openDrawer = false }) {
  const is58 = settings && settings.template === '58mm';
  const width = is58 ? 32 : 48;
  const divider = '-'.repeat(width);

  const primaryCurrency = (sale && sale.currency) || (settings && settings.currency) || '';
  const primaryDecimals =
    sale && Number.isInteger(sale.primaryDecimals)
      ? sale.primaryDecimals
      : settings && Number.isInteger(settings.primaryDecimals)
        ? settings.primaryDecimals
        : 2;

  const secondaryCurrency = (sale && sale.secondaryCurrency) || '';
  const secondaryRate = sale && Number.isFinite(Number(sale.exchangeRate)) ? Number(sale.exchangeRate) : 0;
  const secondaryDecimals =
    sale && Number.isInteger(sale.secondaryDecimals) ? sale.secondaryDecimals : 2;
  const hasSecondary = Boolean(secondaryCurrency && secondaryRate > 0);

  const useArabicCodepage = !(settings && settings.printer && settings.printer.arabicCodepage === 'utf8');
  const codepageInit = useArabicCodepage ? CMD.CODEPAGE_WPC1256 : Buffer.alloc(0);

  const chunks = [CMD.INIT, codepageInit];

  const isRefunded = Boolean(sale && sale.status === 'refunded');
  if (openDrawer && (!sale || (sale.paymentMode === 'cash' && !isRefunded))) {
    chunks.push(CMD.OPEN_DRAWER);
  }

  chunks.push(CMD.ALIGN_CENTER, CMD.BOLD_ON, CMD.DOUBLE_SIZE_ON);
  chunks.push(encodeLine((settings && settings.logoText) || 'مملكة الغذاء', useArabicCodepage));
  chunks.push(CMD.NORMAL_SIZE, CMD.BOLD_OFF);

  if (settings && settings.shopName) {
    chunks.push(encodeLine(settings.shopName, useArabicCodepage));
  }
  if (settings && settings.phone) {
    chunks.push(encodeLine(`هاتف: ${settings.phone}`, useArabicCodepage));
  }
  if (settings && settings.address) {
    chunks.push(encodeLine(settings.address, useArabicCodepage));
  }
  if (settings && settings.taxNumber) {
    chunks.push(encodeLine(`الرقم الضريبي: ${settings.taxNumber}`, useArabicCodepage));
  }

  chunks.push(encodeLine(divider, false));
  chunks.push(CMD.ALIGN_RIGHT);

  if (sale) {
    if (isRefunded) {
      chunks.push(CMD.ALIGN_CENTER, CMD.BOLD_ON);
      chunks.push(encodeLine('*** فاتورة مسترجعة / REFUNDED ***', useArabicCodepage));
      chunks.push(CMD.BOLD_OFF);
      if (sale.refundReason) {
        chunks.push(encodeLine(`السبب: ${sanitizeLine(sale.refundReason).slice(0, width)}`, useArabicCodepage));
      }
      chunks.push(encodeLine(divider, false));
      chunks.push(CMD.ALIGN_RIGHT);
    }
    const modeLabel = sale.paymentMode === 'cash' ? 'نقدي' : 'آجل';
    chunks.push(encodeLine(padPair(modeLabel, `فاتورة #${sale.invoiceNumber}`, width), useArabicCodepage));
    const parsedDate = new Date(sale.createdAt);
    const dateLabel = Number.isNaN(parsedDate.getTime())
      ? sanitizeLine(String(sale.createdAt || ''))
      : parsedDate.toLocaleString('en-GB');
    chunks.push(encodeLine(dateLabel, false));
    if (sale.customerName) {
      chunks.push(encodeLine(`العميل: ${sale.customerName}`, useArabicCodepage));
    }
    chunks.push(encodeLine(divider, false));

    const items = Array.isArray(sale.items) ? sale.items : [];
    for (const item of items) {
      const name = sanitizeLine(item.name).slice(0, width);
      chunks.push(encodeLine(name, useArabicCodepage));
      const qtyPrice = `  ${item.qty} x ${Number(item.price).toFixed(primaryDecimals)}`;
      const lineTotal = formatAmount(item.lineTotal, primaryCurrency, primaryDecimals);
      chunks.push(encodeLine(padPair(lineTotal, qtyPrice, width), useArabicCodepage));
    }

    chunks.push(encodeLine(divider, false));
    chunks.push(
      encodeLine(
        padPair(formatAmount(sale.subtotal, primaryCurrency, primaryDecimals), 'المجموع الفرعي', width),
        useArabicCodepage
      )
    );
    if (Number(sale.discount) > 0) {
      chunks.push(
        encodeLine(
          padPair(`-${formatAmount(sale.discount, primaryCurrency, primaryDecimals)}`, 'الخصم', width),
          useArabicCodepage
        )
      );
    }

    chunks.push(CMD.BOLD_ON);
    chunks.push(
      encodeLine(
        padPair(formatAmount(sale.total, primaryCurrency, primaryDecimals), 'الإجمالي', width),
        useArabicCodepage
      )
    );
    chunks.push(CMD.BOLD_OFF);

    if (hasSecondary) {
      const secTotal =
        typeof sale.secondaryTotal === 'number'
          ? sale.secondaryTotal
          : Number(sale.total) * secondaryRate;
      chunks.push(
        encodeLine(
          padPair(formatAmount(secTotal, secondaryCurrency, secondaryDecimals), 'المعادل', width),
          useArabicCodepage
        )
      );
      chunks.push(
        encodeLine(`1 ${primaryCurrency} = ${secondaryRate} ${secondaryCurrency}`, useArabicCodepage)
      );
    }

    if (sale.paymentMode === 'cash') {
      chunks.push(
        encodeLine(
          padPair(formatAmount(sale.paidAmount, primaryCurrency, primaryDecimals), 'المدفوع', width),
          useArabicCodepage
        )
      );
      chunks.push(
        encodeLine(
          padPair(formatAmount(sale.changeAmount, primaryCurrency, primaryDecimals), 'الباقي', width),
          useArabicCodepage
        )
      );
    }

    if (settings && settings.showQr) {
      const qrParts = [
        `SHOP:${sanitizeLine(settings.shopName || '')}`,
        `INV:${sale.invoiceNumber}`,
        `TOTAL:${Number(sale.total).toFixed(primaryDecimals)} ${sanitizeLine(primaryCurrency)}`,
      ];
      if (isRefunded) {
        qrParts.push('STATUS:REFUNDED');
      }
      if (hasSecondary) {
        const secTotal =
          typeof sale.secondaryTotal === 'number'
            ? sale.secondaryTotal
            : Number(sale.total) * secondaryRate;
        qrParts.push(`RATE:${secondaryRate}`);
        qrParts.push(`TOTAL2:${Number(secTotal).toFixed(secondaryDecimals)} ${sanitizeLine(secondaryCurrency)}`);
      }
      qrParts.push(`DATE:${sale.createdAt}`);
      chunks.push(CMD.ALIGN_CENTER);
      chunks.push(buildQrBuffer(qrParts.join('|'), is58 ? 4 : 5));
    }
  } else {
    chunks.push(CMD.ALIGN_CENTER, encodeLine('اختبار الطباعة الحرارية العربية ناجح', useArabicCodepage));
    chunks.push(encodeLine('*** ESC/POS TEST PRINT OK ***', false));
    chunks.push(buildQrBuffer('KINGDOM-POS-TEST-OK', is58 ? 4 : 5));
  }

  chunks.push(encodeLine(divider, false));
  chunks.push(CMD.ALIGN_CENTER);
  chunks.push(encodeLine((settings && settings.footerNote) || 'شكراً لتسوقكم معنا', useArabicCodepage));
  chunks.push(Buffer.from([LF]), CMD.FEED_3);

  if (autoCut) {
    chunks.push(CMD.CUT_PARTIAL);
  }

  return Buffer.concat(chunks);
}

function buildDrawerKickBuffer() {
  return Buffer.concat([CMD.INIT, CMD.OPEN_DRAWER]);
}

function sendTcpPrintOnce({ host, port = 9100, buffer, timeoutMs = 4000 }) {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;
    let bytesSent = false;

    const finish = (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) {
        if (!bytesSent && err instanceof Error) {
          err.beforeWrite = true;
        }
        reject(err);
      } else {
        resolve(true);
      }
    };

    socket.setTimeout(timeoutMs);
    socket.on('timeout', () => finish(new Error('انتهت مهلة الاتصال بالطابعة الشبكية')));
    socket.on('error', (err) => finish(new Error(`تعذر الاتصال بالطابعة: ${err.message}`)));

    socket.connect(port, host.trim(), () => {
      bytesSent = true;
      socket.write(buffer, (err) => {
        if (err) return finish(err);
        socket.end(() => finish(null));
      });
    });
  });
}

async function sendTcpPrint({ host, port = 9100, buffer, timeoutMs = 4000, retries = 2 }) {
  if (!isValidPrinterHost(host)) {
    throw new Error('عنوان IP الطابعة غير صالح');
  }
  const parsedPort = Number(port);
  if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
    throw new Error('منفذ الطابعة غير صالح (1-65535)');
  }

  const maxAttempts = Math.max(1, Math.min(4, Math.floor(retries) + 1));
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await sendTcpPrintOnce({ host, port: parsedPort, buffer, timeoutMs });
    } catch (err) {
      lastErr = err;
      // Only retry when the connection failed before transmitting receipt bytes (avoids duplicate prints)
      const canRetry = Boolean(err && err.beforeWrite);
      if (!canRetry || attempt >= maxAttempts) {
        break;
      }
      await new Promise((r) => setTimeout(r, 300 * attempt));
    }
  }
  throw lastErr;
}

module.exports = {
  CMD,
  isValidPrinterHost,
  shapeArabicText,
  toVisualRtlLine,
  encodeWindows1256,
  buildQrBuffer,
  buildReceiptBuffer,
  buildDrawerKickBuffer,
  sendTcpPrint,
};
