import type { Metadata } from "next";
import Link from "next/link";
import { checkSection } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { loadLeadD2DChoices } from "@/lib/price-lists/lead-list";
import { fmtDate } from "@/lib/price-lists/outputs";
import type { BaseRow, OfferBrand } from "@/lib/whatsapp/offer";
import { cn } from "@/lib/utils";
import { NoAccess } from "@/components/no-access";
import { PageHeader } from "@/components/coming-soon";
import { OfferBuilder } from "@/components/whatsapp/offer-builder";

export const metadata: Metadata = { title: "Offers · WhatsApp" };

// WhatsApp → Offers (Gabriel, Nov 24 2026): "Special Volume Deal" text from the current base list (no extra margin), the
// models that dropped most vs the previous base first. Admin + bd with the WhatsApp module. Nothing is sent from here: copy it.
// ?brand=samsung (Dec 1 2026): the same from the Samsung US base, for US / LATAM and the UK.
export default async function OffersPage({ searchParams }: PageProps<"/whatsapp/offers">) {
  const access = await checkSection("whatsapp");
  if (!access.allowed) return <NoAccess />;
  if (access.user.role !== "admin" && access.user.role !== "bd") return <NoAccess />;
  const brand: OfferBrand = (await searchParams).brand === "samsung" ? "samsung" : "iphone";
  const db = await createClient();
  const [{ data, error }, d2d] = await Promise.all([db.rpc("offer_base_prices", { p_brand: brand }), loadLeadD2DChoices(db)]);
  const rows: BaseRow[] = (data ?? []).map((r) => ({
    model: r.model, storage_gb: r.storage_gb, note: r.note, price_usd: Number(r.price_usd),
    prev_price_usd: r.prev_price_usd === null ? null : Number(r.prev_price_usd),
  }));
  const head = data?.[0];
  const basis = !head ? `No ${brand === "samsung" ? "Samsung" : "iPhone"} base list yet.` : `Base v${head.base_version} (from ${fmtDate(head.valid_from)})${head.prev_version ? ` compared with v${head.prev_version}` : " — no previous base to compare with"}.`;
  return (
    <>
      <PageHeader title="Offers"
        description={`Special Volume Deal for broadcasts: base prices with no extra margin; the models that dropped most are picked first. ${basis}`} />
      <div className="mb-3 flex gap-2" data-testid="offer-brands">
        {(["iphone", "samsung"] as const).map((b) => (
          <Link key={b} href={b === "iphone" ? "/whatsapp/offers" : "/whatsapp/offers?brand=samsung"} data-testid={`offer-brand-${b}`}
            className={cn("rounded-md border px-3 py-1 text-sm", b === brand ? "border-hkr-accent bg-hkr-accent-tint font-medium" : "text-muted-foreground hover:bg-muted")}>
            {b === "iphone" ? "iPhone" : "Samsung (US version)"}
          </Link>
        ))}
      </div>
      {error ? <p className="text-sm text-destructive">{error.message}</p> : <OfferBuilder key={brand} brand={brand} rows={rows} d2d={d2d} />}
    </>
  );
}
