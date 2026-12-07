import React from 'react';
import { Routes, Route, Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Search,
  PlusCircle,
  ClipboardList,
  BarChart3,
  Settings,
  LogOut,
  ChevronRight,
  ChevronLeft,
  ShieldCheck,
  Building,
  TrendingUp,
  Menu,
  Users,
  Sun,
  Moon,
  Landmark,
  KeyRound,
} from 'lucide-react';

import api, { clearAuthStorage } from './api';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import SchoolSearch from './pages/SchoolDirectory';
import NewProposal from './pages/ProposalForm';
import MyProposals from './pages/ProposalsList';
import StrategicPlanning from './pages/StrategicPlanning';
import AiControlCenter from './pages/AiControlPanel';
import Forecaster from './pages/Forecaster';
import SchoolProfile from './pages/SchoolProfile';
import DataManagement from './pages/DataManagement';
import PrincipalManagement from './pages/PrincipalManagement';
import AccountSettings from './pages/AccountSettings';

const THEME_STORAGE_KEY = 'shikshaguard_theme';

const NAV_GROUPS = [
  {
    id: 'monitoring',
    label: 'Monitoring',
    items: [
      { path: '/', label: 'Overview', icon: <LayoutDashboard size={17} />, roles: ['admin', 'principal'] },
      { path: '/search', label: 'School Search', icon: <Search size={17} />, roles: ['admin'] },
      { path: '/school-profile', label: 'Risk Profiler', icon: <Building size={17} />, roles: ['admin'] },
    ],
  },
  {
    id: 'proposals',
    label: 'Proposals',
    items: [
      { path: '/new-proposal', label: 'New Proposal', icon: <PlusCircle size={17} />, roles: ['principal'] },
      { path: '/proposals', label: 'Proposals', icon: <ClipboardList size={17} />, roles: ['admin', 'principal'] },
    ],
  },
  {
    id: 'intelligence',
    label: 'Intelligence',
    items: [
      { path: '/planning', label: 'Strategic Planning', icon: <BarChart3 size={17} />, roles: ['admin'] },
      { path: '/forecaster', label: 'AI Forecaster', icon: <TrendingUp size={17} />, roles: ['admin'] },
    ],
  },
  {
    id: 'admin',
    label: 'Administration',
    items: [
      { path: '/principals', label: 'Principal Management', icon: <Users size={17} />, roles: ['admin'] },
      { path: '/data', label: 'Dataset & Models', icon: <Settings size={17} />, roles: ['admin'] },
      { path: '/ai-control', label: 'AI Control', icon: <ShieldCheck size={17} />, roles: ['admin'] },
    ],
  },
];

const GovTopBar = ({ theme, onToggleTheme }) => {
  const isDark = theme === 'dark';
  return (
    <header className="gov-header-chrome" role="banner">
      <div className="gov-tricolor-bar" aria-hidden="true" />
      <div className="gov-topbar">
        <div className="gov-topbar-left">
          <Landmark size={15} color="var(--accent-blue)" style={{ flexShrink: 0 }} />
          <span className="gov-ministry-tag">Ministry of Education • Dept. of School Education</span>
          <span className="gov-scheme-divider" aria-hidden="true" />
          <span className="gov-scheme-tag">Samagra Shiksha BAV Portal</span>
        </div>
        <div className="gov-topbar-right">
          <span className="gov-portal-pill">UDISE+ Integrated</span>
          <button
            type="button"
            className="theme-toggle-btn"
            onClick={onToggleTheme}
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          >
            {isDark ? <Sun size={14} color="var(--accent-amber)" /> : <Moon size={14} color="var(--accent-blue)" />}
            <span>{isDark ? 'Light Mode' : 'Dark Mode'}</span>
          </button>
        </div>
      </div>
    </header>
  );
};

const MobileHeader = ({ mobileMenuOpen, onToggleMenu, onLogout }) => (
  <div className="mobile-header">
    <div className="mobile-header-logo">
      <img src="/SG.png" alt="ShikshaGuard" style={{ width: '28px', height: '28px', objectFit: 'contain' }} />
      <span>ShikshaGuard</span>
    </div>
    <div className="mobile-header-actions">
      <button
        type="button"
        className="mobile-logout-btn"
        onClick={onLogout}
        aria-label="Sign out"
        title="Sign out"
      >
        <LogOut size={17} />
      </button>
      <button
        type="button"
        className="mobile-menu-btn"
        onClick={onToggleMenu}
        aria-label="Toggle menu"
      >
        {mobileMenuOpen ? '✕' : '☰'}
      </button>
    </div>
  </div>
);

