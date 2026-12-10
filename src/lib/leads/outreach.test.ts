import { describe, expect, it } from "vitest";
import {
  autoRegion, buildQueue, canEnterQueue, clock, formatDuration, isDue, isHot, leadRegion, parseBroadcastDates,
  parseWhatsappStatus, summarize, waLink, workedSeconds, type QueueLead,
} from "./outreach";

let n = 0;
function lead(p: Partial<QueueLead> = {}): QueueLead {
  n++;
  return {
    id: `lead-${String(n).padStart(4, "0")}`, country: "US", market: "US", phone: `+1305555${String(n).padStart(4, "0")}`,
    whatsapp_status: "yes", stage: "Contacted", status: "no_response", last_contact_at: null, created_at: "2026-11-01T00:00:00Z", ...p,
  };
}
const NOW = new Date("2026-12-10T21:00:00Z"); // 15:00 in El Salvador, 05:00 next day in Hong Kong
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();

describe("72 hours", () => {
  it("counts exact hours between two instants", () => {
    expect(isDue(null, NOW)).toBe(true);
    expect(isDue(hoursAgo(71.9), NOW)).toBe(false);
    expect(isDue(hoursAgo(72), NOW)).toBe(true);
  });
  it("is the same wherever the contact was written from", () => {
    // the same instant written with the El Salvador, Hong Kong and UTC offsets
    const sv = "2026-12-07T15:00:00-06:00";
    const hk = "2026-12-08T05:00:00+08:00";
    const utc = "2026-12-07T21:00:00Z";
    expect(new Set([sv, hk, utc].map((t) => isDue(t, NOW))).size).toBe(1);
    expect(isDue(hk, NOW)).toBe(true);
    // "yesterday" on the Hong Kong calendar but only 20 hours ago: not due
    expect(isDue("2026-12-10T09:00:00+08:00", NOW)).toBe(false);
  });
  it("a lead contacted today does not come out tomorrow", () => {
    const tomorrow = new Date(NOW.getTime() + 24 * 3600_000);
    expect(canEnterQueue(lead({ last_contact_at: NOW.toISOString() }), tomorrow)).toBe(false);
  });
});

describe("who enters a queue", () => {
  it("never: no WhatsApp, closed, disqualified, busy, no phone", () => {
    expect(canEnterQueue(lead({ whatsapp_status: "no" }), NOW)).toBe(false);
    expect(canEnterQueue(lead({ status: "not_interested" }), NOW)).toBe(false);
    expect(canEnterQueue(lead({ status: "not_qualified" }), NOW)).toBe(false);
    expect(canEnterQueue(lead({ status: "converted" }), NOW)).toBe(false);
    expect(canEnterQueue(lead({ stage: "Lost", status: null }), NOW)).toBe(false);
    expect(canEnterQueue(lead({ disqualified: true }), NOW)).toBe(false);
    expect(canEnterQueue(lead({ busy: true }), NOW)).toBe(false);
    expect(canEnterQueue(lead({ phone: null }), NOW)).toBe(false);
    expect(canEnterQueue(lead({ whatsapp_status: "unknown", status: null, stage: "New" }), NOW)).toBe(true);
  });
  it("hot = in conversation", () => {
    expect(isHot("interested", "Replied")).toBe(true);
    expect(isHot("follow_up", "Replied")).toBe(true);
    expect(isHot("qualified", "Qualified")).toBe(true);
    expect(isHot("sample_order", "Sample/Proposal")).toBe(true);
    expect(isHot("no_response", "Contacted")).toBe(false);
    expect(isHot(null, "Qualified")).toBe(true); // a web lead qualified by the form
    expect(isHot(null, "New")).toBe(false);
  });
  it("the UK is its own region", () => {
    expect(leadRegion("GB", "EU", "+447000000000")).toBe("UK");
    expect(leadRegion(null, null, "+447000000000")).toBe("UK");
    expect(leadRegion("NL", "EU", "+31600000000")).toBe("EU");
    expect(leadRegion("CO", "LATAM", null)).toBe("LATAM");
    expect(leadRegion("AE", "ROW", null)).toBe("ROW");
  });
});

