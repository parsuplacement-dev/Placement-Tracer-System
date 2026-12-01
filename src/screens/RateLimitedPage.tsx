import { useEffect, useState } from "react";
import { Clock3 } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { Button } from "../components/ui/button";
import StatusPage from "../components/ui/StatusPage";

interface RateLimitNavigationState {
  retryAfterSeconds: number;
  returnTo: string;
}

function isRateLimitNavigationState(
  value: unknown,
): value is RateLimitNavigationState {
  return (
    typeof value === "object" &&
    value !== null &&
    "retryAfterSeconds" in value &&
    typeof value.retryAfterSeconds === "number" &&
    Number.isSafeInteger(value.retryAfterSeconds) &&
    value.retryAfterSeconds > 0 &&
    "returnTo" in value &&
    typeof value.returnTo === "string" &&
    value.returnTo.startsWith("/") &&
    !value.returnTo.startsWith("//")
  );
}

export default function RateLimitedPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const navigationState = isRateLimitNavigationState(location.state)
    ? location.state
    : null;
  const [retryAt] = useState(
    () => Date.now() + (navigationState?.retryAfterSeconds ?? 0) * 1000,
  );
  const [now, setNow] = useState(Date.now());
  const secondsLeft = Math.max(0, Math.ceil((retryAt - now) / 1000));

  useEffect(() => {
    if (retryAt <= Date.now()) return;

    const timer = window.setInterval(() => {
      const currentTime = Date.now();
      setNow(currentTime);
      if (currentTime >= retryAt) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [retryAt]);

  return (
    <StatusPage
      code="429"
      title="Take a short pause"
      description="Too many requests were sent in a short time. This request was not processed. Wait before continuing; your existing information remains unchanged."
      icon={Clock3}
      tone="warning"
    >
      {navigationState ? (
        <Button
          type="button"
          disabled={secondsLeft > 0}
          onClick={() => navigate(navigationState.returnTo, { replace: true })}
        >
          {secondsLeft > 0
            ? `Please wait ${secondsLeft}s`
            : "Return to previous page"}
        </Button>
      ) : null}
    </StatusPage>
  );
}
