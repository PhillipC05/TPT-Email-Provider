/**
 * TPT Email Provider - Authentication Module
 */

// Auth state management
const auth = {
  user: null,
  isAuthenticated: false,

  // Initialize auth state
  init() {
    const token = storage.get('token');
    const user = storage.get('user');
    
    if (token && user) {
      this.user = user;
      this.isAuthenticated = true;
      return true;
    }
    
    return false;
  },

  // Login user
  async login(email, password) {
    try {
      const response = await api.auth.login(email, password);
      
      if (response.success) {
        this.setSession(response.data);
        return { success: true, data: response.data };
      }
      
      return { success: false, error: response.message };
    } catch (error) {
      return { 
        success: false, 
        error: error.message || 'Login failed. Please try again.' 
      };
    }
  },

  // Register user
  async register(email, password, name) {
    try {
      const response = await api.auth.register(email, password, name);
      
      if (response.success) {
        this.setSession(response.data);
        return { success: true, data: response.data };
      }
      
      return { success: false, error: response.message };
    } catch (error) {
      return { 
        success: false, 
        error: error.message || 'Registration failed. Please try again.' 
      };
    }
  },

  // Set session data
  setSession(data) {
    const { user, tokens } = data;
    
    this.user = user;
    this.isAuthenticated = true;
    
    storage.set('token', tokens.accessToken);
    storage.set('refreshToken', tokens.refreshToken);
    storage.set('user', user);
    
    // Emit auth change event
    eventBus.emit('authChange', { isAuthenticated: true, user });
  },

  // Logout user
  async logout() {
    try {
      await api.auth.logout();
    } catch (error) {
      console.error('Logout error:', error);
    } finally {
      this.clearSession();
    }
  },

  // Clear session
  clearSession() {
    this.user = null;
    this.isAuthenticated = false;
    
    storage.remove('token');
    storage.remove('refreshToken');
    storage.remove('user');
    storage.remove('apiKey');
    
    eventBus.emit('authChange', { isAuthenticated: false, user: null });
  },

  // Refresh token
  async refreshToken() {
    const refreshToken = storage.get('refreshToken');
    
    if (!refreshToken) {
      this.clearSession();
      return false;
    }
    
    try {
      const response = await api.auth.refresh(refreshToken);
      
      if (response.success) {
        const { tokens } = response.data;
        storage.set('token', tokens.accessToken);
        storage.set('refreshToken', tokens.refreshToken);
        return true;
      }
    } catch (error) {
      console.error('Token refresh failed:', error);
    }
    
    this.clearSession();
    return false;
  },

  // Get current user
  getUser() {
    return this.user;
  },

  // Check if user is admin
  isAdmin() {
    return this.user?.isAdmin || false;
  },

  // Update user data
  updateUser(data) {
    this.user = { ...this.user, ...data };
    storage.set('user', this.user);
    eventBus.emit('authChange', { isAuthenticated: true, user: this.user });
  },

  // Check auth status
  checkAuth() {
    return this.isAuthenticated;
  },

  // Require auth - redirect if not authenticated
  requireAuth() {
    if (!this.isAuthenticated) {
      router.navigate('/login');
      return false;
    }
    return true;
  },

  // Get auth headers for fetch
  getAuthHeaders() {
    const token = storage.get('token');
    return token ? { 'Authorization': `Bearer ${token}` } : {};
  },
};

// Export
window.auth = auth;
