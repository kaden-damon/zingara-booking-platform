export async function collectBookingFilterIds(
  load: (page: number) => Promise<{ ids: string[]; total: number }>,
) {
  const ids: string[] = [];
  let total: number | undefined;
  for (let page = 1; ; page++) {
    const result = await load(page);
    total ??= result.total;
    if (result.total !== total || (!result.ids.length && ids.length < total)) {
      throw new Error("Bookings changed while exporting. Please try again.");
    }
    ids.push(...result.ids);
    if (ids.length >= total) break;
  }
  if (ids.length !== total || new Set(ids).size !== ids.length) {
    throw new Error("Bookings changed while exporting. Please try again.");
  }
  return ids;
}
