
import React from 'react'
import ReactDOM from 'react-dom/client';
import './index.css';
import { BrowserRouter } from 'react-router-dom';
import App, { preloadRoute } from './App.jsx'
import { AuthProvider } from './components/AuthContext.jsx';


function start() {
  ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </React.StrictMode>
  );
}

// Load the current page's code first so the pre-built HTML is swapped straight
// for the live page. Start either way if that download fails.
preloadRoute(window.location.pathname).then(start, start);
