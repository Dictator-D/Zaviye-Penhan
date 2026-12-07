import {createRoot} from 'react-dom/client';
import '@fontsource/vazirmatn/400.css';
import '@fontsource/vazirmatn/500.css';
import '@fontsource/vazirmatn/600.css';
import '@fontsource/vazirmatn/700.css';
import '@fontsource/vazirmatn/800.css';
import '@fontsource/vazirmatn/900.css';
import App from './App.tsx';
import './index.css';
import {initAndroidNativeBridges} from './native/androidBridges';

initAndroidNativeBridges().catch(() => undefined);

createRoot(document.getElementById('root')!).render(<App />);
