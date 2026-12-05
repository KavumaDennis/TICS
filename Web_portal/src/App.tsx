import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { lazy, Suspense, useEffect } from 'react';
import { useAuthStore } from './store/authStore';
import ProtectedRoute from './components/ProtectedRoute';
import Layout from './components/Layout';

const LoginPage = lazy(() => import('./pages/LoginPage'));
const RegisterPage = lazy(() => import('./pages/RegisterPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const TravelerDetailPage = lazy(() => import('./pages/TravelerDetailPage'));
const TravelerManagementPage = lazy(() => import('./pages/TravelerManagementPage'));
const AssignPickupPage = lazy(() => import('./pages/AssignPickupPage'));
const DriversPage = lazy(() => import('./pages/DriversPage'));
const OperatorProfilePage = lazy(() => import('./pages/OperatorProfilePage'));
const DriverDetailPage = lazy(() => import('./pages/DriverDetailPage'));
const LiveOperationsPage = lazy(() => import('./pages/LiveOperationsPage'));
const LiveMapPage = lazy(() => import('./pages/LiveMapPage'));
const RideRequestsPage = lazy(() => import('./pages/RideRequestsPage'));
const RideHistoryPage = lazy(() => import('./pages/RideHistoryPage'));
const TravelRequestsPage = lazy(() => import('./pages/TravelRequestsPage'));
const RecoveryPlansPage = lazy(() => import('./pages/RecoveryPlansPage'));
const InboxPage = lazy(() => import('./pages/InboxPage'));
const DriverCompanionPage = lazy(() => import('./pages/DriverCompanionPage'));
const PublicTripSharePage = lazy(() => import('./pages/PublicTripSharePage'));
const PublicWrappedSharePage = lazy(() => import('./pages/PublicWrappedSharePage'));
const OperatorWrappedPage = lazy(() => import('./pages/OperatorWrappedPage'));
const OrganizationPage = lazy(() => import('./pages/OrganizationPage'));
const PaymentsEscrowPage = lazy(() => import('./pages/PaymentsEscrowPage'));
const ReviewsReputationPage = lazy(() => import('./pages/ReviewsReputationPage'));
const AdminApplicationsPage = lazy(() => import('./pages/AdminApplicationsPage'));

function RouteLoader() {
  return (
    <div className="flex min-h-[40vh] items-center justify-center" role="status" aria-live="polite">
      <div className="flex flex-col items-center gap-3">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" />
        <p className="font-sharetech text-xs text-ink-muted">Loading workspace…</p>
      </div>
    </div>
  );
}

function AppContent() {
  const { checkAuth, initialized, user, operator } = useAuthStore();
  useEffect(() => {
    checkAuth();
  }, []);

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
      <Suspense fallback={<RouteLoader />}>
        <Routes>
          <Route path="/login" element={user && operator ? <Navigate to="/dashboard" replace /> : <LoginPage />} />
          <Route path="/register" element={user && operator ? <Navigate to="/dashboard" replace /> : <RegisterPage />} />
          <Route path="/share/:token" element={<PublicTripSharePage />} />
          <Route path="/wrapped/:token" element={<PublicWrappedSharePage />} />
          <Route path="/wrapped" element={<ProtectedRoute><Layout><OperatorWrappedPage /></Layout></ProtectedRoute>} />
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
          <Route path="/inbox" element={<ProtectedRoute><Layout><InboxPage /></Layout></ProtectedRoute>} />
          <Route path="/driver" element={<ProtectedRoute><Layout><DriverCompanionPage /></Layout></ProtectedRoute>} />
          <Route path="/payments" element={<ProtectedRoute><Layout><PaymentsEscrowPage /></Layout></ProtectedRoute>} />
          <Route path="/reviews" element={<ProtectedRoute><Layout><ReviewsReputationPage /></Layout></ProtectedRoute>} />
          <Route path="/organization" element={<ProtectedRoute><Layout><OrganizationPage /></Layout></ProtectedRoute>} />
          <Route path="/profile" element={<ProtectedRoute><Layout><OperatorProfilePage /></Layout></ProtectedRoute>} />
          <Route path="/admin/applications" element={<ProtectedRoute><Layout><AdminApplicationsPage /></Layout></ProtectedRoute>} />
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

export default function App() {
  return <AppContent />;
}
