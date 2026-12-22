import { createRoot } from 'react-dom/client'
import App from './App'

const rootElement = document.getElementById('root')

if (!rootElement) {
  throw new Error('Quench could not find its application root.')
}

createRoot(rootElement).render(<App />)
