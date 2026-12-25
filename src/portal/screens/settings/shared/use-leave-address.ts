import { useRouter } from "next/navigation";

/**
 * Closes a dialog the address opened (`?add=1`): drops the parameters that opened it, sets any
 * given in their place, and keeps the rest and the scroll position.
 */
export function useLeaveAddress(...opened: readonly string[]) {
  const router = useRouter();
  return (next: Readonly<Record<string, string>> = {}) => {
    const address = new URL(window.location.href);
    for (const key of opened) address.searchParams.delete(key);
    for (const [key, value] of Object.entries(next)) address.searchParams.set(key, value);
    router.replace(`${address.pathname}${address.search}`, { scroll: false });
  };
}
