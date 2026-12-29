import { notFound } from "next/navigation";

/* An address under /admin that names no page. Without this the answer is the
   framework's bare 404, outside the portal with no way back in; here it is
   the portal's own not-found, inside the frame, for someone signed in. */
export default function PortalUnknownPage() {
  notFound();
}
