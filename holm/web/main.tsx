import React from 'react';
import {createRoot} from 'react-dom/client';
import ExcalidrawApp from '../../excalidraw-app/App';
import '../../packages/excalidraw/fonts/fonts.css';
import { AUTH_RETURN_KEY } from '../client/authReturn';
import './layout.css';
window.EXCALIDRAW_ASSET_PATH=location.origin+'/';
try{const r=sessionStorage.getItem(AUTH_RETURN_KEY);sessionStorage.removeItem(AUTH_RETURN_KEY);if(r&&!location.hash&&location.pathname==='/'){const [time,hash]=JSON.parse(r);if(Date.now()-time>=0&&Date.now()-time<600000&&/^#(?:room|json)=[\w-]{1,220},[\w-]{22}$/.test(hash))history.replaceState(null,'','/'+hash);}}catch{/* No storage in restricted contexts. */}
createRoot(document.getElementById('root')!).render(<ExcalidrawApp/>);
