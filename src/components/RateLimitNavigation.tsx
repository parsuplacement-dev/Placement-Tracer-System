import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";

export default function RateLimitNavigation() {
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const originalFetch = window.fetch.bind(window);
    let redirected = false;

    const monitoredFetch: typeof window.fetch = async (...args) => {
      const response = await originalFetch(...args);
      const [input] = args;

      if (
        redirected ||
        response.status !== 429 ||
        location.pathname.startsWith("/rate-limited")
      ) {
        return response;
      }

      const requestUrl = new URL(
        input instanceof Request ? input.url : String(input),
        window.location.href,
      );
      if (
        requestUrl.origin !== window.location.origin ||
        !requestUrl.pathname.startsWith("/api/")
      ) {
        return response;
      }

      const retryAfter = Number(response.headers.get("Retry-After"));
      const retryAfterSeconds =
        Number.isSafeInteger(retryAfter) && retryAfter > 0 ? retryAfter : 60;

      redirected = true;
      navigate("/rate-limited", {
        replace: true,
        state: {
          retryAfterSeconds,
          returnTo: `${location.pathname}${location.search}${location.hash}`,
        },
      });

      return response;
    };

    window.fetch = monitoredFetch;
    return () => {
      if (window.fetch === monitoredFetch) window.fetch = originalFetch;
    };
  }, [location.hash, location.pathname, location.search, navigate]);

  return null;
}
