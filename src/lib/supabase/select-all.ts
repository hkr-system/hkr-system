// The API returns at most 1,000 rows per request. Totals computed in the app (leads by stage, open leads…) must read
// every row, so this pages through the result. `page` gets the range to ask for: (from, to) => query.range(from, to).
export async function selectAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null }>,
  size = 1000,
  max = 50000,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < max; from += size) {
    const { data } = await page(from, from + size - 1);
    if (data?.length) out.push(...data);
    if (!data || data.length < size) break;
  }
  return out;
}
