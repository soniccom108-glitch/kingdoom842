const net = require('net');

// Standard ESC/POS control byte sequences
const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

const CMD = {
  INIT: Buffer.from([ESC, 0x40]),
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

function sanitizeLine(text) {
  return String(text ?? '').replace(/[\r\n\x00-\x1f]/g, ' ').trim();
}

function padPair(left, right, width) {
  const l = sanitizeLine(left);
  const r = sanitizeLine(right);
  const spaces = Math.max(1, width - l.length - r.length);
  return `${l}${' '.repeat(spaces)}${r}`;
}

function isValidPrinterHost(host) {
  if (typeof host !== 'string') return false;
  const trimmed = host.trim();
  if (!trimmed || trimmed.length > 253) return false;
  // Allow IPv4 or clean DNS hostname
  const ipv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
  const hostname = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
  return ipv4.test(trimmed) || hostname.test(trimmed);
}

/**
 * Generates an ESC/POS command buffer for 80mm (48 cols) or 58mm (32 cols) thermal printers.
 */
function buildReceiptBuffer({ sale, settings, autoCut = true, openDrawer = false }) {
  const is58 = settings && settings.template === '58mm';
  const width = is58 ? 32 : 48;
  const divider = '-'.repeat(width);
  const currency = sanitizeLine((settings && settings.currency) || '$');

  const chunks = [CMD.INIT];

  if (openDrawer && (!sale || sale.paymentMode === 'cash')) {
    chunks.push(CMD.OPEN_DRAWER);
  }

  chunks.push(CMD.ALIGN_CENTER, CMD.BOLD_ON, CMD.DOUBLE_SIZE_ON);
  chunks.push(Buffer.from(`${sanitizeLine((settings && settings.logoText) || 'Mamlakat Al-Ghadha')}\n`, 'utf8'));
  chunks.push(CMD.NORMAL_SIZE, CMD.BOLD_OFF);

  if (settings && settings.shopName) {
    chunks.push(Buffer.from(`${sanitizeLine(settings.shopName)}\n`, 'utf8'));
  }
  if (settings && settings.phone) {
    chunks.push(Buffer.from(`Tel: ${sanitizeLine(settings.phone)}\n`, 'utf8'));
  }
  if (settings && settings.taxNumber) {
    chunks.push(Buffer.from(`Tax: ${sanitizeLine(settings.taxNumber)}\n`, 'utf8'));
  }

  chunks.push(Buffer.from(`${divider}\n`, 'utf8'));
  chunks.push(CMD.ALIGN_LEFT);

  if (sale) {
    chunks.push(Buffer.from(`${padPair(`INV #${sale.invoiceNumber}`, sale.paymentMode === 'cash' ? 'CASH' : 'CREDIT', width)}\n`, 'utf8'));
    chunks.push(Buffer.from(`${sanitizeLine(new Date(sale.createdAt).toLocaleString('en-GB'))}\n`, 'utf8'));
    chunks.push(Buffer.from(`${divider}\n`, 'utf8'));

    const items = Array.isArray(sale.items) ? sale.items : [];
    for (const item of items) {
      const name = sanitizeLine(item.name).slice(0, width);
      chunks.push(Buffer.from(`${name}\n`, 'utf8'));
      const qtyPrice = `  ${item.qty} x ${Number(item.price).toFixed(2)}`;
      const lineTotal = `${Number(item.lineTotal).toFixed(2)} ${currency}`;
      chunks.push(Buffer.from(`${padPair(qtyPrice, lineTotal, width)}\n`, 'utf8'));
    }

    chunks.push(Buffer.from(`${divider}\n`, 'utf8'));
    chunks.push(Buffer.from(`${padPair('Subtotal', `${Number(sale.subtotal).toFixed(2)} ${currency}`, width)}\n`, 'utf8'));
    if (Number(sale.discount) > 0) {
      chunks.push(Buffer.from(`${padPair('Discount', `-${Number(sale.discount).toFixed(2)} ${currency}`, width)}\n`, 'utf8'));
    }
    chunks.push(CMD.BOLD_ON);
    chunks.push(Buffer.from(`${padPair('TOTAL', `${Number(sale.total).toFixed(2)} ${currency}`, width)}\n`, 'utf8'));
    chunks.push(CMD.BOLD_OFF);

    if (sale.paymentMode === 'cash') {
      chunks.push(Buffer.from(`${padPair('Paid', `${Number(sale.paidAmount).toFixed(2)} ${currency}`, width)}\n`, 'utf8'));
      chunks.push(Buffer.from(`${padPair('Change', `${Number(sale.changeAmount).toFixed(2)} ${currency}`, width)}\n`, 'utf8'));
    }
  } else {
    chunks.push(CMD.ALIGN_CENTER, Buffer.from('*** ESC/POS TEST PRINT OK ***\n', 'utf8'));
  }

  chunks.push(Buffer.from(`${divider}\n`, 'utf8'));
  chunks.push(CMD.ALIGN_CENTER);
  chunks.push(Buffer.from('Thank you for shopping with us!\n', 'utf8'));
  chunks.push(Buffer.from([LF]), CMD.FEED_3);

  if (autoCut) {
    chunks.push(CMD.CUT_PARTIAL);
  }

  return Buffer.concat(chunks);
}

function buildDrawerKickBuffer() {
  return Buffer.concat([CMD.INIT, CMD.OPEN_DRAWER]);
}

function sendTcpPrint({ host, port = 9100, buffer, timeoutMs = 4000 }) {
  return new Promise((resolve, reject) => {
    if (!isValidPrinterHost(host)) {
      return reject(new Error('عنوان IP الطابعة غير صالح'));
    }
    const parsedPort = Number(port);
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      return reject(new Error('منفذ الطابعة غير صالح (1-65535)'));
    }

    const socket = new net.Socket();
    let settled = false;

    const finish = (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve(true);
    };

    socket.setTimeout(timeoutMs);
    socket.on('timeout', () => finish(new Error('انتهت مهلة الاتصال بالطابعة الشبكية')));
    socket.on('error', (err) => finish(new Error(`تعذر الاتصال بالطابعة: ${err.message}`)));

    socket.connect(parsedPort, host.trim(), () => {
      socket.write(buffer, (err) => {
        if (err) return finish(err);
        socket.end(() => finish(null));
      });
    });
  });
}

module.exports = {
  CMD,
  isValidPrinterHost,
  buildReceiptBuffer,
  buildDrawerKickBuffer,
  sendTcpPrint,
};
