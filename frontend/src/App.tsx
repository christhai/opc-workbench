import { Suspense } from 'react';
import { Routes, Route } from 'react-router-dom';
import AppShell from './components/AppShell';
import { enabledPlugins, usePlugins } from './plugins';
import HomePage from './pages/Home';
import TodosPage from './pages/Todos';
import PerformancePage from './pages/Performance';
import SettingsPage from './pages/Settings';
import PipelinePage from './pages/Pipeline';
import ProductsPage from './pages/Products';
import ProductLinePage from './pages/ProductLine';
import CheckinPage from './pages/Checkin';
import ReviewPage from './pages/Review';
import CeoPage from './pages/Ceo';
import IncomePage from './pages/Income';

export default function App() {
  const plugins = usePlugins();
  const active = enabledPlugins(plugins);
  return (
    <Suspense fallback={null}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/todos" element={<TodosPage />} />
          <Route path="/performance" element={<PerformancePage />} />
          <Route path="/checkin" element={<CheckinPage />} />
          <Route path="/review" element={<ReviewPage />} />
          <Route path="/products" element={<ProductsPage />} />
          <Route path="/products/:line" element={<ProductLinePage />} />
          <Route path="/pipeline" element={<PipelinePage />} />
          <Route path="/ceo" element={<CeoPage />} />
          <Route path="/income" element={<IncomePage />} />
          {active.map((p) => (
            <Route key={p.id} path={p.route} element={<p.Page />} />
          ))}
          <Route path="/settings" element={<SettingsPage />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
