import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Navigate, useLocation } from "react-router-dom";
import RouteLoadingState from "../components/ui/RouteLoadingState";
import SessionServiceUnavailablePage from "../screens/SessionServiceUnavailablePage";
import type { AuthUser } from "../../lib/auth/types";
import { needsSignupName } from "../../lib/auth/signup-name";

type AuthStatus = "loading" | "authenticated" | "anonymous" | "error";

type AuthContextValue = {
  status: AuthStatus;
  user: AuthUser | null;
  refresh: () => Promise<AuthUser | null>;
};

type AuthResponse = {
  success: boolean;
  data?: AuthUser;
};

const AuthContext = createContext<AuthContextValue | null>(null);

async function readSession(): Promise<{
  status: AuthStatus;
  user: AuthUser | null;
}> {
  try {
    const response = await fetch("/api/auth/me", { credentials: "include" });
    if (response.status === 401) return { status: "anonymous", user: null };
    if (!response.ok) throw new Error("Unable to verify the current session.");

    const result = (await response.json()) as AuthResponse;
    return result.success && result.data
      ? { status: "authenticated", user: result.data }
      : { status: "anonymous", user: null };
  } catch {
    return { status: "error", user: null };
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<AuthUser | null>(null);

  const refresh = useCallback(async () => {
    setStatus("loading");
    const session = await readSession();
    setUser(session.user);
    setStatus(session.status);
    return session.user;
  }, []);

  useEffect(() => {
    let active = true;
    void readSession().then((session) => {
      if (!active) return;
      setUser(session.user);
      setStatus(session.status);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <AuthContext.Provider value={{ status, user, refresh }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}

export function RequireUser({
  children,
  roles,
}: {
  children: ReactNode;
  roles?: string[];
}) {
  const { status, user } = useAuth();
  const location = useLocation();

  if (status === "loading") {
    return <RouteLoadingState message="Checking your session…" />;
  }
  if (status === "error") {
    return <SessionServiceUnavailablePage />;
  }
  if (!user)
    return <Navigate to="/signin" replace state={{ from: location }} />;
  if (needsSignupName(user)) {
    return <Navigate to="/signup" replace state={{ from: location }} />;
  }
  if (roles && !roles.includes(user.role)) {
    return <Navigate to="/unauthorized" replace />;
  }

  return children;
}
