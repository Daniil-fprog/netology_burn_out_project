import { createContext, useContext, useEffect, useState } from 'react';
import { App as AntApp, ConfigProvider, theme } from 'antd';
import ruRU from 'antd/locale/ru_RU';
import { antTheme } from './theme';
import { useSession } from './session/SessionContext';

const Preferences = createContext(null);
export const usePreferences = () => useContext(Preferences);

function readSettings(key) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? {};
  } catch {
    return {};
  }
}

export default function PreferencesProvider({ children }) {
  const { user } = useSession();
  const account = user ? String(user.id) : 'guest';
  return <AccountPreferences key={account} storageKey={'mera:settings:' + account}>{children}</AccountPreferences>;
}

function AccountPreferences({ storageKey, children }) {
  const [settings, setSettings] = useState(() => readSettings(storageKey));
  const [stored, setStored] = useState(true);
  const dark = settings.dark === true;

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }, [dark]);

  const update = (patch) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setStored(true);
    } catch {
      setStored(false);
    }
  };

  return (
    <Preferences.Provider value={{ settings, update, stored }}>
      <ConfigProvider locale={ruRU} theme={dark ? darkTheme : antTheme}>
        <AntApp>{children}</AntApp>
      </ConfigProvider>
    </Preferences.Provider>
  );
}

const darkTheme = {
  algorithm: theme.darkAlgorithm,
  token: {
    fontFamily: antTheme.token.fontFamily, fontSize: 16, borderRadius: 10,
    colorPrimary: '#349889', colorLink: '#86d9c8', colorText: '#eaf4f1',
    colorTextSecondary: '#b2c9c3', colorBgContainer: '#1c302d',
    colorBgLayout: '#12211f', colorBgElevated: '#213a36', colorBorder: '#46645e',
    colorBorderSecondary: '#34504b', colorTextPlaceholder: '#9fbbb5',
  },
};
