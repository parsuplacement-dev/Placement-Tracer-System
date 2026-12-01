import { Link } from "react-router-dom";

export default function NotFoundPage() {
  return (
    <div className="flex h-11/12 flex-col items-center justify-center gap-8">
      <div className="flex flex-row items-center gap-8">
        <h1 className="text-center text-6xl font-bold">404</h1>
        <p className="text-center text-foreground">Not Found</p>
      </div>
      <Link
        to="/"
        className="rounded-2xl border border-border px-4 py-2 text-primary transition-colors duration-200 hover:bg-primary/10 active:bg-primary/15"
      >
        Return Home
      </Link>
    </div>
  );
}
