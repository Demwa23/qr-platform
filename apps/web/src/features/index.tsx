import type { ComponentType } from "react";
import type { QrCode, QrType } from "@qr/shared";
import { MenuOrdersTab } from "./menu";
import { ReviewsTab } from "./reviews";

/**
 * Business tools: each type gets a main working tab on its code page (orders, reviews, members…) and its payload is
 * content every plan may edit (within the tool's own limits), not a destination.
 */
export const SOLUTIONS: Partial<Record<QrType, { tab: string; settings: string; save: string; Tab: ComponentType<{ qr: QrCode }> }>> = {
  menu: { tab: "Orders", settings: "Menu & settings", save: "Save menu", Tab: MenuOrdersTab },
  review: { tab: "Reviews", settings: "Questions & settings", save: "Save settings", Tab: ReviewsTab },
};
export const isSolution = (t: QrType) => t in SOLUTIONS;
