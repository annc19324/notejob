import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import Login from './components/Login';
import Register from './components/Register';
import ForgotPassword from './components/ForgotPassword';
import Board from './components/Board';
import SheetPage from './components/SheetPage';
import InviteJoin from './components/InviteJoin';
import { CollaborationProvider } from './context/CollaborationContext';
import LiveCursorsOverlay from './components/LiveCursorsOverlay';

import { Toaster } from 'react-hot-toast';

import Home from './components/Home';
import { useEffect } from 'react';

export const applyUiSettings = () => {
  const settings = JSON.parse(localStorage.getItem('uiSettings') || '{}');
  const root = document.documentElement;
  if (settings.fontSize) root.style.setProperty('--card-font-size', settings.fontSize);
  if (settings.cardMinHeight) root.style.setProperty('--card-min-height', settings.cardMinHeight);
  if (settings.fontFamily) root.style.setProperty('--main-font', settings.fontFamily);
  if (settings.borderRadius) root.style.setProperty('--card-border-radius', settings.borderRadius);
  if (settings.primaryColor) root.style.setProperty('--primary', settings.primaryColor);
  if (settings.compactMode) {
    root.style.setProperty('--card-padding', '8px');
    root.style.setProperty('--list-gap', '10px');
  } else {
    root.style.setProperty('--card-padding', '12px');
    root.style.setProperty('--list-gap', '20px');
  }
};

function App() {
  useEffect(() => {
    applyUiSettings();
  }, []);

  return (
    <Router>
      <CollaborationProvider>
        <Toaster position="top-right" />
        <LiveCursorsOverlay />
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/board/:id" element={<Board />} />
          <Route path="/board/:id/sheet" element={<SheetPage />} />
          <Route path="/invite/:projectId" element={<InviteJoin />} />
          <Route path="/board" element={<Navigate to="/" />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </CollaborationProvider>
    </Router>
  );
}

export default App;
