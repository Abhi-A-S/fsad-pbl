import React from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import LoadingState from './ui/LoadingState.jsx';

/**
 * Route guard for public-only routes (e.g. /login, /register).
 * - Displays a minimal archival loading screen while session restoration is pending.
 * - Redirects authenticated users to their originally intended destination or /.
 * - Renders nested public routes via <Outlet /> when unauthenticated.
 */
export default function PublicRoute() {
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

  if (user) {
    const destination = location.state?.from?.pathname || '/';
    return <Navigate to={destination} replace />;
  }

  return <Outlet />;
}
