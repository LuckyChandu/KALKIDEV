import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost } from "@/lib/api";
import type { LoginResponse, UserOut } from "@/lib/types";

// The session is an httpOnly cookie set by the backend — nothing token-shaped lives here.
export const fetchMe = () => apiGet<UserOut>("/auth/me");
export const loginRequest = async (email: string, password: string): Promise<UserOut> => {
  const res = await apiPost<LoginResponse>("/auth/login", { email, password });
  return res.user;
};
export const logoutRequest = () => apiPost<{ ok: boolean }>("/auth/logout");

export function useMe() {
  return useQuery({ queryKey: ["me"], queryFn: fetchMe, retry: false, staleTime: 5 * 60_000 });
}

export function useHasPermission() {
  const { data: me } = useMe();
  return (perm: string) => (me ? me.permissions.includes(perm) : false);
}

export function useLogout() {
  const qc = useQueryClient();
  return async () => {
    try {
      await logoutRequest();
    } finally {
      qc.clear();
    }
  };
}
