'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient, clearLegacyAuthStorage, setAccessToken, getAccessToken, refreshAuthToken, getErrorMessage } from '../lib/api-client';

export type RoleType =
  | 'SUPER_ADMIN'
  | 'SALESPERSON'
  | 'PENDING_REVIEWER'
  | 'APPROVAL_OFFICER'
  | 'MANAGEMENT'
  | 'FOLLOWUP_EXECUTIVE'
  | 'BILLING_EXECUTIVE';

export interface UserProfile {
  id: string;
  employeeCode: string;
  email: string;
  firstName: string;
  lastName: string;
  phoneNumber?: string;
  role: RoleType;
  extraPermissions?: string[];
  isActive: boolean;
  isAcceptingLeads?: boolean;
  totpEnabled?: boolean;
}

export interface LoginLocationPayload {
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  locationError?: string;
}

export interface LoginResult {
  success: boolean;
  error?: string;
  mfaRequired?: boolean;
  mfaToken?: string;
  mfaExpiresInSeconds?: number;
  maskedEmail?: string;
  isLocked?: boolean;
  lockoutUntil?: string;
  remainingSeconds?: number;
  lockoutCycle?: number;
  remainingAttempts?: number;
  geofenceError?:
    | 'GeofenceLocationRequired'
    | 'GeofenceOutsideRadius'
    | 'GeofenceLowAccuracy'
    | 'GeofenceUntrustedNetwork'
    | 'GeofenceConfigurationInvalid';
  distanceMeters?: number | null;
  radiusMeters?: number;
  officeName?: string;
  accuracyMeters?: number | null;
  maxAccuracyMeters?: number;
}

interface AuthContextType {
  user: UserProfile | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string, location?: LoginLocationPayload) => Promise<LoginResult>;
  verifyMfaLogin: (mfaToken: string, code: string) => Promise<LoginResult>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  getPanelRoute: (role?: RoleType) => string;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function getPanelRoute(role?: RoleType): string {
  switch (role) {
    case 'SUPER_ADMIN':
      return '/admin';
    case 'SALESPERSON':
      return '/sales';
    case 'PENDING_REVIEWER':
      return '/approval';
    case 'APPROVAL_OFFICER':
      return '/approval';
    case 'MANAGEMENT':
      return '/management';
    case 'FOLLOWUP_EXECUTIVE':
      return '/sales/customer-care';
    case 'BILLING_EXECUTIVE':
      return '/billing';
    default:
      return '/login';
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // Strictly in-memory auth state: on page reload, silently restore session via HttpOnly refresh cookie + /auth/me
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const router = useRouter();

  const refreshUser = useCallback(async () => {
    clearLegacyAuthStorage();
    let token = getAccessToken();
    if (!token) {
      try {
        token = await refreshAuthToken();
      } catch {
        setUser(null);
        setAccessToken(null);
        setIsLoading(false);
        return;
      }
    }

    if (!token) {
      setUser(null);
      setAccessToken(null);
      setIsLoading(false);
      return;
    }

    try {
      const res = await apiClient.get('/auth/me');
      setUser(res.data);
    } catch (err: any) {
      // Only clear credentials if backend explicitly reports 401 unauthorized
      if (err?.response?.status === 401) {
        setUser(null);
        setAccessToken(null);
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    clearLegacyAuthStorage();
    refreshUser();
  }, [refreshUser]);

  const login = async (
    email: string,
    password: string,
    location?: LoginLocationPayload,
  ): Promise<LoginResult> => {
    try {
      const payload: Record<string, any> = { email, password };
      if (location) {
        if (typeof location.latitude === 'number') payload.latitude = location.latitude;
        if (typeof location.longitude === 'number') payload.longitude = location.longitude;
        if (typeof location.accuracyMeters === 'number') payload.accuracyMeters = location.accuracyMeters;
        if (location.locationError) payload.locationError = location.locationError;
      }

      const res = await apiClient.post('/auth/login', payload);
      if (res.data?.mfaRequired && res.data?.mfaToken) {
        return {
          success: false,
          mfaRequired: true,
          mfaToken: res.data.mfaToken,
          mfaExpiresInSeconds: res.data.expiresInSeconds,
          maskedEmail: res.data.maskedEmail,
        };
      }

      const { accessToken, user: loggedUser } = res.data;

      setAccessToken(accessToken);
      setUser(loggedUser);
      setIsLoading(false);

      const targetPath = getPanelRoute(loggedUser.role);
      router.replace(targetPath);
      return { success: true };
    } catch (err: any) {
      const responseData = err.response?.data;
      const isLocked =
        err.response?.status === 423 ||
        responseData?.error === 'AccountLocked' ||
        responseData?.statusCode === 423;

      const geoErr =
        responseData?.error === 'GeofenceLocationRequired' ||
        responseData?.error === 'GeofenceOutsideRadius' ||
        responseData?.error === 'GeofenceLowAccuracy' ||
        responseData?.error === 'GeofenceUntrustedNetwork' ||
        responseData?.error === 'GeofenceConfigurationInvalid'
          ? responseData.error
          : undefined;

      return {
        success: false,
        error: getErrorMessage(err),
        isLocked,
        lockoutUntil: responseData?.lockoutUntil,
        remainingSeconds: responseData?.remainingSeconds,
        lockoutCycle: responseData?.lockoutCycle,
        remainingAttempts: responseData?.remainingAttempts,
        geofenceError: geoErr,
        distanceMeters: responseData?.distanceMeters,
        radiusMeters: responseData?.radiusMeters,
        officeName: responseData?.officeName,
        accuracyMeters: responseData?.accuracyMeters,
        maxAccuracyMeters: responseData?.maxAccuracyMeters,
      };
    }
  };

  const verifyMfaLogin = async (mfaToken: string, code: string): Promise<LoginResult> => {
    try {
      const res = await apiClient.post('/auth/login/mfa', { mfaToken, code: code.trim() });
      const { accessToken, user: loggedUser } = res.data;

      setAccessToken(accessToken);
      setUser(loggedUser);
      setIsLoading(false);

      const targetPath = getPanelRoute(loggedUser.role);
      router.replace(targetPath);
      return { success: true };
    } catch (err: any) {
      const responseData = err.response?.data;
      const isLocked =
        err.response?.status === 423 ||
        responseData?.error === 'AccountLocked' ||
        responseData?.statusCode === 423;

      return {
        success: false,
        error: getErrorMessage(err),
        isLocked,
        lockoutUntil: responseData?.lockoutUntil,
      };
    }
  };

  const logout = async () => {
    try {
      await apiClient.post('/auth/logout', {});
    } catch {
      // Ignore network errors on logout
    } finally {
      setAccessToken(null);
      setUser(null);
      clearLegacyAuthStorage();
      router.push('/login');
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        isLoading,
        login,
        verifyMfaLogin,
        logout,
        refreshUser,
        getPanelRoute: (role) => getPanelRoute(role || user?.role),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
