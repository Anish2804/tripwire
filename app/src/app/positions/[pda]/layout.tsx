// Sets this route's browser tab title; the page itself is a client component.
export const metadata = { title: { absolute: "Position proof · Tripwire" } }; // nested under /positions, so set in full
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
