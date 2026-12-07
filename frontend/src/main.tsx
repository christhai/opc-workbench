import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import App from './App';
import { PluginsProvider } from './plugins';
import './styles/global.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HashRouter>
      <PluginsProvider>
        <App />
      </PluginsProvider>
    </HashRouter>
  </React.StrictMode>
);
