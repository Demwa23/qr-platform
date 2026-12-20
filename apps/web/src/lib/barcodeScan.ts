/**
 * Read 1D barcodes (EAN-13, UPC-A, Code 128, Code 39, ITF) from camera frames or images. Uses the browser's built-in
 * BarcodeDetector where it exists (Chrome on Android, Edge, Safari 17+) and falls back to zxing, loaded on first use.
 */
export interface Decoded1D { text: string; format: string }

type Detector = { detect(src: ImageBitmapSource): Promise<{ rawValue: string; format: string }[]> };
const NATIVE_FORMATS = ["ean_13", "upc_a", "code_128", "code_39", "itf", "ean_8", "upc_e"];

let native: Promise<Detector | null> | null = null;
function nativeDetector(): Promise<Detector | null> {
  native ??= (async () => {
    const BD = (globalThis as any).BarcodeDetector;
    if (!BD) return null;
    try {
      const supported: string[] = await BD.getSupportedFormats();
      const formats = NATIVE_FORMATS.filter((f) => supported.includes(f));
      return formats.length ? (new BD({ formats }) as Detector) : null;
    } catch {
      return null;
    }
  })();
  return native;
}

type Zx = { decode(d: ImageData): Decoded1D | null };
let zx: Promise<Zx> | null = null;
function zxing(): Promise<Zx> {
  zx ??= import("@zxing/library").then((Z) => {
    // zxing-js only accepts an ITF quiet zone of an exact whole number of pixels; round it like the Java original.
    const proto = Z.ITFReader.prototype as any;
    if (!proto.__qrnPatched) {
      const original = proto.validateQuietZone;
      proto.validateQuietZone = function (this: any, row: unknown, start: number) {
        const n = this.narrowLineWidth;
        this.narrowLineWidth = Math.floor(n);
        try { return original.call(this, row, start); } finally { this.narrowLineWidth = n; }
      };
      proto.__qrnPatched = true;
    }
    const hints = new Map();
    hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.CODE_128, Z.BarcodeFormat.CODE_39, Z.BarcodeFormat.ITF, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_E]);
    hints.set(Z.DecodeHintType.TRY_HARDER, true);
    const reader = new Z.MultiFormatReader();
    reader.setHints(hints);
    return {
      decode(d: ImageData) {
        const lum = new Uint8ClampedArray(d.width * d.height);
        for (let i = 0; i < lum.length; i++) lum[i] = (d.data[i * 4]! * 299 + d.data[i * 4 + 1]! * 587 + d.data[i * 4 + 2]! * 114) / 1000;
        try {
          const r = reader.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.RGBLuminanceSource(lum, d.width, d.height))));
          return { text: r.getText(), format: Z.BarcodeFormat[r.getBarcodeFormat()] ?? "barcode" };
        } catch {
          return null;
        }
      },
    };
  });
  return zx;
}

/** Look for a 1D barcode in a canvas frame. */
export async function decode1D(canvas: HTMLCanvasElement, data: ImageData): Promise<Decoded1D | null> {
  const det = await nativeDetector();
  if (det) {
    try {
      const found = await det.detect(canvas);
      if (found[0]) return { text: found[0].rawValue, format: found[0].format };
    } catch { /* fall back to zxing */ }
  }
  return (await zxing()).decode(data);
}
