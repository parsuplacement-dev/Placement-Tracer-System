import { Link } from "react-router-dom";
import { MapPinOff } from "lucide-react";
import StatusPage from "../components/ui/StatusPage";
import { buttonVariants } from "../components/ui/button-variants";

export default function NotFoundPage() {
  return (
    <StatusPage
      code="404"
      title="Page not found"
      description="The page may have moved, or the address may be incorrect."
      icon={MapPinOff}
    >
      <Link to="/" className={buttonVariants({ variant: "default" })}>
        Return to home
      </Link>
    </StatusPage>
  );
}
