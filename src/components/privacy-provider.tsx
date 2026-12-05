"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { fetchWithPasskeyRetry } from "@/lib/auth/passkey-client";

interface PrivacyContextValue {
  privacyMode: boolean;
  togglePrivacy: () => Promise<void>;
  setPrivacyModeLocal: (value: boolean) => void;
}

const PrivacyContext = createContext<PrivacyContextValue>({
  privacyMode: false,
  togglePrivacy: async () => {},
  setPrivacyModeLocal: () => {},
});

export function PrivacyProvider({ children }: { children: ReactNode }) {
  const [privacyMode, setPrivacyMode] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/settings", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { settings?: { privacyMode?: boolean } } | null) => {
        if (active && data?.settings?.privacyMode !== undefined) {
          setPrivacyMode(Boolean(data.settings.privacyMode));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const togglePrivacy = useCallback(async () => {
    const next = !privacyMode;
    setPrivacyMode(next);
    try {
      const response = await fetchWithPasskeyRetry("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ privacyMode: next }),
      });
      if (!response.ok) {
        throw new Error("Could not save privacy mode");
      }
      toast.success(next ? "Privacy Mode enabled" : "Privacy Mode disabled");
    } catch {
      setPrivacyMode(!next);
      toast.error("Could not save privacy mode");
    }
  }, [privacyMode]);

  const setPrivacyModeLocal = useCallback((value: boolean) => {
    setPrivacyMode(value);
  }, []);

  return (
    <PrivacyContext.Provider
      value={{ privacyMode, togglePrivacy, setPrivacyModeLocal }}
    >
      {children}
    </PrivacyContext.Provider>
  );
}

export function usePrivacy(): PrivacyContextValue {
  return useContext(PrivacyContext);
}
