import React, { useEffect, useRef, useState } from 'react';
import { NavLink, Link, useLocation, useNavigate } from 'react-router-dom';
import {
  BookOpen,
  LayoutDashboard,
  FolderKanban,
  Tags,
  Share2,
  PlusCircle,
  LogOut,
  Loader2,
  Menu,
  X,
} from 'lucide-react';
import { useLibrary } from '../context/LibraryContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';

/**
 * Extracts 1-2 uppercase avatar initials from display name or email.
 */
function getInitials(displayName, email) {
  if (displayName && typeof displayName === 'string' && displayName.trim()) {
    const clean = displayName.replace(/[^a-zA-Z0-9\s]/g, '').trim();
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length === 1) {
      return parts[0].slice(0, 2).toUpperCase();
    }
    if (parts.length > 1) {
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }
  }
  if (email && typeof email === 'string' && email.trim()) {
    return email.trim().slice(0, 2).toUpperCase();
  }
  return 'RF';
}

function getRouteSectionTitle(pathname) {
  if (pathname === '/') return 'Dashboard';
  if (pathname.startsWith('/library/')) return 'Publication Dossier';
  if (pathname.startsWith('/library')) return 'Research Library';
  if (pathname.startsWith('/collections')) return 'Collections';
  if (pathname.startsWith('/topics')) return 'Topics';
  if (pathname.startsWith('/graph')) return 'Knowledge Graph';
  if (pathname.startsWith('/import')) return 'Import DOI';
  return 'Workspace';
}

