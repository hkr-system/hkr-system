import type { Brand } from "@/lib/brands";

// Text block after the date / terms line of the Text and WhatsApp price lists — lead AND client lists (Gabriel, Dec 4 2026).
// Setting lead_list_intro = { iphone, samsung }, edited by the admin in Price lists → Lead price list.
/** The admin's text block for a brand (setting lead_list_intro), as lines; empty → none. */
export function introLines(value: unknown, brand: Brand): string[] | undefined {
  const t = String((value as Record<string, unknown> | null)?.[brand] ?? "").replace(/\r/g, "").replace(/^\n+|\s+$/g, "");
  return t ? t.split("\n") : undefined;
}

