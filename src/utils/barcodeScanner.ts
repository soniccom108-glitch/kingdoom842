/**
 * Detects fast keyboard-wedge USB/HID barcode scanner input globally.
 * Scanners emit printable characters rapidly (< maxIntervalMs apart) followed by Enter.
 */
export interface BarcodeScannerOptions {
  maxIntervalMs?: number;
  minLength?: number;
}

export class BarcodeWedgeDetector {
  private buffer = '';
  private lastKeyTime = 0;
  private readonly maxIntervalMs: number;
  private readonly minLength: number;

  constructor(options: BarcodeScannerOptions = {}) {
    this.maxIntervalMs = options.maxIntervalMs ?? 65;
    this.minLength = options.minLength ?? 4;
  }

  /**
   * Processes a keystroke and returns the completed barcode string when Enter terminates a rapid burst.
   */
  public feed(key: string, timestamp: number): string | null {
    if (this.lastKeyTime > 0 && timestamp - this.lastKeyTime > this.maxIntervalMs) {
      this.buffer = '';
    }
    this.lastKeyTime = timestamp;

    if (key === 'Enter') {
      const code = this.buffer.trim();
      this.buffer = '';
      if (code.length >= this.minLength) {
        return code;
      }
      return null;
    }

    if (key.length === 1 && !/[\r\n\t]/.test(key)) {
      this.buffer += key;
    }
    return null;
  }

  public reset(): void {
    this.buffer = '';
    this.lastKeyTime = 0;
  }
}
