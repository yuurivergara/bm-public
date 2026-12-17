import './site.css';
import { hydrateRoot } from 'react-dom/client';
import { App, resolveRoute } from './App';

const root = document.getElementById('root');
if (root) hydrateRoot(root, <App path={resolveRoute(window.location.pathname)} />);