function SidebarContent({
  navItems,
  collections,
  location,
  displayName,
  email,
  initials,
  isLoggingOut,
  logoutError,
  onLogout,
  onNavigate,
  headerAction,
}) {
  return (
    <div className="flex flex-col h-full bg-[var(--rf-bg-rail)] text-[var(--rf-ink-primary)]">
      {/* Brand */}
      <div className="px-5 py-5 border-b border-[var(--rf-border)] flex items-center justify-between gap-2">
        <Link
          to="/"
          onClick={onNavigate}
          className="flex items-center gap-2.5 rounded-[var(--rf-radius-control)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
        >
          <div className="h-8 w-8 rounded-[var(--rf-radius-control)] bg-[var(--rf-ink-primary)] text-[var(--rf-bg-surface)] flex items-center justify-center font-serif text-base font-semibold shadow-[var(--rf-shadow-card)]">
            RF
          </div>
          <div>
            <span className="font-serif text-lg font-semibold tracking-tight text-[var(--rf-ink-primary)] block leading-tight">
              ResearchForge
            </span>
            <span className="text-[11px] text-[var(--rf-text-muted)] block leading-tight">
              Scholarly Workspace
            </span>
          </div>
        </Link>
        {headerAction}
      </div>

      {/* Primary Navigation */}
      <div className="p-3.5 flex-1 overflow-y-auto space-y-6">
        <div>
          <div className="px-2.5 pb-1.5 text-[11px] font-medium text-[var(--rf-text-muted)]">
            Workspace
          </div>
          <nav aria-label="Workspace navigation" className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive =
                location.pathname === item.path ||
                (item.path !== '/' && location.pathname.startsWith(item.path));

              return (
                <NavLink
                  key={item.path}
                  to={item.path}
                  onClick={onNavigate}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex items-center justify-between px-2.5 py-2 text-sm rounded-[var(--rf-radius-control)] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)] ${
                    isActive
                      ? 'bg-[var(--rf-bg-surface)] text-[var(--rf-ink-primary)] font-semibold border border-[var(--rf-border)] shadow-[var(--rf-shadow-card)]'
                      : 'text-[var(--rf-text-secondary)] border border-transparent hover:bg-[var(--rf-bg-surface)]/70 hover:text-[var(--rf-ink-primary)] font-medium'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isActive ? 'text-[var(--rf-accent)]' : 'text-[var(--rf-text-muted)]'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{item.name}</span>
                  </span>
                  {item.count !== undefined && (
                    <span
                      className={`text-xs px-2 py-0.5 rounded-full font-mono ${
                        isActive
                          ? 'bg-[var(--rf-bg-subtle)] text-[var(--rf-ink-primary)] font-medium'
                          : 'bg-[var(--rf-bg-subtle)] text-[var(--rf-text-muted)]'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </NavLink>
              );
            })}
          </nav>
        </div>

        {/* Pinned Collections */}
        <div>
          <div className="px-2.5 pb-1.5 text-[11px] font-medium text-[var(--rf-text-muted)] flex items-center justify-between">
            <span>Pinned Collections</span>
            <Link
              to="/collections"
              onClick={onNavigate}
              aria-label="View all collections"
              className="p-1 -mr-1 rounded text-[var(--rf-text-muted)] hover:text-[var(--rf-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
            >
              <FolderKanban className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
          <div className="space-y-0.5">
            {collections.slice(0, 4).map((col) => {
              const colId = col.id || col._id;
              const paperCount = Array.isArray(col.papers) ? col.papers.length : 0;
              const isColActive = location.pathname === `/collections/${colId}`;

              return (
                <Link
                  key={colId}
                  to={`/collections/${colId}`}
                  onClick={onNavigate}
                  aria-current={isColActive ? 'page' : undefined}
                  className={`flex items-center justify-between px-2.5 py-1.5 text-xs rounded-[var(--rf-radius-control)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)] ${
                    isColActive
                      ? 'bg-[var(--rf-bg-surface)] text-[var(--rf-ink-primary)] font-semibold border border-[var(--rf-border)]'
                      : 'text-[var(--rf-text-secondary)] border border-transparent hover:bg-[var(--rf-bg-surface)]/70 hover:text-[var(--rf-ink-primary)]'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0 pr-2">
                    <span
                      className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                        isColActive ? 'bg-[var(--rf-accent)]' : 'bg-[var(--rf-border-strong)]'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{col.name}</span>
                  </span>
                  <span className="font-mono text-[11px] text-[var(--rf-text-muted)] shrink-0">
                    {paperCount}
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      </div>

      {/* User Profile & Sign Out */}
      <div className="p-3 border-t border-[var(--rf-border)] bg-[var(--rf-bg-surface)]/80">
        <div className="flex items-center gap-2.5">
          <div
            className="h-8 w-8 rounded-full bg-[var(--rf-ink-primary)] text-[var(--rf-bg-surface)] flex items-center justify-center font-serif text-xs font-semibold shrink-0 select-none"
            aria-label={`Avatar for ${displayName}`}
            title={displayName}
          >
            {initials}
          </div>

          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-[var(--rf-ink-primary)] truncate leading-tight">
              {displayName}
            </div>
            <div
              className="text-[11px] text-[var(--rf-text-muted)] truncate leading-tight mt-0.5"
              title={email}
            >
              {email}
            </div>
          </div>

          <button
            type="button"
            onClick={onLogout}
            disabled={isLoggingOut}
            title="Sign out"
            aria-label="Sign out"
            className="p-2 text-[var(--rf-text-muted)] hover:text-[var(--rf-ink-primary)] hover:bg-[var(--rf-bg-subtle)] rounded-[var(--rf-radius-control)] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
          >
            {isLoggingOut ? (
              <Loader2 className="h-4 w-4 animate-spin text-[var(--rf-text-secondary)]" aria-hidden="true" />
            ) : (
              <LogOut className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>

        {logoutError && (
          <div
            role="alert"
            className="mt-2 p-1.5 text-[11px] text-[var(--rf-danger)] bg-[var(--rf-danger-soft)] border border-[var(--rf-danger-border)] rounded-[var(--rf-radius-control)] text-center"
          >
            {logoutError}
          </div>
        )}
      </div>
    </div>
  );
}

export default function AppLayout({ children }) {
  const { papers, collections } = useLibrary();
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const menuButtonRef = useRef(null);
  const closeButtonRef = useRef(null);

  const displayName = user?.displayName?.trim() || user?.email?.split('@')[0] || 'Researcher';
  const email = user?.email || 'No email attached';
  const initials = getInitials(user?.displayName, user?.email);
  const sectionTitle = getRouteSectionTitle(location.pathname);

  // Close mobile drawer automatically on route navigation
  useEffect(() => {
    setMobileNavOpen(false);
  }, [location.pathname]);

  // Manage drawer Escape key, scroll locking, and focus transitions
  useEffect(() => {
    if (!mobileNavOpen) return undefined;

    closeButtonRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setMobileNavOpen(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
      menuButtonRef.current?.focus();
    };
  }, [mobileNavOpen]);

  const handleLogout = async () => {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    setLogoutError(null);

    try {
      await logout();
      navigate('/login', { replace: true });
    } catch (err) {
      setLogoutError(err.message || 'Logout encountered a server issue.');
      navigate('/login', { replace: true });
    } finally {
      setIsLoggingOut(false);
    }
  };

  const navItems = [
    { name: 'Dashboard', path: '/', icon: LayoutDashboard },
    { name: 'Library', path: '/library', icon: BookOpen, count: papers.length },
    { name: 'Collections', path: '/collections', icon: FolderKanban, count: collections.length },
    { name: 'Topics', path: '/topics', icon: Tags },
    { name: 'Knowledge Graph', path: '/graph', icon: Share2 },
    { name: 'Import DOI', path: '/import', icon: PlusCircle },
  ];

  return (
    <div className="flex min-h-screen bg-[var(--rf-bg-canvas)] text-[var(--rf-ink-primary)]">
      {/* Desktop Persistent Sidebar */}
      <aside
        aria-label="Primary sidebar"
        className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 md:left-0 border-r border-[var(--rf-border)] z-20"
      >
        <SidebarContent
          navItems={navItems}
          collections={collections}
          location={location}
          displayName={displayName}
          email={email}
          initials={initials}
          isLoggingOut={isLoggingOut}
          logoutError={logoutError}
          onLogout={handleLogout}
        />
      </aside>

      {/* Mobile Off-Canvas Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-[#14171A]/40 backdrop-blur-[1px]"
            aria-hidden="true"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside
            id="mobile-nav-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Workspace navigation drawer"
            className="relative w-72 max-w-[85vw] h-full border-r border-[var(--rf-border)] shadow-[var(--rf-shadow-modal)] z-10"
          >
            <SidebarContent
              navItems={navItems}
              collections={collections}
              location={location}
              displayName={displayName}
              email={email}
              initials={initials}
              isLoggingOut={isLoggingOut}
              logoutError={logoutError}
              onLogout={handleLogout}
              onNavigate={() => setMobileNavOpen(false)}
              headerAction={
                <button
                  ref={closeButtonRef}
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  aria-label="Close navigation menu"
                  className="p-2 rounded-[var(--rf-radius-control)] text-[var(--rf-text-muted)] hover:text-[var(--rf-ink-primary)] hover:bg-[var(--rf-bg-surface)]/70 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              }
            />
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="md:pl-64 flex-1 flex flex-col min-w-0">
        <header className="h-14 border-b border-[var(--rf-border)] bg-[var(--rf-bg-surface)]/90 backdrop-blur-xs sticky top-0 z-10 px-4 md:px-8 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              ref={menuButtonRef}
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileNavOpen}
              aria-controls="mobile-nav-drawer"
              className="md:hidden p-2 -ml-1.5 rounded-[var(--rf-radius-control)] text-[var(--rf-text-secondary)] hover:text-[var(--rf-ink-primary)] hover:bg-[var(--rf-bg-subtle)] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>

            <div className="flex items-center gap-2 text-xs min-w-0">
              <span className="font-serif font-semibold text-[var(--rf-ink-primary)] md:hidden truncate">
                ResearchForge
              </span>
              <span className="text-[var(--rf-border-strong)] md:hidden" aria-hidden="true">
                /
              </span>
              <span className="text-[var(--rf-text-secondary)] font-medium truncate">
                {sectionTitle}
              </span>
            </div>
          </div>
        </header>

        <main className="flex-1 px-4 py-6 md:p-8 max-w-6xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
