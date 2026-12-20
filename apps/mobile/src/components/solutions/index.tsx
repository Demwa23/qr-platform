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

/** Business tools: each type has a main working tab on the code screen. */
export const SOLUTION_TABS: Partial<Record<QrType, { tab: string; settings: string; Tab: ComponentType<{ qr: QrCode }> }>> = {
  menu: { tab: "Orders", settings: "Menu", Tab: MenuOrdersTab },
  queue: { tab: "Queue", settings: "Queue settings", Tab: QueueTab },
  inventory: { tab: "Items", settings: "Store", Tab: InventoryTab },
  ticket: { tab: "Tickets", settings: "Event", Tab: TicketsTab },
  attendance: { tab: "Attendance", settings: "Workplace", Tab: AttendanceTab },
  verify: { tab: "Labels", settings: "Product", Tab: VerifyTab },
  loyalty: { tab: "Members", settings: "Card", Tab: LoyaltyTab },
  review: { tab: "Reviews", settings: "Settings", Tab: ReviewsTab },
};
