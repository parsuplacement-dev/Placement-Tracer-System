import { Link } from "react-router-dom";
import { ShieldAlert } from "lucide-react";
import StatusPage from "../components/ui/StatusPage";
import { buttonVariants } from "../components/ui/button-variants";

export default function UnauthorizedPage() {
  return (
    <StatusPage
      code="403"
      title="You do not have access"
      description="Your account is not permitted to view this page. Contact an administrator if you think you should have access."
      icon={ShieldAlert}
    >
      <Link to="/" className={buttonVariants({ variant: "default" })}>
        Return to home
      </Link>
    </StatusPage>
  );
}
