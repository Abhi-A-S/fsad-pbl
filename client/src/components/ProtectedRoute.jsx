import React from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import LoadingState from './ui/LoadingState.jsx';

/**
 * Route guard for authenticated sections of the application.
 * - Displays a minimal archival loading screen while session restoration is pending.
 * - Redirects unauthenticated visitors to /login, preserving requested location in state.
 * - Renders nested route components via <Outlet /> when authenticated.
 */
export default function ProtectedRoute() {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[var(--rf-bg-canvas)] text-[var(--rf-ink-primary)] px-4">
        <div className="flex flex-col items-center gap-4">
          <div className="h-10 w-10 rounded-[var(--rf-radius-card)] bg-[var(--rf-ink-primary)] text-[var(--rf-bg-surface)] flex items-center justify-center font-serif text-xl font-semibold shadow-[var(--rf-shadow-card)]">
            RF
          </div>
          <LoadingState compact label="Verifying session..." />
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <Outlet />;
}
