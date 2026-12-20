import { describe, it, expect } from "vitest";
import { api, registerUser, type TestUser } from "./helpers.js";
import { many, system } from "../src/db.js";
import { signForm } from "../src/services/publicKit.js";
import { cookiesOf, freshIp, getPage, postForm } from "./daraja-stub.js";

const P = { title: "Java House Kimathi St", categories: ["Service", "Food", "Cleanliness"], publicReviewUrl: "https://g.page/r/javahouse/review", alertAtOrBelow: 2 };

async function reviewCode(u: TestUser, extra: object = {}) {
  const r = await api(u, "POST", "/qr", { name: "Receipt feedback", type: "review", kind: "dynamic", payload: { ...P, ...extra } });
  expect(r.statusCode, r.body).toBe(201);
  return r.json();
}
const send = (code: string, fields: Record<string, string>, opts: { cookie?: string; ip?: string } = {}) =>
  postForm(`/r/${code}/feedback`, { t: signForm("feedback", code, Date.now() - 5000), ...fields }, opts);

describe("review and complaint codes", () => {
  it("collects star ratings, invites happy customers to post publicly and limits one review per phone", async () => {
    const u = await registerUser();
    const qr = await reviewCode(u);
    const pg = await getPage(`/r/${qr.shortCode}`);
    expect(pg.statusCode).toBe(200);
    expect(pg.body).toContain("How was your experience?");
    expect(pg.body).toContain("<option>Cleanliness</option>");
    const cookie = cookiesOf(pg);
    expect(cookie).toContain("qrf=");

    const noStars = await send(qr.shortCode, { kind: "review", comment: "ok" }, { cookie });
    expect(noStars.statusCode).toBe(400);
    expect(noStars.body).toContain("Tap a star");

    const happy = await send(qr.shortCode, { kind: "review", rating: "5", category: "food", comment: "Great coffee" }, { cookie });
    expect(happy.statusCode).toBe(200);
    expect(happy.body).toContain("Thank you!");
    expect(happy.body).toContain("https://g.page/r/javahouse/review");
    const again = await send(qr.shortCode, { kind: "review", rating: "4" }, { cookie });
    expect(again.statusCode).toBe(409);

    const unhappy = await send(qr.shortCode, { kind: "review", rating: "2", comment: "Slow", phone: "0722 000 111" });
    expect(unhappy.body).not.toContain("g.page");
    await send(qr.shortCode, { kind: "review", rating: "1", comment: "Cold food" });

    const list = (await api(u, "GET", `/qr/${qr.id}/feedback?kind=review`)).json();
    expect(list.total).toBe(3);
    expect(list.items.find((x: any) => x.rating === 5)).toMatchObject({ category: "Food", comment: "Great coffee" });
    const sum = (await api(u, "GET", `/qr/${qr.id}/feedback/summary`)).json();
    expect(sum).toMatchObject({ reviews: 3, complaints: 0, averageRating: 2.67, happyPercent: 33, distribution: { 1: 1, 2: 1, 3: 0, 4: 0, 5: 1 } });
    expect(sum.byCategory).toEqual([{ category: "Food", count: 1, average: 5 }]);
    expect(sum.series).toHaveLength(30);
    expect(sum.series.at(-1).reviews).toBe(3);
    // Low ratings alert owners at most once an hour per code.
    const alerts = await system((db) => many(db, `SELECT * FROM notifications WHERE org_id=$1 AND type='feedback.low_rating'`, [u.orgId]));
    expect(alerts).toHaveLength(1);
    expect(alerts[0].title).toBe("2-star review at Java House Kimathi St");
  });

  it("takes complaints with contact details, alerts owners, and lets the customer track the reply", async () => {
    const u = await registerUser();
    const qr = await reviewCode(u);
    const noContact = await send(qr.shortCode, { kind: "complaint", comment: "Charged twice for one coffee" });
    expect(noContact.statusCode).toBe(400);
    expect(noContact.body).toContain("so we can get back to you");
    const r = await send(qr.shortCode, { kind: "complaint", category: "Service", comment: "Charged twice for one coffee", name: "Wanjiru", phone: "0711 222 333" });
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain("C-0001");
    const link = r.body.match(/href="(\/r\/[^"]+\/feedback\/[^"]+)"/)![1].replace(/&amp;/g, "&");
    const track = await getPage(link);
    expect(track.body).toContain("Received");
    expect(track.body).toContain("No reply yet");
    expect((await getPage(link.replace(/k=.*/, "k=nope"))).statusCode).toBe(404);

    const n = await system((db) => many(db, `SELECT * FROM notifications WHERE org_id=$1 AND type='feedback.complaint'`, [u.orgId]));
    expect(n[0].title).toBe("New complaint C-0001 at Java House Kimathi St");
    expect(n[0].body).toContain("0711 222 333");

    const entry = (await api(u, "GET", `/qr/${qr.id}/feedback?kind=complaint&status=new`)).json().items[0];
    const upd = await api(u, "PATCH", `/qr/${qr.id}/feedback/${entry.id}`, { status: "resolved", response: "Sorry! We refunded KSh 350 to your M-Pesa.", internalNote: "Till 2 double charge" });
    expect(upd.json()).toMatchObject({ status: "resolved", internalNote: "Till 2 double charge" });
    expect(upd.json().resolvedAt).toBeTruthy();
    const after = await getPage(link);
    expect(after.body).toContain("Resolved");
    expect(after.body).toContain("We refunded KSh 350");
    expect(after.body).not.toContain("Till 2 double charge");
    expect((await api(u, "GET", `/qr/${qr.id}/feedback/summary`)).json()).toMatchObject({ complaints: 1, openComplaints: 0 });
  });

  it("honours closed pages, complaint switch-off, the monthly quota, exports and isolation", async () => {
    const u = await registerUser();
    const qr = await reviewCode(u, { allowComplaints: false, acceptingFeedback: false });
    expect((await getPage(`/r/${qr.shortCode}`)).body).toContain("not collecting feedback");
    await api(u, "PATCH", `/qr/${qr.id}`, { payload: { ...P, allowComplaints: false } });
    const pg = await getPage(`/r/${qr.shortCode}`);
    expect(pg.body).not.toContain("Report a problem");
    // A "complaint" posted anyway is treated as a review.
    expect((await send(qr.shortCode, { kind: "complaint", rating: "3", comment: "meh" })).statusCode).toBe(200);
    expect((await api(u, "GET", `/qr/${qr.id}/feedback`)).json().items[0].kind).toBe("review");

    await system((db) => db.query(`INSERT INTO feedback_entries (org_id, qr_id, reference, kind, rating, view_token_hash, device_hash, ip_hash) SELECT $1,$2,g+10,'review',5,'x','d'||g,'i' FROM generate_series(1,49) g`, [u.orgId, qr.id]));
    const over = await send(qr.shortCode, { kind: "review", rating: "4" }, { ip: freshIp() });
    expect(over.statusCode).toBe(503);
    expect((await api(u, "GET", `/qr/${qr.id}/feedback.csv`)).statusCode).toBe(402);
    expect((await api(u, "GET", "/org")).json().usage.feedbackThisMonth).toBe(50);

    const paid = await registerUser({ plan: "starter" });
    const pq = await reviewCode(paid);
    await send(pq.shortCode, { kind: "complaint", comment: "=HYPERLINK(evil)", email: "a@b.co" });
    const csv = await api(paid, "GET", `/qr/${pq.id}/feedback.csv`);
    expect(csv.statusCode).toBe(200);
    expect(csv.body).toContain("C-0001");
    expect(csv.body).toContain("'=HYPERLINK(evil)");

    const other = await registerUser();
    expect((await api(other, "GET", `/qr/${pq.id}/feedback`)).statusCode).toBe(404);
    const e = (await api(paid, "GET", `/qr/${pq.id}/feedback`)).json().items[0];
    expect((await api(other, "PATCH", `/qr/${pq.id}/feedback/${e.id}`, { status: "resolved" })).statusCode).toBe(404);
  });
});