const Sidebar = ({ user, onLogout }) => {
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(false);
  const role = user?.role || 'principal';
  const roleTitle = role === 'admin' ? 'Administrator' : 'Principal';
  const identityDetail =
    user?.fullName || (user?.school ? `UDISE ${user.school}` : role === 'admin' ? 'Central Governance Unit' : 'Registered School');

  return (
    <>
      <MobileHeader
        mobileMenuOpen={mobileMenuOpen}
        onToggleMenu={() => setMobileMenuOpen((prev) => !prev)}
        onLogout={onLogout}
      />
      <aside className={`sidebar ${mobileMenuOpen ? 'mobile-open' : ''} ${sidebarCollapsed ? 'collapsed' : ''}`}>
        <div className="sidebar-brand">
          <div className="brand-lockup">
            <div className="brand-mark">
              <img src="/SG.png" alt="ShikshaGuard" style={{ width: '28px', height: '28px', objectFit: 'contain' }} />
            </div>
            <div>
              <span className="brand-title">ShikshaGuard</span>
              <span className="brand-subtitle">Samagra Shiksha</span>
            </div>
          </div>
          <button
            type="button"
            className="sidebar-toggle-btn"
            onClick={() => setSidebarCollapsed((prev) => !prev)}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label="Toggle sidebar"
          >
            {sidebarCollapsed ? <Menu size={17} /> : <ChevronLeft size={17} />}
          </button>
        </div>

        <nav className="sidebar-nav" aria-label="Primary navigation">
          {NAV_GROUPS.map((group) => {
            const visibleItems = group.items.filter((item) => item.roles.includes(role));
            if (visibleItems.length === 0) return null;
            return (
              <div className="nav-group" key={group.id}>
                <div className="nav-group-label">{group.label}</div>
                {visibleItems.map((item) => {
                  const isActive = location.pathname === item.path;
                  return (
                    <Link
                      key={item.path}
                      to={item.path}
                      title={item.label}
                      className={`nav-link ${isActive ? 'active' : ''}`}
                      aria-current={isActive ? 'page' : undefined}
                      onClick={() => setMobileMenuOpen(false)}
                    >
                      <div className="nav-link-label">
                        {item.icon}
                        <span>{item.label}</span>
                      </div>
                      {isActive && <ChevronRight size={14} className="nav-chevron" />}
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="role-card">
            <div className="role-label">Current Role</div>
            <div className="role-value">
              <span className="status-dot" />
              <span>{roleTitle}</span>
            </div>
            <div className="role-subtext" title={identityDetail}>
              {identityDetail}
            </div>
          </div>
          <Link
            to="/account"
            title="Account & Security"
            className={`nav-link ${location.pathname === '/account' ? 'active' : ''}`}
            aria-current={location.pathname === '/account' ? 'page' : undefined}
            onClick={() => setMobileMenuOpen(false)}
            style={{ marginBottom: '8px' }}
          >
            <div className="nav-link-label">
              <KeyRound size={16} />
              <span>Account &amp; Security</span>
            </div>
            {location.pathname === '/account' && <ChevronRight size={14} className="nav-chevron" />}
          </Link>
          <button
            type="button"
            onClick={onLogout}
            className="logout-button"
            title="Sign Out"
            aria-label="Sign Out"
          >
            <LogOut size={16} />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>
    </>
  );
};

const ProtectedRoute = ({ user, allowedRoles, children }) => {
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <Navigate to="/" replace />;
  }
  return children;
};

function readStoredUser() {
  const token = localStorage.getItem('token');
  const role = localStorage.getItem('role');
  const school = localStorage.getItem('school_pseudocode');
  const fullName = localStorage.getItem('full_name');
  if (token && role) {
    return { role, school, fullName };
  }
  return null;
}

function readStoredTheme() {
  const saved = localStorage.getItem(THEME_STORAGE_KEY);
  return saved === 'light' ? 'light' : 'dark';
}

function App() {
  const [user, setUser] = React.useState(readStoredUser);
  const [theme, setTheme] = React.useState(readStoredTheme);
  const location = useLocation();
  const navigate = useNavigate();

  React.useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(THEME_STORAGE_KEY, theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#07090d' : '#0b3d91');
    }
  }, [theme]);

  const toggleTheme = React.useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  React.useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) {
      setUser(null);
      return;
    }

    let cancelled = false;
    api.get('/auth/me')
      .then((res) => {
        if (cancelled) return;
        const { role, full_name, school_pseudocode } = res.data;
        localStorage.setItem('role', role);
        if (full_name) localStorage.setItem('full_name', full_name);
        else localStorage.removeItem('full_name');
        if (school_pseudocode) localStorage.setItem('school_pseudocode', school_pseudocode);
        else localStorage.removeItem('school_pseudocode');
        setUser({ role, school: school_pseudocode, fullName: full_name });
      })
      .catch(() => {
        if (cancelled) return;
        clearAuthStorage();
        setUser(null);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    const onExpired = () => {
      setUser(null);
      if (location.pathname !== '/login') {
        navigate('/login', { replace: true });
      }
    };
    window.addEventListener('auth:expired', onExpired);
    return () => window.removeEventListener('auth:expired', onExpired);
  }, [location.pathname, navigate]);

  const handleLogin = (userData) => {
    setUser(userData);
    navigate('/', { replace: true });
  };

  const handleLogout = () => {
    clearAuthStorage();
    setUser(null);
    navigate('/login', { replace: true });
  };

  if (!user && location.pathname !== '/login') {
    return <Navigate to="/login" replace />;
  }

  const isLoginPage = location.pathname === '/login';

  return (
    <div className="app-container">
      <GovTopBar theme={theme} onToggleTheme={toggleTheme} />
      {user && !isLoginPage && <Sidebar user={user} onLogout={handleLogout} />}
      <main className={isLoginPage ? '' : 'main-content'} style={isLoginPage ? { width: '100%' } : undefined}>
        <Routes>
          <Route
            path="/login"
            element={user ? <Navigate to="/" replace /> : <Login onLoginSuccess={handleLogin} />}
          />
          <Route
            path="/"
            element={
              <ProtectedRoute user={user} allowedRoles={['admin', 'principal']}>
                <Dashboard />
              </ProtectedRoute>
            }
          />
          <Route
            path="/search"
            element={
              <ProtectedRoute user={user} allowedRoles={['admin']}>
                <SchoolSearch />
              </ProtectedRoute>
            }
          />
          <Route
            path="/new-proposal"
            element={
              <ProtectedRoute user={user} allowedRoles={['principal']}>
                <NewProposal />
              </ProtectedRoute>
            }
          />
          <Route
            path="/proposals"
            element={
              <ProtectedRoute user={user} allowedRoles={['admin', 'principal']}>
                <MyProposals />
              </ProtectedRoute>
            }
          />
          <Route
            path="/planning"
            element={
              <ProtectedRoute user={user} allowedRoles={['admin']}>
                <StrategicPlanning />
              </ProtectedRoute>
            }
          />
          <Route
            path="/forecaster"
            element={
              <ProtectedRoute user={user} allowedRoles={['admin']}>
                <Forecaster />
              </ProtectedRoute>
            }
          />
          <Route
            path="/school-profile"
            element={
              <ProtectedRoute user={user} allowedRoles={['admin']}>
                <SchoolProfile />
              </ProtectedRoute>
            }
          />
          <Route
            path="/principals"
            element={
              <ProtectedRoute user={user} allowedRoles={['admin']}>
                <PrincipalManagement />
              </ProtectedRoute>
            }
          />
          <Route
            path="/data"
            element={
              <ProtectedRoute user={user} allowedRoles={['admin']}>
                <DataManagement />
              </ProtectedRoute>
            }
          />
          <Route
            path="/ai-control"
            element={
              <ProtectedRoute user={user} allowedRoles={['admin']}>
                <AiControlCenter />
              </ProtectedRoute>
            }
          />
          <Route
            path="/account"
            element={
              <ProtectedRoute user={user} allowedRoles={['admin', 'principal']}>
                <AccountSettings
                  onProfileUpdated={(updated) => setUser((prev) => ({ ...(prev || {}), ...updated }))}
                />
              </ProtectedRoute>
            }
          />
          <Route path="*" element={<Navigate to={user ? '/' : '/login'} replace />} />
        </Routes>

        {user && !isLoginPage && (
          <footer className="gov-footer">
            <span>ShikshaGuard • Samagra Shiksha Budget Allocation &amp; Validation Portal</span>
            <span>UDISE+ Baseline &amp; SOR Norm Compliance Engine</span>
          </footer>
        )}
      </main>
    </div>
  );
}

export default App;
