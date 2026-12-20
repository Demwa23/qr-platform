import { z } from "zod";

/**
 * Loyalty stamp cards. Customers scan the shop's code once to get a card on their phone (no app, no paper);
 * at the counter a staff member adds a stamp with the shop's staff PIN, or from the dashboard by phone number.
 */
export const loyaltyPayload = z.object({
  title: z.string().trim().min(1, "Enter the shop or programme name").max(100),
  /** What a full card earns, e.g. "A free coffee". */
  reward: z.string().trim().min(1, "Describe the reward").max(120),
  stampsRequired: z.number({ error: "Enter how many stamps earn the reward" }).int().min(2, "At least 2 stamps").max(30, "At most 30 stamps"),
  description: z.string().trim().max(300).optional().default(""),
  /** Stops staff (or a stolen PIN) stamping one card many times a day. */
  maxStampsPerDay: z.number().int().min(1).max(10).optional().default(1),
  acceptingMembers: z.boolean().optional().default(true),
  terms: z.string().trim().max(300).optional().default(""),
});
export type LoyaltyPayload = z.infer<typeof loyaltyPayload>;

export const STAFF_PIN_RE = /^\d{4,8}$/;

export interface LoyaltyMember {
  id: string;
  number: number;
  name: string | null;
  phone: string;
  stamps: number;
  lifetimeStamps: number;
  rewardsRedeemed: number;
  rewardReady: boolean;
  lastVisitAt: string | null;
  createdAt: string;
}

export interface LoyaltyEvent { id: string; kind: "stamp" | "redeem" | "adjust"; count: number; via: "pin" | "dashboard"; byName: string | null; createdAt: string }

export interface LoyaltySummary {
  members: number;
  newThisMonth: number;
  stampsToday: number;
  stampsThisMonth: number;
  rewardsReady: number;
  rewardsRedeemedThisMonth: number;
  membersLimit: number;
}

export const cardNumber = (n: number) => String(n).padStart(5, "0");
