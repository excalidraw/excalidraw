import React from 'react';
import {createRoot} from 'react-dom/client';
import ExcalidrawApp from '../../excalidraw-app/App';
import '../../packages/excalidraw/fonts/fonts.css';
import './layout.css';
window.EXCALIDRAW_ASSET_PATH=location.origin+'/';
try{const r=sessionStorage.getItem('holm-auth-return');sessionStorage.removeItem('holm-auth-return');if(r&&!location.hash&&location.pathname==='/'){const [time,hash]=JSON.parse(r);if(Date.now()-time>=0&&Date.now()-time<600000&&/^#(?:room|json)=[\w-]{1,220},[\w-]{22}$/.test(hash))history.replaceState(null,'','/'+hash);}}catch{/* No storage in restricted contexts. */}
createRoot(document.getElementById('root')!).render(<ExcalidrawApp/>);
