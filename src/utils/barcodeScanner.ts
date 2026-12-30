/**
 * Detects fast keyboard-wedge USB/HID barcode scanner input globally.
 * Scanners emit printable characters rapidly (< maxIntervalMs apart) followed by Enter.
 */
export interface BarcodeScannerOptions {
  maxIntervalMs?: number;
  minLength?: number;
  maxLength?: number;
}

function normalizeScanKey(key: string): string {
  if (key.length === 1) {
    const code = key.charCodeAt(0);
    if (code >= 0x0660 && code <= 0x0669) {
      return String(code - 0x0660);
    }
    if (code >= 0x06f0 && code <= 0x06f9) {
      return String(code - 0x06f0);
    }
  }
  return key;
}

export class BarcodeWedgeDetector {
  private buffer = '';
  private lastKeyTime = 0;
  private overflowed = false;
  private readonly maxIntervalMs: number;
  private readonly minLength: number;
  private readonly maxLength: number;

  constructor(options: BarcodeScannerOptions = {}) {
    this.maxIntervalMs = options.maxIntervalMs ?? 65;
    this.minLength = options.minLength ?? 4;
    this.maxLength = options.maxLength ?? 128;
  }

  /**
   * Processes a keystroke and returns the completed barcode string when Enter terminates a rapid burst.
   */
  public feed(rawKey: string, timestamp: number): string | null {
    if (rawKey === 'Escape' || rawKey === 'Tab') {
      this.reset();
      return null;
    }

    if (this.lastKeyTime > 0 && timestamp - this.lastKeyTime > this.maxIntervalMs) {
      this.buffer = '';
      this.overflowed = false;
    }
    this.lastKeyTime = timestamp;

    if (rawKey === 'Enter') {
      const code = this.overflowed ? '' : this.buffer.trim();
      this.buffer = '';
      this.overflowed = false;
      if (code.length >= this.minLength && code.length <= this.maxLength) {
        return code;
      }
      return null;
    }

    const key = normalizeScanKey(rawKey);
    if (key.length === 1 && !/[\r\n\t\x00-\x1f]/.test(key)) {
      if (this.overflowed) return null;
      if (this.buffer.length < this.maxLength) {
        this.buffer += key;
      } else {
        this.buffer = '';
        this.overflowed = true;
      }
    }
    return null;
  }

  public reset(): void {
    this.buffer = '';
    this.lastKeyTime = 0;
    this.overflowed = false;
  }
}
