/** The day view of `date`, or of the practice's today when null. */
export function dayHref(date: string | null): string {
  return date === null ? "/admin/schedule?view=day" : `/admin/schedule?view=day&date=${date}`;
}

export function weekHref(week: string | null, providerIds: readonly string[]): string {
  const params = new URLSearchParams({ view: "week" });
  if (week !== null) params.set("week", week);
  if (providerIds.length === 1) params.set("provider", providerIds[0]);
  else if (providerIds.length > 1) params.set("providers", providerIds.join(","));
  return `/admin/schedule?${params.toString().replaceAll("%2C", ",")}`;
}

/** The day view of `date` with one appointment's card open on Reschedule: where a change to
    hours, time off or a closed day sends staff for each visit it left standing. */
export function rescheduleHref(date: string, appointmentId: string): string {
  return `${dayHref(date)}&reschedule=${encodeURIComponent(appointmentId)}`;
}
