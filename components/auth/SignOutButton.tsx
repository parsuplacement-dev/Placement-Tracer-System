"use client";

import { Button } from "@/components/ui/button";

import { useState } from "react";
import { useToast } from "@/components/ui/Toast";

export function SignOutButton() {
  const [isPending, setIsPending] = useState(false);
  const { showToast } = useToast();

  async function signOut() {
    setIsPending(true);

    try {
      const response = await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "include",
      });
      if (!response.ok) {
        throw new Error("Unable to sign out. Please try again.");
      }
      window.location.assign("/signin");
    } catch (error) {
      showToast({
        message:
          error instanceof Error
            ? error.message
            : "Unable to sign out. Please try again.",
        type: "error",
      });
    } finally {
      setIsPending(false);
    }
  }

  return (
    <Button
      type="button"
      variant="destructive"
      onClick={signOut}
      disabled={isPending}
      className="w-full"
    >
      {isPending ? "Signing out..." : "Sign Out"}
    </Button>
  );
}