describe("queue", () => {
  it("starts with the hot leads that are due, oldest contact first, from any region", () => {
    const hotEu = lead({ country: "NL", market: "EU", status: "interested", stage: "Replied", last_contact_at: hoursAgo(100) });
    const hotUs = lead({ status: "qualified", stage: "Qualified", last_contact_at: hoursAgo(200) });
    const hotToday = lead({ status: "interested", stage: "Replied", last_contact_at: hoursAgo(5) });
    const cold = lead({ last_contact_at: hoursAgo(300) });
    const q = buildQueue([cold, hotEu, hotToday, hotUs], { now: NOW, region: "US", size: 10 });
    expect(q.items.map((i) => i.lead.id)).toEqual([hotUs.id, hotEu.id, cold.id]);
    expect(q.items.map((i) => i.hot)).toEqual([true, true, false]);
  });
  it("cold leads: never contacted first, then the oldest contact, only the chosen region", () => {
    const a = lead({ last_contact_at: hoursAgo(100) });
    const b = lead({ last_contact_at: hoursAgo(400) });
    const c = lead({ last_contact_at: null, status: null, stage: "New" });
    const eu = lead({ country: "ES", market: "EU", last_contact_at: hoursAgo(900) });
    const q = buildQueue([a, b, c, eu], { now: NOW, region: "US", size: 10 });
    expect(q.items.map((i) => i.lead.id)).toEqual([c.id, b.id, a.id]);
  });
  it("keeps to the block size and can leave the hot leads out", () => {
    const hot = Array.from({ length: 3 }, () => lead({ status: "interested", stage: "Replied", last_contact_at: hoursAgo(80) }));
    const cold = Array.from({ length: 10 }, () => lead());
    expect(buildQueue([...hot, ...cold], { now: NOW, region: "US", size: 5 }).items).toHaveLength(5);
    const noHot = buildQueue([...hot, ...cold], { now: NOW, region: "US", size: 5, includeHot: false });
    expect(noHot.items.every((i) => !i.hot)).toBe(true);
  });
  it("works the regions in turn: when the US is done, Auto moves on and later comes back", () => {
    const us = Array.from({ length: 3 }, () => lead({ last_contact_at: hoursAgo(240) })); // Dec 1
    const eu = Array.from({ length: 3 }, () => lead({ country: "DE", market: "EU", last_contact_at: hoursAgo(190) })); // Dec 2
    const all = [...us, ...eu];
    expect(autoRegion(all, NOW)).toBe("US");
    // the US block is worked now
    const first = buildQueue(all, { now: NOW, region: "AUTO", size: 100 });
    for (const i of first.items) i.lead.last_contact_at = NOW.toISOString();
    expect(autoRegion(all, NOW)).toBe("EU");
    const second = buildQueue(all, { now: NOW, region: "AUTO", size: 100 });
    expect(second.items.map((i) => i.lead.id)).toEqual(eu.map((l) => l.id));
    for (const i of second.items) i.lead.last_contact_at = NOW.toISOString();
    // everything was contacted today: nothing is due until 72 hours pass, then the US comes first again
    expect(buildQueue(all, { now: NOW, region: "AUTO", size: 100 }).items).toHaveLength(0);
    const later = new Date(NOW.getTime() + 73 * 3600_000);
    expect(buildQueue(all, { now: later, region: "AUTO", size: 100 }).items).toHaveLength(3);
  });
  it("a region with leads never contacted goes first on Auto", () => {
    const us = lead({ last_contact_at: hoursAgo(500) });
    const latam = lead({ country: "CO", market: "LATAM", last_contact_at: null, status: null, stage: "New" });
    expect(autoRegion([us, latam], NOW)).toBe("LATAM");
  });
  it("two people never get the same lead", () => {
    const pool = Array.from({ length: 6 }, () => lead());
    const mine = buildQueue(pool, { now: NOW, region: "US", size: 3 });
    for (const i of mine.items) i.lead.busy = true;
    const theirs = buildQueue(pool, { now: NOW, region: "US", size: 3 });
    const ids = new Set([...mine.items, ...theirs.items].map((i) => i.lead.id));
    expect(ids.size).toBe(6);
  });
});

