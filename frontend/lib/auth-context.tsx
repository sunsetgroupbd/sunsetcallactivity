"use client";

import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { User } from "@/types";
import { api, getAccessToken, setAccessToken, SESSION_EXPIRED_EVENT } from "@/lib/api";

/** Shown once on the login page after a forced sign-out. */
export const LOGOUT_REASON_KEY = "sunset_logout_reason";

interface AuthContextType {
  user: User | null;
  loading: boolean;
  isAdmin: boolean;
  isSubAdmin: boolean;
  isSuperAdmin: boolean;
  isTL: boolean;
  isCO: boolean;
  canSupervise: boolean;
  /** Sub admins can do everything except delete. */
  canDelete: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const router = useRouter();

  const fetchCurrentUser = useCallback(async () => {
    try {
      const u = await api.auth.me();
      setUser(u);
    } catch {
      // If /me fails, attempt refresh via cookie
      try {
        await api.auth.refresh();
        const refreshed = await api.auth.me();
        setUser(refreshed);
      } catch {
        setUser(null);
        setAccessToken(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  // A signed-in user whose session the server refuses (password changed here or by admin,
  // on this or another device) goes straight to the login page.
  const userRef = useRef<User | null>(null);
  useEffect(() => {
    userRef.current = user;
  }, [user]);
  useEffect(() => {
    const onExpired = () => {
      if (!userRef.current) return;
      userRef.current = null;
      setUser(null);
      setAccessToken(null);
      try {
        sessionStorage.setItem(LOGOUT_REASON_KEY, "Your session has ended because your password was changed. Please log in again.");
      } catch {
        // ignore storage restrictions
      }
      router.replace("/login");
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, [router]);

  useEffect(() => {
    const token = getAccessToken();
    if (token) {
      fetchCurrentUser();
    } else {
      // Still attempt refresh via httpOnly cookie
      fetchCurrentUser();
    }
  }, [fetchCurrentUser]);

  const login = async (username: string, password: string) => {
    setLoading(true);
    try {
      await api.auth.login(username, password);
      const u = await api.auth.me();
      setUser(u);
    } finally {
      setLoading(false);
    }
  };

  const logout = async () => {
    try {
      await api.auth.logout();
    } catch {
      // Continue client logout even if backend failed
    } finally {
      setUser(null);
      setAccessToken(null);
      router.push("/login");
    }
  };

  const refreshUser = async () => {
    try {
      const u = await api.auth.me();
      setUser(u);
    } catch {
      // Ignore
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isAdmin: user?.role === "admin" || user?.role === "sub_admin",
        isSubAdmin: user?.role === "sub_admin",
        isSuperAdmin: user?.role === "admin",
        isTL: user?.role === "tl",
        isCO: user?.role === "co",
        canSupervise: user?.role === "admin" || user?.role === "sub_admin" || user?.role === "tl",
        canDelete: !!user && user.role !== "sub_admin",
        login,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
