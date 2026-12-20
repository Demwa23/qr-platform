/** Pure helpers (no native modules) so they can be unit tested. */
/** Every barcode type the camera listens for: QR plus the striped barcodes used on papers, shelves, cartons and products. */
export const SCAN_TYPES = ["qr", "ean13", "upc_a", "code128", "code39", "itf14", "ean8", "upc_e"] as const;

const NAMES: Record<string, string> = { ean13: "EAN-13", upc_a: "UPC-A", code128: "Code 128", code39: "Code 39", itf14: "ITF-14", ean8: "EAN-8", upc_e: "UPC-E", qr: "QR code" };
/** Human name of a camera barcode type (expo-camera spells them `ean13`, `upc_a`, … and Android may report numbers). */
export const scanTypeName = (type: string | number | undefined) => NAMES[String(type ?? "").toLowerCase()] ?? "Barcode";
export const isLinear = (type: string | number | undefined) => { const t = String(type ?? "").toLowerCase(); return t !== "qr" && t !== "256" && t !== "" && t !== "org.iso.qrcode"; };

