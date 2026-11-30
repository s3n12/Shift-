import type { ReactNode } from 'react';
import { useAuth } from '../context/AuthContext.tsx';

interface ProtectedRouteProps {
  children: ReactNode;
  fallback: ReactNode;
}

export function ProtectedRoute({ children, fallback }: ProtectedRouteProps) {
  const { user, loading, passwordResetPending } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FAF8F5] flex items-center justify-center">
        <div className="text-center space-y-3">
          <p className="font-display text-2xl font-semibold tracking-tight text-[#1E293B]">
            Shift
          </p>
          <p className="text-xs text-[#64748B]">Loading your workspace...</p>
        </div>
      </div>
    );
  }

  if (!user || passwordResetPending) {
    return <>{fallback}</>;
  }

  return <>{children}</>;
}
