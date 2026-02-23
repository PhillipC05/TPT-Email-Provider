/**
 * TPT Email Provider - API Client
 */

const API_BASE_URL = '/api/v1';

// API Client class
class ApiClient {
  constructor() {
    this.baseURL = API_BASE_URL;
    this.defaultHeaders = {
      'Content-Type': 'application/json',
    };
  }

  // Get auth token from storage
  getToken() {
    return storage.get('token');
  }

  // Get API key from storage
  getApiKey() {
    return storage.get('apiKey');
  }

  // Build headers with auth
  buildHeaders(customHeaders = {}) {
    const headers = { ...this.defaultHeaders, ...customHeaders };
    
    const token = this.getToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    
    const apiKey = this.getApiKey();
    if (apiKey) {
      headers['X-API-Key'] = apiKey;
    }
    
    return headers;
  }

  // Handle API response
  async handleResponse(response) {
    const data = await response.json().catch(() => null);
    
    if (!response.ok) {
      const error = new Error(data?.message || `HTTP ${response.status}: ${response.statusText}`);
      error.status = response.status;
      error.data = data;
      throw error;
    }
    
    return data;
  }

  // Generic request method
  async request(method, endpoint, options = {}) {
    const url = `${this.baseURL}${endpoint}`;
    const headers = this.buildHeaders(options.headers);
    
    const config = {
      method,
      headers,
      ...options,
    };
    
    if (options.body && typeof options.body === 'object' && !(options.body instanceof FormData)) {
      config.body = JSON.stringify(options.body);
    }
    
    try {
      const response = await fetch(url, config);
      return await this.handleResponse(response);
    } catch (error) {
      console.error(`API Error (${method} ${endpoint}):`, error);
      throw error;
    }
  }

  // HTTP methods
  get(endpoint, options = {}) {
    return this.request('GET', endpoint, options);
  }

  post(endpoint, body, options = {}) {
    return this.request('POST', endpoint, { ...options, body });
  }

  put(endpoint, body, options = {}) {
    return this.request('PUT', endpoint, { ...options, body });
  }

  delete(endpoint, options = {}) {
    return this.request('DELETE', endpoint, options);
  }
}

// Auth endpoints
api.auth = {
  login: (email, password) => api.post('/auth/login', { email, password }),
  register: (email, password, name) => api.post('/auth/register', { email, password, name }),
  refresh: (refreshToken) => api.post('/auth/refresh', { refreshToken }),
  logout: () => api.post('/auth/logout'),
  me: () => api.get('/auth/me'),
  changePassword: (currentPassword, newPassword) => 
    api.put('/auth/password', { currentPassword, newPassword }),
};

// Email endpoints
api.emails = {
  send: (data) => api.post('/emails/send', data),
  listSent: (params = {}) => {
    const query = buildQueryString(params);
    return api.get(`/emails/sent${query ? '?' + query : ''}`);
  },
  getSent: (id) => api.get(`/emails/sent/${id}`),
  getStatus: (messageId) => api.get(`/emails/status/${messageId}`),
};

// Stats endpoints
api.stats = {
  dashboard: () => api.get('/stats/dashboard'),
  sending: () => api.get('/stats/sending'),
};

// Domain endpoints
api.domains = {
  list: () => api.get('/domains'),
  create: (domain) => api.post('/domains', { domain }),
  getVerify: (id) => api.get(`/domains/${id}/verify`),
  verify: (id) => api.post(`/domains/${id}/verify`),
  delete: (id) => api.delete(`/domains/${id}`),
};

// Template endpoints
api.templates = {
  list: () => api.get('/templates'),
  get: (id) => api.get(`/templates/${id}`),
  create: (data) => api.post('/templates', data),
  update: (id, data) => api.put(`/templates/${id}`, data),
  delete: (id) => api.delete(`/templates/${id}`),
};

// Webhook endpoints
api.webhooks = {
  list: () => api.get('/webhooks'),
  create: (data) => api.post('/webhooks', data),
  update: (id, data) => api.put(`/webhooks/${id}`, data),
  delete: (id) => api.delete(`/webhooks/${id}`),
  test: (id) => api.post(`/webhooks/test/${id}`),
};

// API Key endpoints
api.apiKeys = {
  list: () => api.get('/apikeys'),
  create: (data) => api.post('/apikeys', data),
  update: (id, data) => api.put(`/apikeys/${id}`, data),
  delete: (id) => api.delete(`/apikeys/${id}`),
};

// Create global API instance
const api = new ApiClient();

// Export
window.ApiClient = ApiClient;
window.api = api;
