import React from 'react';
import ReactDOM from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import App from './App';
import { platformMark } from './lib/platformMark';
import './styles/tokens.css';
import './styles/glass.css';
import './styles/shell.css';
import './styles/controls.css';

window.sagePlatformMark = platformMark;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MotionConfig reducedMotion="user">
      <App />
    </MotionConfig>
  </React.StrictMode>
);
