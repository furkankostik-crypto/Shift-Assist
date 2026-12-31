import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { MotionConfig } from 'framer-motion';
import Layout from './components/Layout';
import CalendarPage from './pages/CalendarPage';

const LeavePlannerPage = lazy(() => import('./pages/LeavePlannerPage'));
const HolidaysPage = lazy(() => import('./pages/HolidaysPage'));
const PatternsPage = lazy(() => import('./pages/PatternsPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));

const routeFallback = (
  <div className="flex-1 bg-background p-4 space-y-3 animate-pulse">
    <div className="h-7 w-40 rounded-xl bg-slate-200 dark:bg-slate-800" />
    <div className="h-24 w-full rounded-2xl bg-slate-200/80 dark:bg-slate-800/70" />
    <div className="h-24 w-full rounded-2xl bg-slate-200/70 dark:bg-slate-800/60" />
    <div className="h-24 w-full rounded-2xl bg-slate-200/60 dark:bg-slate-800/50" />
  </div>
);

function App() {
  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Layout />}>
            <Route index element={<CalendarPage />} />
            <Route
              path="leave-planner"
              element={
                <Suspense fallback={routeFallback}>
                  <LeavePlannerPage />
                </Suspense>
              }
            />
            <Route
              path="holidays"
              element={
                <Suspense fallback={routeFallback}>
                  <HolidaysPage />
                </Suspense>
              }
            />
            <Route
              path="patterns"
              element={
                <Suspense fallback={routeFallback}>
                  <PatternsPage />
                </Suspense>
              }
            />
            <Route
              path="settings"
              element={
                <Suspense fallback={routeFallback}>
                  <SettingsPage />
                </Suspense>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </MotionConfig>
  );
}

export default App;
