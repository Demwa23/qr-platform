import type { Db } from "../db.js";

export interface AuditEntry {
  orgId?: string | null;
  actorUserId?: string | null;
  actorApiKeyId?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  meta?: Record<string, unknown>;
  ip?: string | null;
}

export async function audit(db: Db, e: AuditEntry): Promise<void> {
  await db.query(
    `INSERT INTO audit_logs (org_id, actor_user_id, actor_api_key_id, action, target_type, target_id, meta, ip)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [e.orgId ?? null, e.actorUserId ?? null, e.actorApiKeyId ?? null, e.action, e.targetType ?? null, e.targetId ?? null, JSON.stringify(e.meta ?? {}), e.ip ?? null],
  );
}