describe("WhatsApp link", () => {
  it("writes the message in the chat", () => {
    expect(waLink("+31 6 1234 5678", "Hola 👋\nPrecios *hoy*", "web")).toEqual({
      url: "https://wa.me/31612345678?text=Hola%20%F0%9F%91%8B%0APrecios%20*hoy*", prefilled: true,
    });
    expect(waLink("+13055550101", "Hi", "app").url).toBe("whatsapp://send?phone=13055550101&text=Hi");
  });
  it("opens the chat empty when there is no message or it is too long for a link", () => {
    expect(waLink("+13055550101", "", "web")).toEqual({ url: "https://wa.me/13055550101", prefilled: false });
    expect(waLink("+13055550101", "x".repeat(3000), "app")).toEqual({ url: "whatsapp://send?phone=13055550101", prefilled: false });
    expect(waLink("+13055550101", "x".repeat(3000), "web").prefilled).toBe(true);
  });
});

describe("time", () => {
  it("does not count the pauses", () => {
    const s = { started_at: "2026-12-10T15:00:00Z", finished_at: "2026-12-10T16:10:00Z", paused_at: null, paused_seconds: 600 };
    expect(workedSeconds(s, NOW)).toBe(3600);
    expect(workedSeconds({ ...s, finished_at: null, paused_at: "2026-12-10T15:30:00Z", paused_seconds: 0 }, NOW)).toBe(1800);
  });
  it("formats", () => {
    expect(formatDuration(3600)).toBe("1 h 00 min");
    expect(formatDuration(754)).toBe("12 min 34 s");
    expect(formatDuration(9)).toBe("9 s");
    expect(clock(754)).toBe("12:34");
    expect(clock(3725)).toBe("1:02:05");
  });
});

describe("summary", () => {
  it("counts results and statuses", () => {
    const s = summarize([
      { result: "sent", status_set: null, region: "US", is_hot: false },
      { result: "sent", status_set: "interested", region: "US", is_hot: true },
      { result: "call", status_set: "not_interested", region: "EU", is_hot: false },
      { result: "skipped", status_set: null, region: "US", is_hot: false },
      { result: "no_whatsapp", status_set: null, region: "US", is_hot: false },
      { result: "pending", status_set: null, region: "US", is_hot: false },
    ]);
    expect(s).toMatchObject({ total: 6, done: 5, pending: 1, contacted: 3, sent: 2, calls: 1, skipped: 1, noWhatsapp: 1, hot: 1 });
    expect(Object.fromEntries(s.byStatus)).toEqual({ sent_waiting: 1, interested: 1, not_interested: 1, skipped: 1, no_whatsapp: 1 });
    expect(Object.fromEntries(s.byRegion)).toEqual({ US: 2, EU: 1 });
  });
});

describe("import columns", () => {
  it("reads the WhatsApp check", () => {
    expect(parseWhatsappStatus("Sí")).toBe("yes");
    expect(parseWhatsappStatus("Sí (Business)")).toBe("business");
    expect(parseWhatsappStatus("No")).toBe("no");
    expect(parseWhatsappStatus("Sin verificar")).toBe("unknown");
    expect(parseWhatsappStatus("")).toBe("unknown");
  });
  it("reads past broadcast dates as 12:00 in El Salvador and refuses ambiguous ones", () => {
    expect(parseBroadcastDates("2026-12-02; 2026-11-12")).toEqual({
      dates: ["2026-11-12T18:00:00.000Z", "2026-12-02T18:00:00.000Z"], bad: [],
    });
    expect(parseBroadcastDates("12/01/2026")).toEqual({ dates: [], bad: ["12/01/2026"] });
    expect(parseBroadcastDates("2026-02-31").bad).toEqual(["2026-02-31"]);
    expect(parseBroadcastDates("")).toEqual({ dates: [], bad: [] });
  });
});
