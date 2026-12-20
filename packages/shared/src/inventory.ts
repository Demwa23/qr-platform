import { z } from "zod";

/**
 * Asset and stock tracking. Every item gets its own QR label. Staff scan a label and, after the code's staff PIN,
 * receive or issue stock, count it, or move / assign / repair an asset; everything is logged. Anyone else who scans
 * a label sees only who owns it (useful for lost equipment) unless the owner chooses to show more.
 */
export const inventoryPayload = z.object({
  /** Store, warehouse, office or site name. */
  title: z.string().trim().min(1, "Enter the store or site name").max(100),
  description: z.string().trim().max(300).optional().default(""),
  /** Places items can be in (rooms, shelves, branches). Free text is allowed when empty. */
  locations: z.array(z.string().trim().min(1).max(60)).max(100).optional().default([]),
  /** What strangers see on a label: just the owner and a contact line, or the item's details too. */
  publicDetails: z.boolean().optional().default(false),
  /** Shown on every label page, e.g. "If found, call 0700 000 000". */
  contactLine: z.string().trim().max(150).optional().default(""),
  lowStockAlerts: z.boolean().optional().default(true),
});
export type InventoryPayload = z.infer<typeof inventoryPayload>;

export const ITEM_KINDS = ["stock", "asset"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export const ASSET_STATUSES = ["in_use", "in_store", "repair", "lost", "retired"] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];
export const ASSET_STATUS_LABELS: Record<AssetStatus, string> = { in_use: "In use", in_store: "In store", repair: "Being repaired", lost: "Lost / missing", retired: "Retired" };

export const MOVEMENT_KINDS = ["in", "out", "count", "move", "status", "assign", "note"] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];
export const MOVEMENT_LABELS: Record<MovementKind, string> = { in: "Received", out: "Issued", count: "Counted", move: "Moved", status: "Status changed", assign: "Assigned", note: "Note" };

export const inventoryItemInput = z.object({
  name: z.string().trim().min(1, "Enter the item name").max(100),
  kind: z.enum(ITEM_KINDS).default("stock"),
  sku: z.string().trim().max(40).optional().default(""),
  unit: z.string().trim().max(20).optional().default("pcs"),
  /** Stock: starting quantity. */
  quantity: z.number().int().min(0).max(100_000_000).optional().default(0),
  /** Stock: alert when the quantity falls to this level or below (0 = no alert). */
  reorderLevel: z.number().int().min(0).max(100_000_000).optional().default(0),
  location: z.string().trim().max(60).optional().default(""),
  /** Asset fields. */
  status: z.enum(ASSET_STATUSES).optional().default("in_store"),
  assignedTo: z.string().trim().max(80).optional().default(""),
  serialNo: z.string().trim().max(60).optional().default(""),
  notes: z.string().trim().max(500).optional().default(""),
});
export type InventoryItemInput = z.input<typeof inventoryItemInput>;

export interface InventoryItem {
  id: string;
  tag: string;
  name: string;
  kind: ItemKind;
  sku: string | null;
  unit: string;
  quantity: number;
  reorderLevel: number;
  low: boolean;
  location: string | null;
  status: AssetStatus | null;
  assignedTo: string | null;
  serialNo: string | null;
  notes: string | null;
  active: boolean;
  updatedAt: string;
  createdAt: string;
}

export interface InventoryMovement {
  id: string;
  itemId: string;
  itemName: string;
  kind: MovementKind;
  change: number | null;
  quantityAfter: number | null;
  location: string | null;
  status: AssetStatus | null;
  assignedTo: string | null;
  note: string | null;
  via: "dashboard" | "pin" | "barcode";
  byName: string | null;
  createdAt: string;
}

export interface InventorySummary { items: number; stockItems: number; assets: number; lowStock: number; unitsInStock: number; movementsToday: number; byStatus: Partial<Record<AssetStatus, number>>; limit: number }

/** A staff action on an item (dashboard or label page). */
export const movementInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("in"), qty: z.number().int().min(1).max(1_000_000), note: z.string().trim().max(300).optional().default("") }),
  z.object({ kind: z.literal("out"), qty: z.number().int().min(1).max(1_000_000), note: z.string().trim().max(300).optional().default("") }),
  z.object({ kind: z.literal("count"), qty: z.number().int().min(0).max(100_000_000), note: z.string().trim().max(300).optional().default("") }),
  z.object({ kind: z.literal("move"), location: z.string().trim().min(1, "Choose where it is now").max(60), note: z.string().trim().max(300).optional().default("") }),
  z.object({ kind: z.literal("status"), status: z.enum(ASSET_STATUSES), note: z.string().trim().max(300).optional().default("") }),
  z.object({ kind: z.literal("assign"), assignedTo: z.string().trim().max(80), note: z.string().trim().max(300).optional().default("") }),
  z.object({ kind: z.literal("note"), note: z.string().trim().min(1, "Write the note").max(300) }),
]);
export type MovementInput = z.input<typeof movementInput>;

export const ITEM_TAG_RE = /^[0-9A-HJKMNP-TV-Z]{8}$/;
