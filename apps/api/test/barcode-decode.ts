import { PNG } from "pngjs";
import { BarcodeFormat, BinaryBitmap, DecodeHintType, HybridBinarizer, ITFReader, MultiFormatReader, RGBLuminanceSource } from "@zxing/library";

// zxing-js bug: the ITF quiet-zone check counts down a fractional pixel count and only accepts exactly 0, so ITF-14
// codes whose narrow bar isn't a whole number of pixels never decode. Phone and handheld scanners don't have this
// limitation; round the count like the Java original does.
const proto = ITFReader.prototype as any;
const original = proto.validateQuietZone;
proto.validateQuietZone = function (this: any, row: unknown, start: number) {
  const n = this.narrowLineWidth;
  this.narrowLineWidth = Math.floor(n);
  try { return original.call(this, row, start); } finally { this.narrowLineWidth = n; }
};

/** Decode a 1D barcode from a PNG the way a scanner would. Returns the text and the format zxing saw. */
export function decodeBarcodePng(buf: Buffer): { text: string; format: string } | null {
  const png = PNG.sync.read(buf);
  const lum = new Uint8ClampedArray(png.width * png.height);
  for (let i = 0; i < lum.length; i++) {
    const r = png.data[i * 4]!, g = png.data[i * 4 + 1]!, b = png.data[i * 4 + 2]!, a = png.data[i * 4 + 3]!;
    const v = (r * 299 + g * 587 + b * 114) / 1000;
    lum[i] = a < 128 ? 255 : v;
  }
  const hints = new Map();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128, BarcodeFormat.EAN_13, BarcodeFormat.UPC_A, BarcodeFormat.CODE_39, BarcodeFormat.ITF]);
  hints.set(DecodeHintType.TRY_HARDER, true);
  hints.set(DecodeHintType.ALLOWED_LENGTHS, Int32Array.from([14]));
  const reader = new MultiFormatReader();
  reader.setHints(hints);
  try {
    // decode() would reset the hints; decodeWithState keeps the 1D-only, try-harder setup.
    const r = reader.decodeWithState(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(lum, png.width, png.height))));
    return { text: r.getText(), format: BarcodeFormat[r.getBarcodeFormat()]! };
  } catch {
    return null;
  }
}
