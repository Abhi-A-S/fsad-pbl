import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Outlet } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext.jsx';
import { LibraryProvider } from './context/LibraryContext.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import PublicRoute from './components/PublicRoute.jsx';
import AppLayout from './layouts/AppLayout.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import LibraryPage from './pages/LibraryPage.jsx';
import PaperDetailPage from './pages/PaperDetailPage.jsx';
import CollectionsPage from './pages/CollectionsPage.jsx';
import TopicsPage from './pages/TopicsPage.jsx';
import ImportDoiPage from './pages/ImportDoiPage.jsx';
import LoginPage from './pages/LoginPage.jsx';
import RegisterPage from './pages/RegisterPage.jsx';

const KnowledgeGraphPage = lazy(() => import('./pages/KnowledgeGraphPage.jsx'));

function GraphRouteFallback() {
  return (
    <div className="min-h-[60vh] flex flex-col items-center justify-center bg-[#fbfbf9] text-stone-800">
      <div className="flex flex-col items-center gap-3">
        <div className="h-10 w-10 rounded-lg bg-stone-900 text-stone-100 flex items-center justify-center font-serif text-xl font-semibold shadow-sm animate-pulse">
          RF
        </div>
        <div className="flex items-center gap-2 text-xs font-mono text-stone-500 uppercase tracking-wider">
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-stone-400 animate-ping" />
          <span>Loading Knowledge Graph...</span>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <LibraryProvider>
          <Routes>
            {/* Public routes (unauthenticated only, outside AppLayout) */}
            <Route element={<PublicRoute />}>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
            </Route>

            {/* Protected workspace routes (authenticated only, wrapped in AppLayout) */}
            <Route element={<ProtectedRoute />}>
              <Route
                element={
                  <AppLayout>
                    <Outlet />
                  </AppLayout>
                }
              >
                <Route path="/" element={<DashboardPage />} />
                <Route path="/library" element={<LibraryPage />} />
                <Route path="/library/:id" element={<PaperDetailPage />} />
                <Route path="/collections" element={<CollectionsPage />} />
                <Route path="/collections/:id" element={<CollectionsPage />} />
                <Route path="/topics" element={<TopicsPage />} />
                <Route path="/topics/:id" element={<TopicsPage />} />
                <Route
                  path="/graph"
                  element={
                    <Suspense fallback={<GraphRouteFallback />}>
                      <KnowledgeGraphPage />
                    </Suspense>
                  }
                />
                <Route
                  path="/graph/:id"
                  element={
                    <Suspense fallback={<GraphRouteFallback />}>
                      <KnowledgeGraphPage />
                    </Suspense>
                  }
                />
                <Route path="/import" element={<ImportDoiPage />} />
              </Route>
            </Route>

            {/* Catch-all route */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </LibraryProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

