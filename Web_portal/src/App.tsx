import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useEffect } from 'react';
import { useAuthStore } from './store/authStore';
import ProtectedRoute from './components/ProtectedRoute';
import Layout from './components/Layout';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import DashboardPage from './pages/DashboardPage';
import TravelerDetailPage from './pages/TravelerDetailPage';
import TravelerManagementPage from './pages/TravelerManagementPage';
import AssignPickupPage from './pages/AssignPickupPage';
import DriversPage from './pages/DriversPage';
import OperatorProfilePage from './pages/OperatorProfilePage';
import DriverDetailPage from './pages/DriverDetailPage';
import LiveOperationsPage from './pages/LiveOperationsPage';
import LiveMapPage from './pages/LiveMapPage';
import RideRequestsPage from './pages/RideRequestsPage';
import RideHistoryPage from './pages/RideHistoryPage';
import TravelRequestsPage from './pages/TravelRequestsPage';
import RecoveryPlansPage from './pages/RecoveryPlansPage';
function AppContent() {
  const { checkAuth, initialized, user, operator } = useAuthStore();
  useEffect(() => { checkAuth(); }, []);
  if (!initialized) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-navy-900">
        <div className="flex flex-col items-center gap-4" role="status" aria-live="polite">
          <div className="flex h-12 w-12 animate-pulse-dot items-center justify-center rounded-full border border-brand-400/35 bg-brand-600 text-white">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 3l7 3v5c0 4.4-3 8.4-7 10-4-1.6-7-5.6-7-10V6l7-3z" strokeLinejoin="round" />
            </svg>
          </div>
          <p className="font-sharetech text-sm text-ink-muted">Connecting to your operator console…</p>
        </div>
      </div>
    );
  }
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={user && operator ? <Navigate to="/dashboard" replace /> : <LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/dashboard" element={<ProtectedRoute><Layout><DashboardPage /></Layout></ProtectedRoute>} />
        <Route path="/travelers/:id" element={<ProtectedRoute><Layout><TravelerDetailPage /></Layout></ProtectedRoute>} />
        <Route path="/assignments/new/:tripId" element={<ProtectedRoute><Layout><AssignPickupPage /></Layout></ProtectedRoute>} />
        <Route path="/drivers" element={<ProtectedRoute><Layout><DriversPage /></Layout></ProtectedRoute>} />
        <Route path="/drivers/:id" element={<ProtectedRoute><Layout><DriverDetailPage /></Layout></ProtectedRoute>} />
        <Route path="/travelers" element={<ProtectedRoute><Layout><TravelerManagementPage /></Layout></ProtectedRoute>} />
        <Route path="/live-map" element={<ProtectedRoute><Layout><LiveMapPage /></Layout></ProtectedRoute>} />
        <Route path="/ride-requests" element={<ProtectedRoute><Layout><RideRequestsPage /></Layout></ProtectedRoute>} />
        <Route path="/ride-history" element={<ProtectedRoute><Layout><RideHistoryPage /></Layout></ProtectedRoute>} />
        <Route path="/travel-requests" element={<ProtectedRoute><Layout><TravelRequestsPage /></Layout></ProtectedRoute>} />
        <Route path="/recovery" element={<ProtectedRoute><Layout><RecoveryPlansPage /></Layout></ProtectedRoute>} />
        <Route path="/live" element={<ProtectedRoute><Layout><LiveOperationsPage /></Layout></ProtectedRoute>} />
        <Route path="/profile" element={<ProtectedRoute><Layout><OperatorProfilePage /></Layout></ProtectedRoute>} />
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
export default function App() { return <AppContent />; }