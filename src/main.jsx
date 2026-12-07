import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css' // Import global CSS styles so they apply across the entire app

/**
 * Simple ErrorBoundary to catch unexpected rendering errors in child components
 * instead of crashing the entire app with a blank screen.
 */
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error) {
    // Update state so the next render shows the fallback UI
    return { hasError: true, error }
  }

  componentDidCatch(error, errorInfo) {
    // You can log the error to a monitoring service (e.g., Sentry) here
    console.error('Uncaught React error:', error, errorInfo)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" style={{ padding: '2rem', fontFamily: 'sans-serif' }}>
          <h2>Something went wrong.</h2>
          <p>Please refresh the page or try again later.</p>
        </div>
      )
    }

    return this.props.children
  }
}

// Locate the DOM element where the React application will be mounted
const rootElement = document.getElementById('root')

// Guard against a missing #root element in index.html
if (!rootElement) {
  throw new Error('Root element "#root" was not found in the document.')
}

// Create a React 18+ root and render the component tree
ReactDOM.createRoot(rootElement).render(
  // StrictMode runs extra checks and double-invokes certain functions in development
  // to help highlight potential bugs (has no impact on production builds)
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
)
