import type { QrType } from "@qr/shared";
import type { Db } from "../db.js";
import { assertMenuFitsPlan } from "./menu.js";

/**
 * Business tools whose payload is the tool's own content (a menu, a ticket list, a queue's settings) rather than a
 * destination: every plan may edit it, within that tool's own plan limits, which are checked here.
 */
export const SOLUTION_TYPES: readonly QrType[] = ["menu", "review", "loyalty", "verify", "attendance", "ticket", "inventory", "queue"];

export async function assertSolutionPayload(db: Db, orgId: string, type: QrType, payload: any): Promise<void> {
  switch (type) {
    case "menu": return assertMenuFitsPlan(db, orgId, payload);
    default: return;
  }
}
