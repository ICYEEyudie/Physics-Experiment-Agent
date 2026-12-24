import { createRoot } from 'react-dom/client';
import { Workbench } from './workbench.tsx';
import './styles.css';

createRoot(document.getElementById('root')!).render(<Workbench />);
