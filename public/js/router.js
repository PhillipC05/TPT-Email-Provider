/**
 * TPT Email Provider - Simple Router
 */

const router = {
  routes: {},
  currentRoute: null,
  beforeHooks: [],
  afterHooks: [],

  // Register route
  register(path, handler, options = {}) {
    this.routes[path] = { handler, options };
    return this;
  },

  // Register before hook
  beforeEach(hook) {
    this.beforeHooks.push(hook);
    return this;
  },

  // Register after hook
  afterEach(hook) {
    this.afterHooks.push(hook);
    return this;
  },

  // Navigate to route
  navigate(path, replace = false) {
    if (replace) {
      history.replaceState(null, '', path);
    } else {
      history.pushState(null, '', path);
    }
    this.resolve();
  },

  // Resolve current route
  resolve() {
    const path = window.location.pathname;
    const route = this.findRoute(path);
    
    if (!route) {
      this.navigate('/404', true);
      return;
    }

    // Run before hooks
    for (const hook of this.beforeHooks) {
      const result = hook(route, this.currentRoute);
      if (result === false) return;
    }

    this.currentRoute = route;
    
    // Execute route handler
    const app = document.getElementById('app');
    app.innerHTML = '';
    
    try {
      const content = route.handler();
      if (content) {
        app.appendChild(content);
      }
    } catch (error) {
      console.error('Route error:', error);
      app.appendChild(this.renderError('Failed to load page'));
    }

    // Run after hooks
    for (const hook of this.afterHooks) {
      hook(route, this.currentRoute);
    }

    // Update page title
    document.title = route.options.title 
      ? `${route.options.title} - TPT Email Provider` 
      : 'TPT Email Provider';
  },

  // Find matching route
  findRoute(path) {
    // Exact match
    if (this.routes[path]) {
      return { path, ...this.routes[path] };
    }

    // Check for parameterized routes
    for (const [routePath, route] of Object.entries(this.routes)) {
      const pattern = routePath.replace(/:([^/]+)/g, '([^/]+)');
      const regex = new RegExp(`^${pattern}$`);
      const match = path.match(regex);
      
      if (match) {
        const params = {};
        const paramNames = routePath.match(/:([^/]+)/g) || [];
        paramNames.forEach((name, index) => {
          params[name.slice(1)] = match[index + 1];
        });
        
        return { path, params, ...route };
      }
    }

    return null;
  },

  // Render error page
  renderError(message) {
    return createElement('div', { class: 'error-page' }, [
      createElement('div', { class: 'error-code', text: 'Error' }),
      createElement('h1', { class: 'error-title', text: 'Something went wrong' }),
      createElement('p', { class: 'error-description', text: message }),
      createElement('button', {
        class: 'btn btn-primary',
        text: 'Go Home',
        onclick: () => this.navigate('/'),
      }),
    ]);
  },

  // Initialize router
  init() {
    // Handle browser back/forward
    window.addEventListener('popstate', () => this.resolve());
    
    // Handle initial route
    this.resolve();
    
    return this;
  },
};

// Export
window.router = router;
