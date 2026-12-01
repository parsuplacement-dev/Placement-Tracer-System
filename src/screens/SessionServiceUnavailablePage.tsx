import { CircleAlert } from "lucide-react";
import { Button } from "../components/ui/button";
import StatusPage from "../components/ui/StatusPage";

export default function SessionServiceUnavailablePage() {
  return (
    <StatusPage
      code="503"
      title="We cannot check your session"
      description="The session service is unavailable. Refresh the page or try again later."
      icon={CircleAlert}
      tone="destructive"
    >
      <Button type="button" onClick={() => window.location.reload()}>
        Try again
      </Button>
    </StatusPage>
  );
}
