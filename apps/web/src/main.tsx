import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import './index.css';
import { Layout } from './components/Layout.tsx';
import { TraceProvider } from './components/trace.tsx';
import { Dashboard } from './pages/Dashboard.tsx';
import { Connections } from './pages/Connections.tsx';
import { OidcTest } from './pages/OidcTest.tsx';
import { OAuth2Flows } from './pages/OAuth2.tsx';
import { SamlTest } from './pages/SamlTest.tsx';
import { RbacPage } from './pages/Rbac.tsx';
import { KerberosLab } from './pages/Kerberos.tsx';
import { ScimLab } from './pages/Scim.tsx';
import { TracePage } from './pages/Trace.tsx';
import { Tools } from './pages/Tools.tsx';
import { LabList, LabView } from './pages/Labs.tsx';
import { EntraAdmin } from './pages/Entra.tsx';
import { Lifecycle } from './pages/Lifecycle.tsx';
import { SignInDebugger } from './pages/Debugger.tsx';
import { FlowDesigner } from './pages/FlowDesigner.tsx';

function NotFound() {
  return (
    <div className="card card-b text-center">
      <h1 className="h1">Page not found</h1>
      <p className="muted mt-2">
        <a className="text-indigo-600 underline" href="/">
          Back to the dashboard
        </a>
      </p>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <TraceProvider>
        <Layout>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/connections" element={<Connections />} />
            <Route path="/entra" element={<EntraAdmin />} />
            <Route path="/test/oidc" element={<OidcTest />} />
            <Route path="/test/oauth2" element={<OAuth2Flows />} />
            <Route path="/test/saml" element={<SamlTest />} />
            <Route path="/rbac" element={<RbacPage />} />
            <Route path="/lifecycle" element={<Lifecycle />} />
            <Route path="/kerberos" element={<KerberosLab />} />
            <Route path="/scim-lab" element={<ScimLab />} />
            <Route path="/trace" element={<TracePage />} />
            <Route path="/tools" element={<Tools />} />
            <Route path="/debug" element={<SignInDebugger />} />
            <Route path="/flows" element={<FlowDesigner />} />
            <Route path="/labs" element={<LabList />} />
            <Route path="/labs/:id" element={<LabView />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Layout>
      </TraceProvider>
    </BrowserRouter>
  </StrictMode>,
);
