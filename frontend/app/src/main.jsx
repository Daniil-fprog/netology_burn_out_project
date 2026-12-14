import React from 'react';
import ReactDOM from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import PreferencesProvider from './Preferences';
import dayjs from 'dayjs';
import 'dayjs/locale/ru';
import isoWeek from 'dayjs/plugin/isoWeek';
import { queryClient } from './api/queryClient';
import { SessionProvider } from './session/SessionContext';
import App from './App';
import '@fontsource/golos-text/400.css';
import '@fontsource/golos-text/500.css';
import '@fontsource/golos-text/600.css';
import '@fontsource/golos-text/700.css';
import './styles.css';

dayjs.extend(isoWeek);
dayjs.locale('ru');

const router = createBrowserRouter([{
  path: '*',
  element: <SessionProvider><PreferencesProvider><App /></PreferencesProvider></SessionProvider>,
}], { future: { v7_relativeSplatPath: true } });

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} future={{ v7_startTransition: true }} />
    </QueryClientProvider>
  </React.StrictMode>,
);
