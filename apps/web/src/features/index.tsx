import type { ComponentType } from "react";
import type { QrCode, QrType } from "@qr/shared";
import { MenuOrdersTab } from "./menu";
import { QueueTab } from "./queue";
import { InventoryTab } from "./inventory";
import { TicketsTab } from "./tickets";
import { AttendanceTab } from "./attendance";
import { VerifyTab } from "./verify";
import { LoyaltyTab } from "./loyalty";
import { ReviewsTab } from "./reviews";

/**
 * Business tools: each type gets a main working tab on its code page (orders, reviews, members…) and its payload is
 * content every plan may edit (within the tool's own limits), not a destination.
 */
export const SOLUTIONS: Partial<Record<QrType, { tab: string; settings: string; save: string; Tab: ComponentType<{ qr: QrCode }> }>> = {
  menu: { tab: "Orders", settings: "Menu & settings", save: "Save menu", Tab: MenuOrdersTab },
  queue: { tab: "Queue", settings: "Queue settings", save: "Save queue settings", Tab: QueueTab },
  inventory: { tab: "Items", settings: "Store & settings", save: "Save settings", Tab: InventoryTab },
  ticket: { tab: "Tickets", settings: "Event & tickets", save: "Save event", Tab: TicketsTab },
  attendance: { tab: "Attendance", settings: "Workplace & settings", save: "Save settings", Tab: AttendanceTab },
  verify: { tab: "Labels", settings: "Product & settings", save: "Save settings", Tab: VerifyTab },
  loyalty: { tab: "Members", settings: "Card & settings", save: "Save settings", Tab: LoyaltyTab },
  review: { tab: "Reviews", settings: "Questions & settings", save: "Save settings", Tab: ReviewsTab },
};
export const isSolution = (t: QrType) => t in SOLUTIONS;
