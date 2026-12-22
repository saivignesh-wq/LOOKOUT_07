import './desktopInit';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { WorkspaceErrorBoundary } from './components/WorkspaceErrorBoundary.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <WorkspaceErrorBoundary scope="app" label="LOOKOUT">
    <App />
  </WorkspaceErrorBoundary>
);
