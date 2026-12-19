import nodemailer from "nodemailer";
import { config } from "../config.js";
import type { Db } from "../db.js";
import { system } from "../db.js";
import { enqueue } from "./jobs.js";

const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

function layout(title: string, body: string, cta?: { label: string; url: string }): { text: string; html: string } {
  const text = `${title}\n\n${body}${cta ? `\n\n${cta.label}: ${cta.url}` : ""}\n`;
  const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;background:#f5f6f8;padding:24px">
<div style="max-width:520px;margin:auto;background:#fff;border-radius:12px;padding:28px">
<h2 style="margin-top:0">${esc(title)}</h2><p style="line-height:1.5">${esc(body).replace(/\n/g, "<br>")}</p>
${cta ? `<p><a href="${esc(cta.url)}" style="display:inline-block;background:#2563eb;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none">${esc(cta.label)}</a></p>` : ""}
</div></body></html>`;
  return { text, html };
}

/** Emails go through an outbox table and are sent by the worker, so a failed SMTP call never breaks a request. */
export async function queueEmail(db: Db, to: string, template: string, subject: string, body: string, cta?: { label: string; url: string }) {
  const { text, html } = layout(subject, body, cta);
  const r = await db.query(
    `INSERT INTO email_outbox (to_email, subject, text_body, html_body, template) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [to, subject, text, html, template],
  );
  await enqueue(db, "email.send", { outboxId: r.rows[0].id });
}

let transport: ReturnType<typeof nodemailer.createTransport> | null = null;
function getTransport() {
  if (!config.SMTP_URL) return null;
  transport ??= nodemailer.createTransport(config.SMTP_URL);
  return transport;
}

export async function sendOutboxEmail(outboxId: number): Promise<void> {
  const msg = await system(async (db) => (await db.query(`SELECT * FROM email_outbox WHERE id=$1`, [outboxId])).rows[0]);
  if (!msg || msg.sent_at) return;
  const t = getTransport();
  try {
    if (t) await t.sendMail({ from: config.EMAIL_FROM, to: msg.to_email, subject: msg.subject, text: msg.text_body, html: msg.html_body ?? undefined });
    else if (config.NODE_ENV === "production") {
      // Never write message bodies (they hold reset / verification tokens) to production logs.
      throw new Error("SMTP_URL is not configured; email not sent");
    } else if (config.NODE_ENV !== "test") console.info(`[email:dev] to=${msg.to_email} subject="${msg.subject}"\n${msg.text_body}`);
  } catch (e) {
    await system((db) => db.query(`UPDATE email_outbox SET error=$2 WHERE id=$1`, [outboxId, String((e as Error).message).slice(0, 500)]));
    throw e;
  }
  await system((db) => db.query(`UPDATE email_outbox SET sent_at = now(), error = NULL WHERE id=$1`, [outboxId]));
}
