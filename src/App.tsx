import { Component, Suspense, lazy, useEffect, type ErrorInfo, type ReactNode } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppProvider } from '@/store/AppStore';
import { UiPrefsProvider } from '@/store/UiPrefs';
import { AppShell } from '@/components/AppShell';
import { TourProvider } from '@/components/GuidedDemo';
import { Button, Spinner } from '@/components/ui';

const CommandCenter = lazy(() => import('@/pages/CommandCenter'));
const GlobalIntelligence = lazy(() => import('@/pages/GlobalIntelligence'));
const StrategyIntelligence = lazy(() => import('@/pages/StrategyIntelligence'));
const MarketIntelligence = lazy(() => import('@/pages/MarketIntelligence'));
const Portfolio = lazy(() => import('@/pages/Portfolio'));
const ProjectDetail = lazy(() => import('@/pages/ProjectDetail'));
const ScenarioLab = lazy(() => import('@/pages/ScenarioLab'));
const ScenarioEditor = lazy(() => import('@/pages/ScenarioEditor'));
const ScenarioCompare = lazy(() => import('@/pages/ScenarioCompare'));
const DecisionStudio = lazy(() => import('@/pages/DecisionStudio'));
const DecisionDetail = lazy(() => import('@/pages/DecisionDetail'));
const BpDecisionLab = lazy(() => import('@/pages/BpDecisionLab'));
const Emissions = lazy(() => import('@/pages/Emissions'));
const Reports = lazy(() => import('@/pages/Reports'));
const Activity = lazy(() => import('@/pages/Activity'));
const DataSources = lazy(() => import('@/pages/DataSources'));

function RouteFallback() {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-2 text-muted" role="status" aria-live="polite">
      <Spinner size={18} />
      <span className="text-[12px]">Loading view…</span>
    </div>
  );
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [pathname]);
  return null;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Keep the error in the console for diagnosis; the fallback keeps the shell usable.
    console.error('EDI view error', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="card mx-auto mt-10 max-w-lg p-6 text-center">
          <p className="text-[15px] font-semibold text-ink">Something went wrong while rendering this view</p>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
            Your workspace data is stored locally and has not been changed. Reload the page, or return to the Command Center. If this keeps happening, reset the demo workspace from the sidebar.
          </p>
          <p className="tnum mt-2 text-[11px] text-faint">{this.state.error.message}</p>
          <div className="mt-4 flex justify-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => this.setState({ error: null })}>
              Try again
            </Button>
            <Button variant="primary" size="sm" onClick={() => window.location.reload()}>
              Reload
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <AppProvider>
      <UiPrefsProvider>
        <HashRouter>
          <TourProvider>
            <ScrollToTop />
            <AppErrorBoundary>
              <Routes>
                <Route element={<AppShell />}>
                  <Route
                    path="/"
                    element={
                      <Suspense fallback={<RouteFallback />}>
                        <CommandCenter />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/intelligence"
                    element={
                      <Suspense fallback={<RouteFallback />}>
                        <GlobalIntelligence />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/strategy"
                    element={
                      <Suspense fallback={<RouteFallback />}>
                        <StrategyIntelligence />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/market"
                    element={
                      <Suspense fallback={<RouteFallback />}>
                        <MarketIntelligence />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/portfolio"
                    element={
                      <Suspense fallback={<RouteFallback />}>
                        <Portfolio />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/portfolio/:projectId"
                    element={
                      <Suspense fallback={<RouteFallback />}>
                        <ProjectDetail />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/scenario-lab"
                    element={
                      <Suspense fallback={<RouteFallback />}>
                        <ScenarioLab />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/scenario-lab/compare"
                    element={
                      <Suspense fallback={<RouteFallback />}>
                        <ScenarioCompare />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/scenario-lab/:scenarioId"
                    element={
                      <Suspense fallback={<RouteFallback />}>
                        <ScenarioEditor />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/decision-lab"
                    element={
                      <Suspense fallback={<RouteFallback />}>
                        <BpDecisionLab />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/decisions"
                    element={
                      <Suspense fallback={<RouteFallback />}>
                        <DecisionStudio />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/decisions/:decisionId"
                    element={
                      <Suspense fallback={<RouteFallback />}>
                        <DecisionDetail />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/emissions"
                    element={
                      <Suspense fallback={<RouteFallback />}>
                        <Emissions />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/reports"
                    element={
                      <Suspense fallback={<RouteFallback />}>
                        <Reports />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/activity"
                    element={
                      <Suspense fallback={<RouteFallback />}>
                        <Activity />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/sources"
                    element={
                      <Suspense fallback={<RouteFallback />}>
                        <DataSources />
                      </Suspense>
                    }
                  />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Route>
              </Routes>
            </AppErrorBoundary>
          </TourProvider>
        </HashRouter>
      </UiPrefsProvider>
    </AppProvider>
  );
}
