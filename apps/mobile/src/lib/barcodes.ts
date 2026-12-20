import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { ApiRequestError, SYMBOLOGY_INFO, type Symbology } from "@qr/shared";
import { API_BASE, authHeaders } from "./session";

export { isLinear, SCAN_TYPES, scanTypeName } from "./barcodes.names";

export const symbologyName = (s: Symbology) => SYMBOLOGY_INFO[s].name;

/** POST to the API and open the share sheet with the returned file (label PDFs). */
export async function postAndShare(path: string, body: unknown, filename: string, mimeType: string) {
  const res = await fetch(`${API_BASE}/api/v1${path}`, { method: "POST", headers: { ...(await authHeaders()), "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new ApiRequestError(res.status, j.error ?? "error", j.message ?? `Request failed (${res.status})`);
  }
  const file = new File(Paths.cache, filename);
  if (file.exists) file.delete();
  file.create();
  await file.write(new Uint8Array(await res.arrayBuffer()));
  if (!(await Sharing.isAvailableAsync())) throw new Error("Sharing is not available on this device");
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: filename });
}
